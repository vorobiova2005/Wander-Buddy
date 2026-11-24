/**
 * The AI research log of a running Wander Buddy: what share of the AI's answers the server rejected, and why.
 * Prints the JSON of /api/admin/ai-stats - the summary and the latest answers worth reading by hand.
 *
 *   npm run stats -w server                 the local server, the last 7 days
 *   npm run stats -w server -- 30           the last 30 days
 *   npm run stats -w server -- 30 week      the week plans of "the first 30 days" instead of the verdicts
 *   npm run stats -w server -- 30 verdict en   the answers in English (Ukrainian by default)
 *   BASE=https://wander-buddy.zebaro.dev npm run stats -w server
 *
 * ADMIN_TOKEN comes from Code/.env (the same value the server has).
 */
const BASE = process.env.BASE ?? 'http://localhost:8080'
const token = process.env.ADMIN_TOKEN?.trim()
const days = process.argv[2] ?? '7'
const kind = process.argv[3] === 'week' ? 'week' : 'verdict'
const lang = process.argv[4] === 'en' ? 'en' : 'uk'

if (!token) {
  console.error('ADMIN_TOKEN is not set (Code/.env)')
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
