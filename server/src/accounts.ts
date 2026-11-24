import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Db } from './db.js'

/**
 * Accounts: email + password and Google, server-side sessions, the player's progress.
 * Design and the reasons behind it: docs/accounts.md.
 */

export type User = { id: string; email: string; emailVerified: boolean; name: string | null; hasPassword: boolean; google: boolean }

/** A sign-in that went through: the session token goes into the cookie; never stored, only its hash. */
export type SignedIn = { user: User; token: string; expiresAt: Date }

export class AccountError extends Error {
  constructor(
    readonly code:
      | 'email_taken'
      | 'bad_credentials'
      | 'bad_recovery'
      | 'too_many_attempts'
      | 'weak_password'
      | 'no_password'
      | 'reauth_required',
    message: string,
  ) {
    super(message)
    this.name = 'AccountError'
  }
}

/** A session lives 30 days after its last use, at most a year after the sign-in. */
export const SESSION = { idleDays: 30, maxDays: 365, renewAfterHours: 24 }
export const PASSWORD = { min: 8, max: 128 }
/** An account without a password proves itself by a fresh sign-in (Google) before a new way in or its deletion. */
export const FRESH_SIGN_IN_MINUTES = 10

// ---- secrets ----------------------------------------------------------------------------------------

const sha256 = (text: string) => createHash('sha256').update(text).digest('base64url')
export const newToken = () => randomBytes(32).toString('base64url')

/**
 * scrypt with OWASP's parameters for it (N=2^16, r=8, p=2: 64 MiB, ~0.1 s), built into Node - no native module.
 * The parameters are stored with the hash, so they can be raised later without breaking old passwords.
 */
const SCRYPT = { N: 2 ** 16, r: 8, p: 2, keylen: 32 }

function scryptAsync(password: string, salt: Buffer, o: typeof SCRYPT): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFC'), salt, o.keylen, { N: o.N, r: o.r, p: o.p, maxmem: 256 * o.N * o.r }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scryptAsync(password, salt, SCRYPT)
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, key] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !key) return false
  const expected = Buffer.from(key, 'base64url')
  const got = await scryptAsync(password, Buffer.from(salt, 'base64url'), { N: +N, r: +r, p: +p, keylen: expected.length })
  return timingSafeEqual(got, expected)
}

/**
 * The way back into an account without mail: 16 letters and digits (80 bits), shown once, kept as a hash.
 * No 0/O, 1/I/L - it is read from a screenshot or paper.
 */
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export function newRecoveryCode(): string {
  const bytes = randomBytes(16)
  const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length])
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-')
}
const recoveryHash = (code: string) => sha256(code.toUpperCase().replace(/[^0-9A-Z]/g, ''))

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

// ---- attempts -----------------------------------------------------------------------------------------

/** Failed password or recovery tries per email: 10 in 15 minutes, then wait. Counted in memory. */
class Attempts {
  private readonly fails = new Map<string, number[]>()
  constructor(
    private readonly max = 10,
    private readonly windowMs = 15 * 60_000,
  ) {}
  blocked(key: string, now = Date.now()) {
    const recent = (this.fails.get(key) ?? []).filter((t) => now - t < this.windowMs)
    this.fails.set(key, recent)
    if (recent.length === 0) this.fails.delete(key)
    return recent.length >= this.max
  }
  fail(key: string, now = Date.now()) {
    // Random emails must not grow the map for ever: forget the stale ones now and then.
    if (this.fails.size > 10_000) for (const k of [...this.fails.keys()]) this.blocked(k, now)
    this.fails.set(key, [...(this.fails.get(key) ?? []), now])
  }
  clear(key: string) {
    this.fails.delete(key)
  }
}

// ---- the service ------------------------------------------------------------------------------------

type UserRow = {
  id: string
  email: string
  email_verified: boolean
  name: string | null
  password_hash: string | null
  google: boolean
}

const USER_COLUMNS = `u.id, u.email, u.email_verified, u.name, u.password_hash,
  exists (select 1 from identities i where i.user_id = u.id and i.provider = 'google') as google`

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  emailVerified: r.email_verified,
  name: r.name,
  hasPassword: r.password_hash !== null,
  google: r.google,
})

