import { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountService, checkPassword, hashPassword, newRecoveryCode } from './accounts.js'
import { createApp } from './app.js'
import { safeReturn } from './auth-routes.js'
import { migrate, MIGRATIONS, type Db } from './db.js'
import { finishGoogle, startGoogle } from './google.js'

// The real PostgreSQL engine (WebAssembly), emptied before each test: the SQL is tested as it runs in production.
async function freshDb(): Promise<Db & { pg: PGlite }> {
  const pg = new PGlite()
  return {
    pg,
    query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await pg.query<T>(sql, params)).rows }),
    exec: (sql: string) => pg.exec(sql),
  }
}

const SITE = 'https://wander-buddy.zebaro.dev'
const google = { clientId: 'cid', clientSecret: 'secret', redirectUri: `${SITE}/api/auth/google/callback` }

let db: Awaited<ReturnType<typeof freshDb>>
let accounts: AccountService
let app: ReturnType<typeof createApp>

// Passwords are hashed with scrypt on purpose slowly: a test with three of them took over 5 s while the whole gate ran
// on a busy laptop (09.12.2026) - each test here gets 30 s.
vi.setConfig({ testTimeout: 30_000 })

// Starting the in-memory Postgres (PGlite, WebAssembly) takes ~2 s alone, but over 10 s while the whole gate runs in
// parallel on a busy laptop - the hook was the one red line of a green gate (_ideas/2026-12-02-gate-flaky-under-load.md).
beforeAll(async () => {
  db = await freshDb()
  await migrate(db)
}, 60_000)

beforeEach(async () => {
  await db.exec('truncate users, identities, sessions, progress cascade')
  accounts = new AccountService(db)
  app = createApp({ accounts, google, publicOrigin: SITE })
})

/** A browser: keeps the cookies it is given and sends our Origin on changing requests. */
function browser() {
  const jar = new Map<string, string>()
  const send = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { origin: SITE }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]
      if (value === '' || /max-age=0/i.test(line)) jar.delete(name)
      else jar.set(name, value)
    }
    return { res, json: (await res.json().catch(() => null)) as Record<string, any> }
  }
  return { jar, send }
}

describe('the schema', () => {
  it('is applied once; a second start applies nothing', async () => {
    expect(await migrate(db)).toBe(0)
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from schema_migrations')
    expect(rows[0].n).toBe(MIGRATIONS.length)
  })
})

describe('passwords and recovery codes', () => {
  it('hashes with a salt and checks', async () => {
    const a = await hashPassword('correct horse')
    expect(a).toMatch(/^scrypt\$65536\$8\$2\$/)
    expect(a).not.toBe(await hashPassword('correct horse'))
    expect(await checkPassword('correct horse', a)).toBe(true)
    expect(await checkPassword('correct hors', a)).toBe(false)
  })

  it('makes readable codes', () => {
    expect(newRecoveryCode()).toMatch(/^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/)
  })
})

