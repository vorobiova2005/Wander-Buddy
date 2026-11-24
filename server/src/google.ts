import { createHash, randomBytes } from 'node:crypto'
import type { GoogleProfile } from './accounts.js'

/**
 * "Sign in with Google": OpenID Connect, authorization code flow with PKCE, the server as a confidential client.
 * The browser only ever sees Google's sign-in page and our callback; the code is exchanged by the server.
 */

export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string }

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])

const random = () => randomBytes(32).toString('base64url')

/** One sign-in attempt: `state` ties the callback to this browser (kept in a cookie), `verifier` is PKCE, `nonce` binds the ID token. */
export type GoogleAttempt = { state: string; verifier: string; nonce: string }

export function startGoogle(config: GoogleConfig): { url: string; attempt: GoogleAttempt } {
  const attempt = { state: random(), verifier: random(), nonce: random() }
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: createHash('sha256').update(attempt.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  })
  return { url: `${AUTH_URL}?${params}`, attempt }
}

/**
 * Exchanges the code for the ID token and reads who signed in. The token comes straight from Google's token
 * endpoint over TLS, so its signature need not be checked (OpenID Connect Core 1.0, 3.1.3.7, rule 6);
 * issuer, audience, expiry and nonce are.
 */
export async function finishGoogle(
  config: GoogleConfig,
  code: string,
  attempt: GoogleAttempt,
  fetchFn: typeof fetch = fetch,
): Promise<GoogleProfile> {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: attempt.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`google token: HTTP ${res.status}`)
  const { id_token: idToken } = (await res.json()) as { id_token?: string }
  const claims = readIdToken(idToken)
  if (!ISSUERS.has(String(claims.iss))) throw new Error('google token: wrong issuer')
  if (claims.aud !== config.clientId) throw new Error('google token: wrong audience')
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now()) throw new Error('google token: expired')
  if (claims.nonce !== attempt.nonce) throw new Error('google token: wrong nonce')
  if (typeof claims.sub !== 'string' || typeof claims.email !== 'string') throw new Error('google token: no subject or email')
  return {
    subject: claims.sub,
    email: claims.email,
    emailVerified: claims.email_verified === true,
    // Google's advice: an address is Google's for good only on gmail.com or a Workspace domain (the `hd` claim).
    emailTrusted: claims.email.toLowerCase().endsWith('@gmail.com') || typeof claims.hd === 'string',
    ...(typeof claims.name === 'string' ? { name: claims.name } : {}),
  }
}

function readIdToken(token: string | undefined): Record<string, unknown> {
  const payload = token?.split('.')[1]
  if (!payload) throw new Error('google token: no ID token')
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
}
