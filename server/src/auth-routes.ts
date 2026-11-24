import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { AccountError, PASSWORD, type AccountService, type SignedIn, type User } from './accounts.js'
import { RateLimiter } from './cache.js'
import { finishGoogle, startGoogle, type GoogleConfig } from './google.js'

/**
 * /api/auth/* and /api/progress. The session lives in an HttpOnly cookie (`__Host-wb_session`): the page's
 * scripts never see it, it goes only to this site, over HTTPS. Design: docs/accounts.md.
 */

const SESSION_COOKIE = 'wb_session'
const GOOGLE_COOKIE = 'wb_google'
/** The largest progress accepted (a year of quests is ~100 KB). */
const MAX_PROGRESS_BYTES = 512 * 1024

const fail = (code: string, message: string) => ({ ok: false as const, error: { code, message } })

/** How an account error answers; app.ts maps it. */
export const ACCOUNT_STATUS: Record<AccountError['code'], 400 | 401 | 403 | 409 | 429> = {
  email_taken: 409,
  bad_credentials: 401,
  bad_recovery: 401,
  no_password: 401,
  too_many_attempts: 429,
  weak_password: 400,
  reauth_required: 403,
}

const email = z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
const password = z.string().min(1).max(PASSWORD.max)
const schemas = {
  register: z.object({ email, password, name: z.string().max(80).optional() }),
  login: z.object({ email, password }),
  recover: z.object({ email, recoveryCode: z.string().max(40), newPassword: password }),
  password: z.object({ current: password.optional(), next: password }),
  logout: z.object({ everywhere: z.boolean().optional() }),
  remove: z.object({ password: password.optional() }),
  progress: z.object({ data: z.looseObject({ v: z.literal(1), quests: z.record(z.string(), z.unknown()) }), revision: z.number().int().min(0) }),
}

/**
 * A path inside the site to come back to after Google; anything else → the start. Resolved the way a browser
 * would (it drops tabs and newlines: "/\t/evil.com" is "//evil.com"), and control characters are refused outright.
 */
export function safeReturn(to: string | undefined): string {
  if (!to || to.length > 1000 || !to.startsWith('/') || /[\x00-\x1f\x7f\\]/.test(to)) return '/'
  const url = new URL(to, 'http://site.invalid')
  return url.origin === 'http://site.invalid' ? url.pathname + url.search + url.hash : '/'
}

