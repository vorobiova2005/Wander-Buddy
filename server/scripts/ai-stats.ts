/**
 * The AI research log of a running Wander Buddy: what share of the AI's answers the server rejected, and why.
 * Prints the JSON of /api/admin/ai-stats - the summary and the latest answers worth reading by hand.
 *
 *   npm run stats -w server                 the local server, the last 7 days
 *   npm run stats -w server -- 30           the last 30 days
 *   npm run stats -w server -- 30 week      the week plans of "the first 30 days" instead of the verdicts
 *   npm run stats -w server -- 30 verdict en   the answers in English (Ukrainian by default)
 *   npm run stats:prod -w server [-- 30 …]  production (https://wander-buddy.zebaro.dev), the same arguments
 *   BASE=https://… npm run stats -w server  any other server
 *
 * The token comes from Code/.env: ADMIN_TOKEN (the local server's), ADMIN_TOKEN_PROD with --prod.
 */
const args = process.argv.slice(2)
const prod = args.includes('--prod')
const [days = '7', kindArg, langArg] = args.filter((a) => a !== '--prod')
const BASE = process.env.BASE ?? (prod ? 'https://wander-buddy.zebaro.dev' : 'http://localhost:8080')
const tokenName = prod ? 'ADMIN_TOKEN_PROD' : 'ADMIN_TOKEN'
const token = process.env[tokenName]?.trim()
const kind = kindArg === 'week' ? 'week' : 'verdict'
const lang = langArg === 'en' ? 'en' : 'uk'

if (!token) {
  console.error(`${tokenName} is not set (Code/.env)`)
  process.exit(1)
}

const res = await fetch(`${BASE}/api/admin/ai-stats?days=${encodeURIComponent(days)}&kind=${kind}&lang=${lang}`, {
  headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
})
const body = await res.text()
if (!res.ok) {
  console.error(`HTTP ${res.status}: ${body}`)
  process.exit(1)
}
console.log(JSON.stringify(JSON.parse(body), null, 2))
