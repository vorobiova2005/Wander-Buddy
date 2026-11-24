import type { AccountUser } from '../api/types'

/**
 * The account API of the server, in memory, for tests (unit and end-to-end): users, one session per "browser",
 * progress stored by revision exactly as the real server does (server/src/accounts.ts). One server, many browsers.
 */
export function fakeAccountServer() {
  const users = new Map<string, { password: string; user: AccountUser }>()
  const progress = new Map<string, { data: unknown; revision: number }>()
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fail = (code: string, status: number, extra: object = {}) => json({ ok: false, error: { code, message: code }, ...extra }, status)

  return {
    progressOf: (email: string) => progress.get(users.get(email)?.user.id ?? ''),
    /** A browser: its own session. Answers the account routes; anything else → null (the caller's other fakes). */
    browser() {
      let me: AccountUser | null = null
      return async (path: string, method = 'GET', body?: string): Promise<Response | null> => {
        const input = body ? JSON.parse(body) : {}
        if (path === '/api/auth/me') return json({ ok: true, user: me, methods: { password: true, google: false } })
        if (path === '/api/auth/register') {
          if (users.has(input.email)) return fail('email_taken', 409)
          me = { id: `u${users.size + 1}`, email: input.email, emailVerified: false, name: input.name ?? null, hasPassword: true, google: false }
          users.set(input.email, { password: input.password, user: me })
          return json({ ok: true, user: me, recoveryCode: 'ABCD-EFGH-JKMN-PQRS' })
        }
        if (path === '/api/auth/login') {
          const found = users.get(input.email)
          if (!found || found.password !== input.password) return fail('bad_credentials', 401)
          me = found.user
          return json({ ok: true, user: me })
        }
        if (path === '/api/auth/logout') {
          me = null
          return json({ ok: true })
        }
        if (path === '/api/progress') {
          if (!me) return fail('unauthorized', 401)
          const stored = progress.get(me.id) ?? { data: null, revision: 0 }
          if (method === 'GET') return json({ ok: true, ...stored })
          if (input.revision !== stored.revision) return fail('conflict', 409, stored)
          progress.set(me.id, { data: input.data, revision: stored.revision + 1 })
          return json({ ok: true, revision: stored.revision + 1 })
        }
        return null
      }
    },
  }
}
