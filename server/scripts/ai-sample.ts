/**
 * D10: a sample for the research question - what share of the AI's answers the server rejects, and why - over all
 * three kinds of AI answers: the trip verdict, the week plan of "the first 30 days", the day plan of "Travel Europe".
 * Runs real requests one by one against a LOCAL server, then takes this run's lines of its AI log (state/) and saves
 * them with a summary to docs/measurements-data/, so every figure in the thesis can be traced back.
 *
 *   npm run dev:server                                   (another terminal: the server whose log is read)
 *   npm run ai-sample -w server                          all three kinds
 *   npm run ai-sample -w server -- week trip             only these kinds
 *   SPACING_MS=20000 npm run ai-sample -w server         more time between requests
 *
 * Polite to the sources: one request at a time with a pause; a verdict from a new town asks Transitous once
 * (one-to-all) and OpenTripMap for its towns, a trip asks the price sources once per leg.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { AiStatsLog, summarize, type AiStatsEntry } from '../src/ai-stats.js'
import { addDays, todayIn } from '../src/time.js'

const BASE = process.env.BASE ?? 'http://localhost:8080'
const LOG = process.env.AI_LOG ?? 'state/ai-stats.v1.jsonl'
const SPACING_MS = Number(process.env.SPACING_MS ?? 15_000)
const OUT = new URL('../../docs/measurements-data/', import.meta.url)
const UA = 'WanderBuddy-ai-sample (+https://wander-buddy.zebaro.dev)'

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error('ai-sample runs against a local server only (its AI log is read from disk): BASE=http://localhost:8080')
  process.exit(2)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const today = todayIn()

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; ms: number; json: Record<string, unknown> }> {
  const t0 = performance.now()
  const res = await fetch(BASE + path, {
    method,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, ms: performance.now() - t0, json: (await res.json()) as Record<string, unknown> }
}

function report(kind: string, label: string, r: { status: number; ms: number; json: Record<string, unknown> }) {
  const ai = r.json.ai as { status?: string } | undefined
  const by = (r.json.by as string | undefined) ?? (r.json.verdict ? 'ai' : 'rules')
  const error = (r.json.error as { code?: string } | undefined)?.code
  console.log(`${kind.padEnd(7)} ${label.padEnd(44)} HTTP ${r.status}  ${error ?? `${by}/${ai?.status ?? '-'}`}  ${(r.ms / 1000).toFixed(1)} s`)
}

// ---- verdicts: university towns in Germany, the next two Saturdays, morning departure ----------------------

/** Saturdays within the weather forecast (16 days): the verdict needs the forecast. */
function nextSaturdays(n: number): string[] {
  const [y, m, d] = today.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const first = addDays(today, (6 - wd + 7) % 7 || 7)
  return Array.from({ length: n }, (_, i) => addDays(first, 7 * i))
}

const ORIGINS = ['Fulda', 'Kassel', 'Marburg', 'Gießen', 'Göttingen', 'Würzburg', 'Erfurt', 'Darmstadt', 'Mainz', 'Bamberg']

async function verdicts() {
  for (const date of nextSaturdays(2)) {
    for (const [i, from] of ORIGINS.entries()) {
      const lang = i % 4 === 3 ? 'en' : 'uk' // a quarter in English
      const q = new URLSearchParams({ from, date, time: '09:00', maxMinutes: '120', lang })
      report('verdict', `${from} ${date} ${lang}`, await call('GET', `/api/verdict?${q}`))
      await sleep(SPACING_MS)
    }
  }
}

// ---- week plans: arrivals around today, both citizenships, some steps done ---------------------------------

async function weeks() {
  const arrivals = [-12, -6, -2, 0, 3, 5]
  let n = 0
  for (const offset of arrivals) {
    for (const citizenship of ['eu', 'non_eu'] as const) {
      const arrival = addDays(today, offset)
      const profile = new URLSearchParams({ arrival, semesterStart: addDays(arrival, n % 2 ? 30 : 14), citizenship, erasmus: String(n % 3 !== 2) })
      const plan = await call('GET', `/api/settling/plan?${profile}`)
      const ids = ((plan.json.steps as { id: string }[] | undefined) ?? []).map((s) => s.id)
      const done = ids.slice(0, n % 4) // 0-3 steps already done
      const lang = n % 4 === 3 ? 'en' : 'uk'
      report('week', `${arrival} ${citizenship} done ${done.length} ${lang}`, await call('GET', `/api/settling/week?${profile}&done=${done.join(',')}&lang=${lang}`))
      n++
      await sleep(SPACING_MS)
    }
  }
}

// ---- trips: two or three cities, different regions of Europe -----------------------------------------------