/**
 * `emailTrusted`: Google owns the address for good (gmail.com, or a Workspace domain - `hd`). Another address may have
 * been verified once and since given to someone else (a university mailbox): it is not enough to claim an account.
 */
export type GoogleProfile = { subject: string; email: string; emailVerified: boolean; emailTrusted: boolean; name?: string }

export class AccountService {
  private readonly attempts = new Attempts()

  constructor(private readonly db: Db) {}

  private async userBy(where: string, value: string): Promise<UserRow | undefined> {
    const { rows } = await this.db.query<UserRow>(`select ${USER_COLUMNS} from users u where ${where} = $1`, [value])
    return rows[0]
  }

  // ---- sessions

  private async startSession(userId: string, userAgent?: string): Promise<SignedIn> {
    const token = newToken()
    const { rows } = await this.db.query<{ expires_at: Date }>(
      `insert into sessions (token_hash, user_id, expires_at, user_agent)
       values ($1, $2, now() + make_interval(days => $3), $4) returning expires_at`,
      [sha256(token), userId, SESSION.idleDays, userAgent?.slice(0, 200) ?? null],
    )
    const user = await this.userBy('u.id', userId)
    return { user: toUser(user!), token, expiresAt: new Date(rows[0].expires_at) }
  }

  /**
   * The user behind a session token, or null (unknown, expired). A session used again after a day is moved on
   * (`renewed` - the cookie is sent again with the new date): someone who comes back weekly stays signed in.
   * The token itself does not change, so parallel requests and several tabs can never trip over each other.
   */
  async session(token: string): Promise<{ user: User; signedInAt: Date; renewed?: Date } | null> {
    const { rows } = await this.db.query<UserRow & { expires_at: Date; last_seen_at: Date; created_at: Date }>(
      `select ${USER_COLUMNS}, s.expires_at, s.last_seen_at, s.created_at
       from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now()`,
      [sha256(token)],
    )
    const row = rows[0]
    if (!row) return null
    const user = toUser(row)
    const signedInAt = new Date(row.created_at)
    if (Date.now() - new Date(row.last_seen_at).getTime() < SESSION.renewAfterHours * 3_600_000) return { user, signedInAt }
    const { rows: renewed } = await this.db.query<{ expires_at: Date }>(
      `update sessions set last_seen_at = now(),
         expires_at = least(now() + make_interval(days => $2), created_at + make_interval(days => $3))
       where token_hash = $1 returning expires_at`,
      [sha256(token), SESSION.idleDays, SESSION.maxDays],
    )
    return renewed[0] ? { user, signedInAt, renewed: new Date(renewed[0].expires_at) } : null
  }

  async signOut(token: string, everywhere = false) {
    if (everywhere) {
      await this.db.query('delete from sessions where user_id = (select user_id from sessions where token_hash = $1)', [sha256(token)])
    } else {
      await this.db.query('delete from sessions where token_hash = $1', [sha256(token)])
    }
  }

  /** Expired sessions are only dead rows; cleared on start and once a day. */
  async dropExpiredSessions(): Promise<void> {
    await this.db.query('delete from sessions where expires_at <= now()')
  }

  // ---- email + password

  private checkStrength(password: string) {
    if (password.length < PASSWORD.min || password.length > PASSWORD.max) {
      throw new AccountError('weak_password', `A password has ${PASSWORD.min}-${PASSWORD.max} characters`)
    }
  }

  /** A new account; the recovery code is shown to the user once and never again. */
  async register(input: { email: string; password: string; name?: string; userAgent?: string }): Promise<SignedIn & { recoveryCode: string }> {
    this.checkStrength(input.password)
    const email = normalizeEmail(input.email)
    const recoveryCode = newRecoveryCode()
    const { rows } = await this.db.query<{ id: string }>(
      `insert into users (email, name, password_hash, recovery_hash) values ($1, $2, $3, $4)
       on conflict (email) do nothing returning id`,
      [email, input.name?.trim() || null, await hashPassword(input.password), recoveryHash(recoveryCode)],
    )
    if (!rows[0]) throw new AccountError('email_taken', 'An account with this email exists')
    return { ...(await this.startSession(rows[0].id, input.userAgent)), recoveryCode }
  }