export function accountRoutes(options: {
  accounts: AccountService
  /** Origins a changing request (POST, PUT, DELETE) may come from: the site itself. */
  origins: string[]
  google?: GoogleConfig
}) {
  const { accounts, google } = options
  const origins = new Set(options.origins)
  // scrypt costs ~0.1 s and 64 MiB: a flood of sign-ins must not take the server down.
  const passwordWork = new RateLimiter(30, 60_000)
  const r = new Hono()

  // Cross-site requests cannot change anything: the cookie is SameSite=Lax, and here the Origin must be ours.
  r.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !origins.has(c.req.header('origin') ?? '')) {
      return c.json(fail('forbidden_origin', 'This request must come from the site'), 403)
    }
    await next()
  })
  r.use('*', bodyLimit({ maxSize: MAX_PROGRESS_BYTES, onError: (c) => c.json(fail('too_large', 'The body is too large'), 413) }))

  const setSession = (c: Context, token: string, expires: Date) =>
    setCookie(c, SESSION_COOKIE, token, { prefix: 'host', httpOnly: true, sameSite: 'Lax', expires })

  const signedIn = (c: Context, s: SignedIn, extra: Record<string, unknown> = {}) => {
    setSession(c, s.token, s.expiresAt)
    return c.json({ ok: true, user: s.user, ...extra })
  }

  /** The signed-in user, or null; a renewed session gets its cookie again. */
  const current = async (c: Context): Promise<{ user: User; token: string; signedInAt: Date } | null> => {
    const token = getCookie(c, SESSION_COOKIE, 'host')
    if (!token) return null
    const found = await accounts.session(token)
    if (!found) {
      deleteCookie(c, SESSION_COOKIE, { prefix: 'host' })
      return null
    }
    if (found.renewed) setSession(c, token, found.renewed)
    return { user: found.user, token, signedInAt: found.signedInAt }
  }

  const body = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | null> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => undefined))
    return parsed.success ? parsed.data : null
  }
  const badBody = (c: Context) => c.json(fail('bad_request', 'The request body is not as expected'), 400)
  const signInRequired = (c: Context) => c.json(fail('unauthorized', 'Sign in first'), 401)
  const busy = (c: Context) => c.json(fail('busy', 'Too many sign-ins right now, try again in a minute'), 429)
  const userAgent = (c: Context) => c.req.header('user-agent')

  // ---- who am I

  r.get('/auth/me', async (c) => {
    const me = await current(c)
    return c.json({ ok: true, user: me?.user ?? null, methods: { password: true, google: Boolean(google) } })
  })

  // ---- email + password

  r.post('/auth/register', async (c) => {
    const input = await body(c, schemas.register)
    if (!input) return badBody(c)
    if (!passwordWork.tryTake()) return busy(c)
    const s = await accounts.register({ ...input, userAgent: userAgent(c) })
    return signedIn(c, s, { recoveryCode: s.recoveryCode })
  })

  r.post('/auth/login', async (c) => {
    const input = await body(c, schemas.login)
    if (!input) return badBody(c)
    if (!passwordWork.tryTake()) return busy(c)
    return signedIn(c, await accounts.login({ ...input, userAgent: userAgent(c) }))
  })

  r.post('/auth/recover', async (c) => {
    const input = await body(c, schemas.recover)
    if (!input) return badBody(c)
    if (!passwordWork.tryTake()) return busy(c)
    const s = await accounts.recover({ ...input, userAgent: userAgent(c) })
    return signedIn(c, s, { recoveryCode: s.recoveryCode })
  })

  r.post('/auth/logout', async (c) => {
    const input = (await body(c, schemas.logout)) ?? {}
    const token = getCookie(c, SESSION_COOKIE, 'host')
    if (token) await accounts.signOut(token, input.everywhere === true)
    deleteCookie(c, SESSION_COOKIE, { prefix: 'host' })
    return c.json({ ok: true })
  })

  r.post('/auth/password', async (c) => {
    const me = await current(c)
    if (!me) return signInRequired(c)
    const input = await body(c, schemas.password)
    if (!input) return badBody(c)
    if (!passwordWork.tryTake()) return busy(c)
    return c.json({ ok: true, ...(await accounts.changePassword(me.user.id, me.token, input, me.signedInAt)) })
  })

  r.post('/auth/recovery-code', async (c) => {
    const me = await current(c)
    if (!me) return signInRequired(c)
    const input = (await body(c, schemas.remove)) ?? {}
    if (me.user.hasPassword) {
      if (!passwordWork.tryTake()) return busy(c)
      await accounts.confirmPassword(me.user.id, input.password ?? '')
    } else accounts.requireFreshSignIn(me.signedInAt)
    return c.json({ ok: true, recoveryCode: await accounts.newRecovery(me.user.id) })
  })

  /** Deletes the account and its progress for good; a password account confirms with its password. */
  r.delete('/auth/account', async (c) => {
    const me = await current(c)
    if (!me) return signInRequired(c)
    const input = await body(c, schemas.remove)
    if (!input) return badBody(c)
    if (me.user.hasPassword) {
      if (!passwordWork.tryTake()) return busy(c)
      await accounts.confirmPassword(me.user.id, input.password ?? '')
    } else accounts.requireFreshSignIn(me.signedInAt)
    await accounts.deleteAccount(me.user.id)
    deleteCookie(c, SESSION_COOKIE, { prefix: 'host' })
    return c.json({ ok: true })
  })

  // ---- Google

  if (google) {
    r.get('/auth/google', (c) => {
      const { url, attempt } = startGoogle(google)
      const back = encodeURIComponent(safeReturn(c.req.query('return')))
      // Lax: the cookie comes back with Google's redirect (a top-level GET); 10 minutes to choose an account.
      // "|" never occurs in the parts: the random ones are base64url, the path is URI-encoded.
      setCookie(c, GOOGLE_COOKIE, [attempt.state, attempt.verifier, attempt.nonce, back].join('|'), {
        prefix: 'host',
        httpOnly: true,
        sameSite: 'Lax',
        maxAge: 600,
      })
      return c.redirect(url, 302)
    })

    r.get('/auth/google/callback', async (c) => {
      const [state, verifier, nonce, back] = (getCookie(c, GOOGLE_COOKIE, 'host') ?? '').split('|')
      deleteCookie(c, GOOGLE_COOKIE, { prefix: 'host' })
      let to = '/'
      try {
        to = safeReturn(back ? decodeURIComponent(back) : undefined)
      } catch {
        // a broken cookie: back to the start
      }
      const code = c.req.query('code')
      const withNote = (note: string) => `${to}${to.includes('?') ? '&' : '?'}auth=${note}`
      // Cancelled on Google's page, or not the attempt this browser started (login CSRF).
      if (!code || !state || c.req.query('state') !== state) return c.redirect(withNote('google_cancelled'), 302)
      try {
        const profile = await finishGoogle(google, code, { state, verifier, nonce })
        const s = await accounts.googleSignIn(profile, userAgent(c))
        setSession(c, s.token, s.expiresAt)
        return c.redirect(s.passwordCleared ? withNote('password_cleared') : to, 302)
      } catch (err) {
        if (err instanceof AccountError && err.code === 'email_taken') return c.redirect(withNote('google_email_taken'), 302)
        console.warn(`google sign-in: ${(err as Error).message}`)
        return c.redirect(withNote('google_failed'), 302)
      }
    })
  }

  // ---- progress

  r.get('/progress', async (c) => {
    const me = await current(c)
    if (!me) return signInRequired(c)
    return c.json({ ok: true, ...(await accounts.progress(me.user.id)) })
  })

  /** Saves the progress made from `revision`; another device saved meanwhile → 409 with the newer one to merge. */
  r.put('/progress', async (c) => {
    const me = await current(c)
    if (!me) return signInRequired(c)
    const input = await body(c, schemas.progress)
    // PostgreSQL's jsonb cannot keep the character U+0000.
    if (!input || JSON.stringify(input.data).includes('\\u0000')) return badBody(c)
    const revision = await accounts.saveProgress(me.user.id, input.data, input.revision)
    if (revision === null) {
      return c.json({ ...fail('conflict', 'The progress changed on another device'), ...(await accounts.progress(me.user.id)) }, 409)
    }
    return c.json({ ok: true, revision })
  })

  return r
}