const TRIPS: { home: string; stops: [string, number][] }[] = [
  { home: 'Fulda', stops: [['Praha', 2], ['Wien', 1]] },
  { home: 'Fulda', stops: [['Kraków', 2], ['Praha', 1]] },
  { home: 'Frankfurt am Main', stops: [['Strasbourg', 1], ['Basel', 1]] },
  { home: 'Kassel', stops: [['Amsterdam', 2], ['Bruxelles', 1]] },
  { home: 'Würzburg', stops: [['München', 1], ['Salzburg', 1], ['Wien', 1]] },
  { home: 'Fulda', stops: [['Milano', 2], ['Bologna', 1]] },
  { home: 'Göttingen', stops: [['Hamburg', 1], ['København', 2]] },
  { home: 'Mainz', stops: [['Paris', 2]] },
  { home: 'Erfurt', stops: [['Dresden', 1], ['Wrocław', 1], ['Berlin', 1]] },
  { home: 'Marburg', stops: [['Budapest', 2], ['Bratislava', 1]] },
]

const cityCache = new Map<string, unknown>()
async function city(name: string) {
  if (!cityCache.has(name)) {
    const r = await call('GET', `/api/cities?q=${encodeURIComponent(name)}`)
    const found = (r.json.cities as unknown[] | undefined)?.[0]
    if (!found) throw new Error(`no city named ${name}`)
    cityCache.set(name, found)
  }
  return cityCache.get(name)
}

async function trips() {
  for (const [i, t] of TRIPS.entries()) {
    const lang = i % 4 === 3 ? 'en' : 'uk'
    const body = {
      home: await city(t.home),
      stops: await Promise.all(t.stops.map(async ([name, nights]) => ({ city: await city(name), nights }))),
      start: addDays(today, 7 + (i % 3) * 7),
      returnHome: true,
      guests: 1,
    }
    report('trip', `${[t.home, ...t.stops.map((s) => s[0])].join('-')} ${lang}`, await call('POST', `/api/trip?lang=${lang}`, body))
    await sleep(SPACING_MS)
  }
}

// ---- run, then the log of this run ----------------------------------------------------------------------

const kinds = process.argv.slice(2).filter((k) => ['verdict', 'week', 'trip'].includes(k))
const run = kinds.length ? kinds : ['verdict', 'week', 'trip']
const started = new Date().toISOString()
console.log(`AI sample against ${BASE}, ${run.join(', ')}, ${SPACING_MS / 1000} s between requests\n`)
if (run.includes('verdict')) await verdicts()
if (run.includes('week')) await weeks()
if (run.includes('trip')) await trips()

const entries: AiStatsEntry[] = new AiStatsLog(LOG).read(started)
const groups: Record<string, ReturnType<typeof summarize>> = {}
for (const kind of ['verdict', 'week', 'trip'] as const) {
  for (const lang of ['uk', 'en'] as const) {
    const part = entries.filter((e) => (e.kind ?? 'verdict') === kind && (e.lang ?? 'uk') === lang)
    if (part.length) groups[`${kind}.${lang}`] = { ...summarize(part, started, 0), recent: [] }
  }
}
const all = summarize(entries, started, 0)

console.log('\n| Kind | Lang | Asked | Answers | Rejected | Share | OK 1st | OK 2nd | Rules (invalid) | Unavailable |')
console.log('| ---- | ---- | ----: | ------: | -------: | ----: | -----: | -----: | --------------: | ----------: |')
for (const [key, s] of Object.entries(groups)) {
  const [kind, lang] = key.split('.')
  const share = s.rejectedShare === null ? '-' : `${(s.rejectedShare * 100).toFixed(1)} %`
  console.log(`| ${kind} | ${lang} | ${s.verdicts} | ${s.answers} | ${s.rejectedAnswers} | ${share} | ${s.acceptedFirstTry} | ${s.acceptedSecondTry} | ${s.byStatus.invalid ?? 0} | ${s.byStatus.unavailable ?? 0} |`)
}
console.log(`\nAll: ${all.answers} answers, ${all.rejectedAnswers} rejected (${all.rejectedShare === null ? '-' : (all.rejectedShare * 100).toFixed(1) + ' %'}); reasons: ${JSON.stringify(all.reasons)}`)

mkdirSync(OUT, { recursive: true })
const stamp = started.slice(0, 16).replace(/[:T]/g, '-')
writeFileSync(new URL(`ai-sample-${stamp}.jsonl`, OUT), entries.map((e) => JSON.stringify(e)).join('\n') + '\n')
writeFileSync(new URL(`ai-sample-${stamp}.json`, OUT), JSON.stringify({ base: BASE, started, finished: new Date().toISOString(), groups, all: { ...all, recent: [] } }, null, 2) + '\n')
console.log(`\nsaved docs/measurements-data/ai-sample-${stamp}.json(.jsonl)`)