describe('email + password', () => {
  it('registers, knows the user by the cookie, signs out', async () => {
    const b = browser()
    const reg = await b.send('POST', '/api/auth/register', { email: ' Valja@Example.com ', password: 'long enough', name: 'Валя' })
    expect(reg.res.status).toBe(200)
    expect(reg.json.user).toMatchObject({ email: 'valja@example.com', name: 'Валя', hasPassword: true, google: false, emailVerified: false })
    expect(reg.json.recoveryCode).toMatch(/^\w{4}-/)
    const cookie = reg.res.headers.getSetCookie()[0]
    expect(cookie).toMatch(/^__Host-wb_session=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(cookie).toMatch(/Path=\//)

    expect((await b.send('GET', '/api/auth/me')).json.user.email).toBe('valja@example.com')
    expect((await b.send('POST', '/api/auth/logout', {})).res.status).toBe(200)
    expect((await b.send('GET', '/api/auth/me')).json.user).toBeNull()
  })

  it('keeps no token in the database, only its hash', async () => {
    const b = browser()
    await b.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    const token = b.jar.get('__Host-wb_session')!
    const { rows } = await db.query<{ token_hash: string }>('select token_hash from sessions')
    expect(rows).toHaveLength(1)
    expect(rows[0].token_hash).not.toContain(token)
  })

  it('refuses a taken email (any case), a short password, a wrong password', async () => {
    const b = browser()
    await b.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    expect((await b.send('POST', '/api/auth/register', { email: 'A@B.DE', password: 'other pass' })).json.error.code).toBe('email_taken')
    expect((await b.send('POST', '/api/auth/register', { email: 'c@b.de', password: 'short' })).json.error.code).toBe('weak_password')
    const wrong = await browser().send('POST', '/api/auth/login', { email: 'a@b.de', password: 'wrong pass' })
    expect(wrong.res.status).toBe(401)
    expect(wrong.json.error.code).toBe('bad_credentials')
    // An unknown email answers the same.
    expect((await browser().send('POST', '/api/auth/login', { email: 'x@b.de', password: 'wrong pass' })).json.error.code).toBe('bad_credentials')
    expect((await browser().send('POST', '/api/auth/login', { email: 'a@b.de', password: 'long enough' })).res.status).toBe(200)
  })

  it('stops guessing after 10 wrong passwords for an email', async () => {
    await accounts.register({ email: 'a@b.de', password: 'long enough' })
    for (let i = 0; i < 10; i++) {
      await expect(accounts.login({ email: 'a@b.de', password: `guess ${i}xx` })).rejects.toMatchObject({ code: 'bad_credentials' })
    }
    await expect(accounts.login({ email: 'a@b.de', password: 'long enough' })).rejects.toMatchObject({ code: 'too_many_attempts' })
  }, 20_000)

  it('recovers a forgotten password with the code: other sessions end, the code is replaced', async () => {
    const phone = browser()
    const { json } = await phone.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    const laptop = browser()
    const rec = await laptop.send('POST', '/api/auth/recover', { email: 'a@b.de', recoveryCode: json.recoveryCode.toLowerCase(), newPassword: 'brand new one' })
    expect(rec.res.status).toBe(200)
    expect(rec.json.recoveryCode).not.toBe(json.recoveryCode)
    expect((await phone.send('GET', '/api/auth/me')).json.user).toBeNull()
    expect((await laptop.send('GET', '/api/auth/me')).json.user.email).toBe('a@b.de')
    // The used code is gone, the new password works.
    const again = await browser().send('POST', '/api/auth/recover', { email: 'a@b.de', recoveryCode: json.recoveryCode, newPassword: 'third pass' })
    expect(again.json.error.code).toBe('bad_recovery')
    expect((await browser().send('POST', '/api/auth/login', { email: 'a@b.de', password: 'brand new one' })).res.status).toBe(200)
  })

  it('changes the password: the current one is asked, the other devices are signed out', async () => {
    const phone = browser()
    await phone.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    const laptop = browser()
    await laptop.send('POST', '/api/auth/login', { email: 'a@b.de', password: 'long enough' })
    expect((await laptop.send('POST', '/api/auth/password', { current: 'wrong one', next: 'new password' })).res.status).toBe(401)
    expect((await laptop.send('POST', '/api/auth/password', { current: 'long enough', next: 'new password' })).res.status).toBe(200)
    expect((await laptop.send('GET', '/api/auth/me')).json.user).not.toBeNull()
    expect((await phone.send('GET', '/api/auth/me')).json.user).toBeNull()
  })

  it('signs out everywhere', async () => {
    const phone = browser()
    await phone.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    const laptop = browser()
    await laptop.send('POST', '/api/auth/login', { email: 'a@b.de', password: 'long enough' })
    await laptop.send('POST', '/api/auth/logout', { everywhere: true })
    expect((await phone.send('GET', '/api/auth/me')).json.user).toBeNull()
  })

  it('deletes the account and its progress after the password', async () => {
    const b = browser()
    await b.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    await b.send('PUT', '/api/progress', { data: { v: 1, since: null, quests: {} }, revision: 0 })
    expect((await b.send('DELETE', '/api/auth/account', { password: 'wrong one' })).res.status).toBe(401)
    expect((await b.send('DELETE', '/api/auth/account', { password: 'long enough' })).res.status).toBe(200)
    const { rows } = await db.query<{ n: number }>('select (select count(*) from users)::int + (select count(*) from progress)::int as n')
    expect(rows[0].n).toBe(0)
  })
})

describe('requests from other sites', () => {
  it('cannot change anything', async () => {
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.de', password: 'long enough' }),
    })
    expect(res.status).toBe(403)
    // Without an Origin at all, too (not a browser's fetch from our page).
    expect((await app.request('/api/auth/logout', { method: 'POST' })).status).toBe(403)
  })
})

describe('sessions', () => {
  it('moves on a session used after a day, and forgets an expired one', async () => {
    const s = await accounts.register({ email: 'a@b.de', password: 'long enough' })
    expect((await accounts.session(s.token))?.renewed).toBeUndefined()
    await db.query(`update sessions set last_seen_at = now() - interval '2 days', expires_at = now() + interval '28 days'`)
    const renewed = (await accounts.session(s.token))?.renewed
    expect(renewed!.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000)
    // Never past a year from the sign-in.
    await db.query(`update sessions set created_at = now() - interval '360 days', last_seen_at = now() - interval '2 days'`)
    const capped = (await accounts.session(s.token))?.renewed
    expect(capped!.getTime() - Date.now()).toBeLessThan(6 * 86_400_000)
    await db.query(`update sessions set expires_at = now() - interval '1 second'`)
    expect(await accounts.session(s.token)).toBeNull()
    await accounts.dropExpiredSessions()
    expect((await db.query('select * from sessions')).rows).toHaveLength(0)
  })

  it('a renewed session sends its cookie again', async () => {
    const b = browser()
    await b.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    await db.query(`update sessions set last_seen_at = now() - interval '2 days'`)
    const me = await b.send('GET', '/api/auth/me')
    expect(me.res.headers.getSetCookie()[0]).toMatch(/^__Host-wb_session=/)
  })
})

