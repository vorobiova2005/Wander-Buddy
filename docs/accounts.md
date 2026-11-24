# 👤 Accounts

Sign-in with **email + password** or **Google**, so the player's progress follows them to another browser or phone.
Code: `server/src/accounts.ts` (rules), `server/src/auth-routes.ts` (HTTP), `server/src/google.ts`, `server/src/db.ts`.
Without `DATABASE_URL` none of it exists and the app works as before - progress only in the browser (`npm run dev:*`).
`docker compose` always starts the database and needs `POSTGRES_PASSWORD`.

## Storage

PostgreSQL 17 in its own container (`wander-buddy-db`, volume `wander-buddy-db`, not published on the host). The
schema is applied by the server on start (`MIGRATIONS` in `db.ts`, recorded in `schema_migrations`; a released step is
never edited - a change is a new step). Tests run the same SQL on PGlite (PostgreSQL in WebAssembly) - no database
server needed in the gate or CI.

| Table | What |
| --- | --- |
| `users` | email (lower-case, unique), `email_verified`, name, `password_hash`, `recovery_hash` |
| `identities` | `(provider, subject)` → user: a Google account by its stable id (`sub`), never by email |
| `sessions` | SHA-256 of the token, user, `last_seen_at`, `expires_at`, user agent |
| `progress` | the player's progress (JSON, the web's `Progress` v1), `revision` |

Nothing that would let someone in is stored as is: passwords as scrypt hashes, session tokens and recovery codes as
SHA-256 (they are 256 and 80 random bits - a slow hash adds nothing there).

## Sessions - why there are no refresh tokens

A session is one random 256-bit token in a cookie:
`__Host-wb_session` - `HttpOnly` (page scripts never see it), `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`.
The server looks it up on each request.

- **Lifetime:** 30 days after the last use, at most a year after the sign-in. A session used again more than a day
  after its last renewal is moved on and the cookie is sent again with the new date.
- **The token never changes** while the session lives. Access + refresh token pairs exist so that a server can trust a
  short-lived token *without* asking a database (several services, no shared state). Here one server owns one
  database: a lookup by primary key is cheaper than the problems rotation brings - two tabs or parallel requests
  refreshing at once and logging each other out, a refresh lost on a bad connection. Nothing to "refresh", nothing to
  redo later: the same cookie works for the PWA (same origin); a future native app would send the same token as
  `Authorization: Bearer`.
- **Ending a session is immediate** (a JWT could not be revoked before it expires): sign-out deletes the row;
  "sign out everywhere", a password change and a recovery delete the user's other rows.
- Expired rows are deleted on start and daily.

## Email + password

- Password 8-128 characters; **scrypt** (N=2^16, r=8, p=2 - OWASP; built into Node, no native module). Parameters are
  stored with the hash, so they can be raised later.
- Wrong email and wrong password answer the same (`bad_credentials`) after the same work. 10 failures per email in
  15 minutes → `too_many_attempts`. At most 30 password operations a minute for the whole server (scrypt costs 64 MiB).
- **Known limit:** both counters are not per client. Someone may keep an email locked out of password sign-in
  (Google still works), or keep everyone's password sign-in busy. A per-IP counter needs the client's address from the
  host's reverse proxy, which this setup does not pass on reliably yet.
- **No mail is sent** (there is no mail service), so the address is not proven (`email_verified = false`) and
  "forgot password" cannot be a link by mail. Instead:
  - **Recovery code** - `XXXX-XXXX-XXXX-XXXX` (80 bits, no 0/O/1/I/L), shown **once** at sign-up; with it a new
    password can be set (`POST /api/auth/recover`). A used code is replaced by a new one (shown again); every other
    session ends. A signed-in user can get a new code (the old one stops working).
  - A Google account with the same email can always sign in (below).

## Google

OpenID Connect, authorization code flow with **PKCE**, the server as a confidential client:

1. `GET /api/auth/google?return=/progress` → cookie `__Host-wb_google` (state, PKCE verifier, nonce, return path;
   10 min) → 302 to Google.
2. Google → `GET /api/auth/google/callback?code&state`: the state must match the cookie (else the browser did not
   start this sign-in - login CSRF), the code is exchanged with the verifier, the ID token checked: issuer, audience,
   expiry, nonce. Its signature is not checked: it came straight from Google's token endpoint over TLS (OpenID Connect
   Core 1.0, 3.1.3.7, rule 6).
3. → 302 back to the return path (only a path on this site), signed in; a failure → `?auth=google_failed`,
   a cancel → `?auth=google_cancelled`.

**Same email, two ways in.** Found by Google's `sub` first. A new Google user whose email already has an account is
linked **only when Google owns that address for good** - `@gmail.com` or a Workspace domain (the `hd` claim). Another
address (a university mailbox) may have been verified once and since given to someone else: then
`?auth=google_email_taken`, sign in with the password. Otherwise:

| The existing account | What happens |
| --- | --- |
| email already vouched for by Google | Google is linked, nothing else changes |
| password only (email not proven) | Google is linked and the email is marked proven; **the password, the recovery code and all sessions are dropped** (`?auth=password_cleared`) |