  async login(input: { email: string; password: string; userAgent?: string }): Promise<SignedIn> {
    const email = normalizeEmail(input.email)
    if (this.attempts.blocked(email)) throw new AccountError('too_many_attempts', 'Too many tries, wait 15 minutes')
    const user = await this.userBy('u.email', email)
    // The same work and the same answer whether the email exists or not.
    const ok = user?.password_hash
      ? await checkPassword(input.password, user.password_hash)
      : (await hashPassword(input.password), false)
    if (!user || !ok) {
      this.attempts.fail(email)
      if (user && !user.password_hash && user.google) throw new AccountError('no_password', 'This account signs in with Google')
      throw new AccountError('bad_credentials', 'Wrong email or password')
    }
    this.attempts.clear(email)
    return this.startSession(user.id, input.userAgent)
  }

  /**
   * A forgotten password, without mail: the recovery code sets a new password. Every other session ends
   * and a new recovery code replaces the used one.
   */
  async recover(input: { email: string; recoveryCode: string; newPassword: string; userAgent?: string }): Promise<SignedIn & { recoveryCode: string }> {
    this.checkStrength(input.newPassword)
    const email = normalizeEmail(input.email)
    if (this.attempts.blocked(email)) throw new AccountError('too_many_attempts', 'Too many tries, wait 15 minutes')
    const recoveryCode = newRecoveryCode()
    const { rows } = await this.db.query<{ id: string }>(
      `update users set password_hash = $3, recovery_hash = $4 where email = $1 and recovery_hash = $2 returning id`,
      [email, recoveryHash(input.recoveryCode), await hashPassword(input.newPassword), recoveryHash(recoveryCode)],
    )
    if (!rows[0]) {
      this.attempts.fail(email)
      throw new AccountError('bad_recovery', 'Wrong email or recovery code')
    }
    this.attempts.clear(email)
    await this.db.query('delete from sessions where user_id = $1', [rows[0].id])
    return { ...(await this.startSession(rows[0].id, input.userAgent)), recoveryCode }
  }

  /** Sets or changes the password of a signed-in user (the current one is asked when there is one); other sessions end. */
  async changePassword(
    userId: string,
    keepToken: string,
    input: { current?: string; next: string },
    signedInAt: Date,
  ): Promise<{ recoveryCode?: string }> {
    this.checkStrength(input.next)
    const user = await this.userBy('u.id', userId)
    if (!user) throw new AccountError('bad_credentials', 'No such user')
    if (user.password_hash) {
      if (!(input.current && (await checkPassword(input.current, user.password_hash)))) {
        throw new AccountError('bad_credentials', 'The current password is wrong')
      }
    } else {
      // A borrowed device must not be enough to add a password and lock the owner out.
      this.requireFreshSignIn(signedInAt)
    }
    // The first password of a Google account comes with its recovery code.
    const recoveryCode = user.password_hash ? undefined : newRecoveryCode()
    await this.db.query(
      `update users set password_hash = $2, recovery_hash = coalesce($3, recovery_hash) where id = $1`,
      [userId, await hashPassword(input.next), recoveryCode ? recoveryHash(recoveryCode) : null],
    )
    await this.db.query('delete from sessions where user_id = $1 and token_hash <> $2', [userId, sha256(keepToken)])
    return recoveryCode ? { recoveryCode } : {}
  }

  requireFreshSignIn(signedInAt: Date) {
    if (Date.now() - signedInAt.getTime() > FRESH_SIGN_IN_MINUTES * 60_000) {
      throw new AccountError('reauth_required', `Sign in again (within ${FRESH_SIGN_IN_MINUTES} minutes) first`)
    }
  }