describe('Google', () => {
  const profile = { subject: 'g-123', email: 'Valja@gmail.com', emailVerified: true, emailTrusted: true, name: 'Valja' }

  it('creates an account and finds it again by Google id', async () => {
    const first = await accounts.googleSignIn(profile)
    expect(first.user).toMatchObject({ email: 'valja@gmail.com', emailVerified: true, google: true, hasPassword: false })
    const again = await accounts.googleSignIn({ ...profile, email: 'new-address@gmail.com' })
    expect(again.user.id).toBe(first.user.id)
  })

  it('takes over a password account someone made with this email: password and sessions dropped', async () => {
    const squatter = await accounts.register({ email: 'valja@gmail.com', password: 'squatter pass' })
    const s = await accounts.googleSignIn(profile)
    expect(s.user.id).toBe(squatter.user.id)
    expect(s.passwordCleared).toBe(true)
    expect(s.user).toMatchObject({ hasPassword: false, google: true, emailVerified: true })
    expect(await accounts.session(squatter.token)).toBeNull()
    await expect(accounts.login({ email: 'valja@gmail.com', password: 'squatter pass' })).rejects.toMatchObject({ code: 'no_password' })
    await expect(accounts.recover({ email: 'valja@gmail.com', recoveryCode: squatter.recoveryCode, newPassword: 'new one!!' })).rejects.toMatchObject({ code: 'bad_recovery' })
  })

  it('keeps the password of an account Google already vouched for', async () => {
    const g = await accounts.googleSignIn(profile)
    const { recoveryCode } = await accounts.changePassword(g.user.id, g.token, { next: 'my own pass' }, new Date())
    expect(recoveryCode).toMatch(/^\w{4}-/)
    const other = await accounts.googleSignIn({ ...profile, subject: 'g-other' })
    expect(other.passwordCleared).toBeUndefined()
    expect((await accounts.login({ email: 'valja@gmail.com', password: 'my own pass' })).user.id).toBe(g.user.id)
  })

  it('does not hand over an account for an address Google may have given to someone else', async () => {
    await accounts.register({ email: 'valja@uni-fulda.de', password: 'my own pass' })
    await expect(
      accounts.googleSignIn({ ...profile, email: 'valja@uni-fulda.de', emailTrusted: false }),
    ).rejects.toMatchObject({ code: 'email_taken' })
    expect((await accounts.login({ email: 'valja@uni-fulda.de', password: 'my own pass' })).user.hasPassword).toBe(true)
    // A new address of that kind is fine.
    expect((await accounts.googleSignIn({ ...profile, subject: 'g-9', email: 'new@uni-fulda.de', emailTrusted: false })).user.google).toBe(true)
  })

  it('asks a fresh sign-in before a password-less account gets a password, a code, or is deleted', async () => {
    const b = browser()
    const g = await accounts.googleSignIn(profile)
    b.jar.set('__Host-wb_session', g.token)
    await db.query(`update sessions set created_at = now() - interval '11 minutes'`)
    for (const [method, path, body] of [
      ['POST', '/api/auth/password', { next: 'stolen pass' }],
      ['POST', '/api/auth/recovery-code', {}],
      ['DELETE', '/api/auth/account', {}],
    ] as const) {
      const r = await b.send(method, path, body)
      expect(r.res.status).toBe(403)
      expect(r.json.error.code).toBe('reauth_required')
    }
    await db.query(`update sessions set created_at = now()`)
    expect((await b.send('POST', '/api/auth/recovery-code', {})).res.status).toBe(200)
  })

  it('asks the password before a new recovery code', async () => {
    const b = browser()
    await b.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    expect((await b.send('POST', '/api/auth/recovery-code', {})).res.status).toBe(401)
    expect((await b.send('POST', '/api/auth/recovery-code', { password: 'long enough' })).json.recoveryCode).toMatch(/^\w{4}-/)
  })

  it('refuses an email Google has not verified', async () => {
    await expect(accounts.googleSignIn({ ...profile, emailVerified: false })).rejects.toMatchObject({ code: 'bad_credentials' })
  })

  it('sends the browser to Google with PKCE and a state cookie', async () => {
    const res = await app.request('/api/auth/google?return=/progress')
    expect(res.status).toBe(302)
    const url = new URL(res.headers.get('location')!)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('redirect_uri')).toBe(google.redirectUri)
    const cookie = res.headers.getSetCookie()[0]
    expect(cookie).toMatch(/^__Host-wb_google=/)
    expect(cookie).toContain(url.searchParams.get('state')!)
  })

  it.each([
    ['/progress', '/progress'],
    ['/quest/St.%20P%C3%B6lten?from=Fulda#x', '/quest/St.%20P%C3%B6lten?from=Fulda#x'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['/\n/evil.example', '/'],
    ['https://evil.example', '/'],
    ['/%2F/evil.example', '/%2F/evil.example'],
    [undefined, '/'],
  ])('comes back only inside the site: %j → %j', (to, expected) => expect(safeReturn(to)).toBe(expected))

  it('keeps a return path with dots through Google', async () => {
    const started = await app.request('/api/auth/google?return=' + encodeURIComponent('/quest/St.%20Goar'))
    const cookie = started.headers.getSetCookie()[0].split(';')[0]
    const state = new URL(started.headers.get('location')!).searchParams.get('state')
    const back = await app.request(`/api/auth/google/callback?state=${state}`, { headers: { cookie } })
    expect(back.headers.get('location')).toBe('/quest/St.%20Goar?auth=google_cancelled')
  })

  it('refuses a callback this browser did not start, and never sends anyone off the site', async () => {
    const started = await app.request('/api/auth/google?return=//evil.example')
    const cookie = started.headers.getSetCookie()[0].split(';')[0]
    const forged = await app.request('/api/auth/google/callback?code=x&state=forged', { headers: { cookie } })
    expect(forged.headers.get('location')).toBe('/?auth=google_cancelled')
    const noCookie = await app.request('/api/auth/google/callback?code=x&state=forged')
    expect(noCookie.headers.get('location')).toBe('/?auth=google_cancelled')
  })

  it('checks the ID token: issuer, audience, expiry, nonce', async () => {
    const { attempt } = startGoogle(google)
    const token = (claims: object) =>
      `x.${Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 60, nonce: attempt.nonce, sub: 's', email: 'e@x.de', email_verified: true, ...claims })).toString('base64url')}.y`
    const answer = (claims: object) => (async () => new Response(JSON.stringify({ id_token: token(claims) }))) as typeof fetch
    expect(await finishGoogle(google, 'code', attempt, answer({}))).toEqual({ subject: 's', email: 'e@x.de', emailVerified: true, emailTrusted: false })
    expect((await finishGoogle(google, 'code', attempt, answer({ email: 'v@gmail.com' }))).emailTrusted).toBe(true)
    expect((await finishGoogle(google, 'code', attempt, answer({ hd: 'hs-fulda.de' }))).emailTrusted).toBe(true)
    for (const bad of [{ iss: 'https://evil' }, { aud: 'other' }, { exp: 1 }, { nonce: 'other' }]) {
      await expect(finishGoogle(google, 'code', attempt, answer(bad))).rejects.toThrow(/google token/)
    }
  })
})