The second row closes a known attack (account pre-hijacking): someone registers *your* email with *their* password
before you arrive; if Google were simply linked, they would keep a way in. Google proves who owns the address, so the
account goes to them. The real owner who had set the password loses nothing but the password - they can set a new one.

A Google user can add a password later (`POST /api/auth/password` without `current`); it comes with a recovery code.

**A borrowed device is not enough to take an account.** What gives a new way in or cannot be undone asks for proof:
a new recovery code and deleting the account - the password; for an account without a password, setting the first
one, a new recovery code and deleting it - a sign-in in the last 10 minutes (else 403 `reauth_required`: sign in
with Google again). The return path after Google is resolved as a browser would (`/	/evil.com` is `//evil.com`) and
must stay on this site.

Setting up: Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application); authorized
redirect URI `<PUBLIC_URL>/api/auth/google/callback` (e.g. `http://localhost:5173/...` for development);
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Without them the Google route does not exist and `/api/auth/me` says
`methods.google: false`.

## Other sites

A changing request (POST, PUT, DELETE) is accepted only with `Origin` = the site (`PUBLIC_URL`, or a CORS origin);
otherwise 403 `forbidden_origin`. Together with `SameSite=Lax`, a page elsewhere cannot act in the user's name.

## API

All under `/api`, JSON as everywhere ([architecture.md](architecture.md#api-contract)).

| Route | Body | Answer |
| --- | --- | --- |
| `GET /auth/me` | - | `{ user \| null, methods: { password, google } }` |
| `POST /auth/register` | `{ email, password, name? }` | `{ user, recoveryCode }` + cookie · 409 `email_taken` · 400 `weak_password` |
| `POST /auth/login` | `{ email, password }` | `{ user }` + cookie · 401 `bad_credentials` / `no_password` (Google only) · 429 `too_many_attempts` |
| `POST /auth/recover` | `{ email, recoveryCode, newPassword }` | `{ user, recoveryCode }` (the new one) + cookie · 401 `bad_recovery` |
| `POST /auth/logout` | `{ everywhere? }` | `{}` |
| `POST /auth/password` | `{ current?, next }` | `{ recoveryCode? }` (when it is the first password) |
| `POST /auth/recovery-code` | `{ password? }` | `{ recoveryCode }` |
| `DELETE /auth/account` | `{ password? }` | `{}` - the account and its progress are gone |
| `GET /auth/google`, `GET /auth/google/callback` | - | redirects (above) |
| `GET /progress` | - | `{ data \| null, revision }` (0 = nothing stored) |
| `PUT /progress` | `{ data, revision }` | `{ revision }` · 409 `conflict` with the stored `{ data, revision }` |

`user` = `{ id, email, emailVerified, name, hasPassword, google }`. Without a session: 401 `unauthorized`.

**Progress and two devices.** `PUT` succeeds only from the revision it was made from. A device behind gets 409 with
the newer progress, merges and saves again - two devices never silently overwrite each other. The body is at most
512 KB.

## In the browser

`web/src/lib/account.ts` - who is signed in (`useAccount`: `loading` · `off` (no accounts on this server) · `out` ·
`in` with the sync state) and the progress sync; `web/src/screens/AccountScreen.tsx` - the screen. No token is ever
in the page's code or storage: the cookie is HttpOnly.

| Moment | What happens to the progress |
| --- | --- |
| sign-in or sign-up | the account's and this browser's are merged (`mergeProgress`): a guest's quests move into the account |
| a tick or an undo | kept in localStorage at once, sent ~0.8 s later (`saving` → `saved`) |
| another device saved meanwhile | 409 → its progress is merged in → sent again (up to 5 tries) |
| a tick during a send | sent right after it; the send counts as done only when nothing is left |
| no network | `offline`, tried again in 30 s and on the next tick |
| the server refuses it (not the network) | `failed`, not tried again by itself |
| sign-out | waits until everything is sent - if it cannot be, the sign-out stops and says so (`not_saved`); then this browser forgets the progress |
| the session ended elsewhere | signed out here, the progress stays in this browser |
| "Почати прогрес заново" (error screen) | the empty progress is saved to the account too - else the next visit would merge the broken one back |
| the server does not answer at start | no account for now, asked again in 30 s (only a 404 means "no accounts here") |

**Merging** (`web/src/lib/progress.ts`): quest by quest the later change wins (`updatedAt`, set by every tick and
undo; older records - their latest tick), so an undo on the phone is not brought back by the laptop. Quests only one
side has are kept; `since` - the earlier; the celebrated level - the higher.

## Variables

`DATABASE_URL` (compose builds it from `POSTGRES_PASSWORD`, a hex string), `PUBLIC_URL`, `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET` - [README](../README.md#-cicd). A database for development without the whole compose:

```bash
docker run -d --name wb-dev-db -p 5432:5432 -e POSTGRES_USER=wander -e POSTGRES_DB=wander -e POSTGRES_PASSWORD=dev postgres:17-alpine
# Code/.env: DATABASE_URL=postgres://wander:dev@localhost:5432/wander  PUBLIC_URL=http://localhost:5173
```