  /** Asks the password again before something that cannot be undone (deleting the account). */
  async confirmPassword(userId: string, password: string): Promise<void> {
    const user = await this.userBy('u.id', userId)
    const key = user?.email ?? userId
    if (this.attempts.blocked(key)) throw new AccountError('too_many_attempts', 'Too many tries, wait 15 minutes')
    if (!user?.password_hash || !(await checkPassword(password, user.password_hash))) {
      this.attempts.fail(key)
      throw new AccountError('bad_credentials', 'The password is wrong')
    }
  }

  /** A new recovery code (the old one stops working) - for someone who lost theirs while signed in. */
  async newRecovery(userId: string): Promise<string> {
    const code = newRecoveryCode()
    await this.db.query('update users set recovery_hash = $2 where id = $1', [userId, recoveryHash(code)])
    return code
  }

  // ---- Google

  /**
   * Signs in with a Google account Google has vouched for. Found by Google's id (`sub`), never by email alone.
   * The email of a password account that Google now proves belongs to this person: the account is theirs - linked,
   * and since its password was set by whoever typed the address in (unproven, no mail is sent), that password
   * and every session are dropped (`passwordCleared`). This closes "register someone else's email first".
   */
  async googleSignIn(profile: GoogleProfile, userAgent?: string): Promise<SignedIn & { passwordCleared?: boolean }> {
    if (!profile.emailVerified) throw new AccountError('bad_credentials', 'Google has not verified this email')
    const known = await this.db.query<{ user_id: string }>(
      `select user_id from identities where provider = 'google' and subject = $1`,
      [profile.subject],
    )
    if (known.rows[0]) return this.startSession(known.rows[0].user_id, userAgent)

    const email = normalizeEmail(profile.email)
    const existing = await this.userBy('u.email', email)
    let userId: string
    let passwordCleared = false
    if (existing && !profile.emailTrusted) {
      // The address may have had another owner: sign in the old way first (linking from there is a later step).
      throw new AccountError('email_taken', 'An account with this email exists; sign in with its password')
    }
    if (existing) {
      userId = existing.id
      if (!existing.email_verified) {
        passwordCleared = existing.password_hash !== null
        await this.db.query(
          `update users set email_verified = true, password_hash = null, recovery_hash = null where id = $1`,
          [userId],
        )
        await this.db.query('delete from sessions where user_id = $1', [userId])
      }
    } else {
      const { rows } = await this.db.query<{ id: string }>(
        `insert into users (email, email_verified, name) values ($1, true, $2)
         on conflict (email) do update set email_verified = true returning id`,
        [email, profile.name?.trim() || null],
      )
      userId = rows[0].id
    }
    await this.db.query(
      `insert into identities (provider, subject, user_id) values ('google', $1, $2) on conflict do nothing`,
      [profile.subject, userId],
    )
    return { ...(await this.startSession(userId, userAgent)), ...(passwordCleared ? { passwordCleared } : {}) }
  }

  // ---- progress

  /** The stored progress and its revision (0 = nothing stored yet). */
  async progress(userId: string): Promise<{ data: unknown; revision: number }> {
    const { rows } = await this.db.query<{ data: unknown; revision: number }>(
      'select data, revision from progress where user_id = $1',
      [userId],
    )
    return rows[0] ?? { data: null, revision: 0 }
  }

  /**
   * Stores the progress if nobody stored another one since `revision` (another device): otherwise null and the
   * caller merges with the newer one and tries again. Two devices never silently overwrite each other.
   */
  async saveProgress(userId: string, data: unknown, revision: number): Promise<number | null> {
    const { rows } = await this.db.query<{ revision: number }>(
      revision === 0
        ? `insert into progress (user_id, data) values ($1, $2) on conflict do nothing returning revision`
        : `update progress set data = $2, revision = revision + 1, updated_at = now()
           where user_id = $1 and revision = $3 returning revision`,
      revision === 0 ? [userId, JSON.stringify(data)] : [userId, JSON.stringify(data), revision],
    )
    return rows[0]?.revision ?? null
  }

  async deleteAccount(userId: string) {
    await this.db.query('delete from users where id = $1', [userId])
  }
}