describe('progress', () => {
  const progress = (towns: string[]) => ({ v: 1, since: '2026-11-28', quests: Object.fromEntries(towns.map((t) => [t, { cityId: t }])) })

  it('is only for a signed-in user', async () => {
    expect((await browser().send('GET', '/api/progress')).res.status).toBe(401)
  })

  it('is saved by revision; a device behind gets 409 with the newer progress', async () => {
    const phone = browser()
    await phone.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    const laptop = browser()
    await laptop.send('POST', '/api/auth/login', { email: 'a@b.de', password: 'long enough' })

    expect((await phone.send('GET', '/api/progress')).json).toMatchObject({ data: null, revision: 0 })
    expect((await phone.send('PUT', '/api/progress', { data: progress(['fulda']), revision: 0 })).json.revision).toBe(1)
    // The laptop still thinks nothing is stored.
    const late = await laptop.send('PUT', '/api/progress', { data: progress(['kassel']), revision: 0 })
    expect(late.res.status).toBe(409)
    expect(late.json).toMatchObject({ error: { code: 'conflict' }, revision: 1, data: progress(['fulda']) })
    expect((await laptop.send('PUT', '/api/progress', { data: progress(['fulda', 'kassel']), revision: 1 })).json.revision).toBe(2)
    expect((await phone.send('GET', '/api/progress')).json).toMatchObject({ revision: 2, data: progress(['fulda', 'kassel']) })
  })

  it('refuses what is not a progress', async () => {
    const b = browser()
    await b.send('POST', '/api/auth/register', { email: 'a@b.de', password: 'long enough' })
    expect((await b.send('PUT', '/api/progress', { data: { v: 2 }, revision: 0 })).res.status).toBe(400)
    expect((await b.send('PUT', '/api/progress', { data: { v: 1, quests: {}, pad: 'x'.repeat(600_000) }, revision: 0 })).res.status).toBe(413)
  })
})
