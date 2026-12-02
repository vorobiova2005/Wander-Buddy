/**
 * Step 08 measurements against a running Wander Buddy (production by default). Prints Markdown tables and saves the
 * raw numbers as JSON next to docs/measurements.md, so every figure in the thesis can be traced back.
 *
 *   npm run measure -w server -- routes            accuracy: the control routes from Fulda vs bahn.de
 *   npm run measure -w server -- timing            response time: a new search vs the same search again (cache)
 *   BASE=http://localhost:8080 npm run measure -w server -- timing
 *
 * Polite to the sources: new searches (that reach Transitous, Open-Meteo, OpenTripMap, Groq) are few and spaced;
 * repeated searches are answered from the server's cache and cost the sources nothing.
 */
import { mkdirSync, writeFileSync } from 'node:fs'

const BASE = process.env.BASE ?? 'https://wander-buddy.zebaro.dev'
const OUT = new URL('../../docs/measurements-data/', import.meta.url)
const UA = 'WanderBuddy-measure (+https://wander-buddy.zebaro.dev)'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function timed(path: string): Promise<{ ms: number; status: number; cache: string | null; body: unknown }> {
  const t0 = performance.now()
  const res = await fetch(BASE + path, { headers: { 'User-Agent': UA, Accept: 'application/json' } })
  const body = await res.json()
  return { ms: performance.now() - t0, status: res.status, cache: res.headers.get('x-cache'), body }
}

function save(name: string, data: unknown) {
  mkdirSync(OUT, { recursive: true })
  writeFileSync(new URL(name, OUT), JSON.stringify({ base: BASE, at: new Date().toISOString(), ...(data as object) }, null, 2) + '\n')
}

// ---- accuracy -------------------------------------------------------------------------------------

/** docs/control-routes.md: bahn.de, Sat 21.11.2026, from 09:00, Deutschland-Ticket connections only. */
const CONTROL = [
  { town: 'Schlüchtern', bahn: { dep: '09:12', arr: '09:37', transfers: 0 } },
  { town: 'Bad Hersfeld', bahn: { dep: '09:20', arr: '09:48', transfers: 0 } },
  { town: 'Gelnhausen', bahn: { dep: '09:12', arr: '09:59', transfers: 0 } },
  { town: 'Hanau', bahn: { dep: '09:12', arr: '10:13', transfers: 0 } },
  { town: 'Eisenach', bahn: { dep: '09:20', arr: '10:40', transfers: 1 } },
  { town: 'Frankfurt am Main', bahn: { dep: '09:12', arr: '10:33', transfers: 0 } },
  { town: 'Kassel', bahn: { dep: '09:20', arr: '10:51', transfers: 0 } },
  { town: 'Gießen', bahn: { dep: '09:33', arr: '11:16', transfers: 0 } },
  { town: 'Würzburg', bahn: { dep: '10:12', arr: '12:00', transfers: 1 } },
  { town: 'Marburg', bahn: { dep: '09:33', arr: '11:34', transfers: 2 } },
]
const THRESHOLD_MIN = 10

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const berlin = (iso: string) =>
  new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

type City = { name: string; minutes: number; transfers: number; arrival: string; station: { name: string } }

async function routes() {
  // One search covers all ten routes: up to 3 h (Würzburg arrives at 12:00), villages included in the list.
  const r = await timed('/api/reachable?from=Fulda&date=2026-11-21&time=09:00&maxMinutes=180&villages=true')
  if (r.status !== 200) throw new Error(`reachable answered ${r.status}: ${JSON.stringify(r.body)}`)
  const cities = (r.body as { cities: City[] }).cities
  const rows = CONTROL.map((c) => {
    const found = cities.find((x) => x.name === c.town)
    if (!found) return { ...c, found: null }
    const arr = berlin(found.arrival)
    const diff = toMin(arr) - toMin(c.bahn.arr)
    return {
      ...c,
      found: { station: found.station.name, arrival: arr, minutes: found.minutes, transfers: found.transfers },
      bahnMinutesFrom0900: toMin(c.bahn.arr) - toMin('09:00'),
      arrivalDiff: diff,
      ok: Math.abs(diff) <= THRESHOLD_MIN,
      sameTransfers: found.transfers === c.bahn.transfers,
    }
  })
  save('routes.json', { threshold: THRESHOLD_MIN, responseMs: Math.round(r.ms), cache: r.cache, towns: cities.length, rows })

  console.log(`\nAccuracy - Fulda, Sat 21.11.2026, 09:00, up to 180 min (${cities.length} towns; ${BASE}, x-cache ${r.cache})\n`)
  console.log('| # | Town | bahn.de arrival | Wander Buddy arrival | Δ min | Minutes from 09:00 (bahn / WB) | Transfers (bahn / WB) | WB station |')
  console.log('| -: | ---- | --------------- | -------------------- | ----: | ------------------------------ | --------------------- | ---------- |')
  rows.forEach((row, i) => {
    if (!row.found) {
      console.log(`| ${i + 1} | ${row.town} | ${row.bahn.arr} | not found | - | - | ${row.bahn.transfers} / - | - |`)
      return
    }
    const d = row.arrivalDiff!
    console.log(
      `| ${i + 1} | ${row.town} | ${row.bahn.arr} | ${row.found.arrival} | ${d > 0 ? '+' : ''}${d}${row.ok ? '' : ' ⚠️'} | ` +
        `${row.bahnMinutesFrom0900} / ${row.found.minutes} | ${row.bahn.transfers} / ${row.found.transfers}${row.sameTransfers ? '' : ' ⚠️'} | ${row.found.station} |`,
    )
  })
  const found = rows.filter((x) => x.found)
  const ok = found.filter((x) => x.ok)
  const diffs = found.map((x) => Math.abs(x.arrivalDiff!))
  console.log(
    `\nFound ${found.length}/${rows.length}; within ±${THRESHOLD_MIN} min: ${ok.length}/${rows.length}; ` +
      `mean |Δ| ${(diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length)).toFixed(1)} min; ` +
      `same transfers: ${found.filter((x) => x.sameTransfers).length}/${found.length}`,
  )
}

// ---- response time --------------------------------------------------------------------------------

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
  return { n: s.length, mean: xs.reduce((a, b) => a + b, 0) / xs.length, median: mid, min: s[0], max: s.at(-1)! }
}

async function timing() {
  const COLD = Number(process.env.COLD ?? 3)
  const WARM = Number(process.env.WARM ?? 10)
  // A new search = a departure time nobody asked before (the answers are cached per search). The town→station and
  // places caches stay warm, as for a real user: "cold" here is "a new search", not "an empty server".
  const minute = 10 + Math.floor(Math.random() * 40)
  const times = Array.from({ length: COLD }, (_, i) => `${String(7 + i).padStart(2, '0')}:${String(minute).padStart(2, '0')}`)
  const q = (time: string) => `from=Fulda&date=2026-11-28&time=${encodeURIComponent(time)}&maxMinutes=120`

  const results: Record<string, { cold: number[]; warm: number[]; caches: string[] }> = {
    health: { cold: [], warm: [], caches: [] },
    stations: { cold: [], warm: [], caches: [] },
    reachable: { cold: [], warm: [], caches: [] },
    destinations: { cold: [], warm: [], caches: [] },
    verdict: { cold: [], warm: [], caches: [] },
  }
  const run = async (name: string, path: string, kind: 'cold' | 'warm') => {
    const r = await timed(path)
    if (r.status !== 200) throw new Error(`${path} answered ${r.status}`)
    results[name][kind].push(r.ms)
    if (r.cache) results[name].caches.push(`${kind}:${r.cache}`)
    const ai = (r.body as { ai?: { status: string } }).ai?.status
    console.log(`${kind.padEnd(4)} ${name.padEnd(12)} ${Math.round(r.ms).toString().padStart(6)} ms${r.cache ? ` x-cache=${r.cache}` : ''}${ai ? ` ai=${ai}` : ''}`)
  }

  for (let i = 0; i < WARM; i++) await run('health', '/api/health', 'warm')
  for (let i = 0; i < WARM; i++) await run('stations', '/api/stations?q=Fulda', 'warm')
  for (const [i, time] of times.entries()) {
    // The order of a real visit: the towns, then the verdict over them.
    await run('reachable', `/api/reachable?${q(time)}`, 'cold')
    await run('destinations', `/api/destinations?${q(time)}`, 'cold')
    await run('verdict', `/api/verdict?${q(time)}`, 'cold')
    for (let k = 0; k < WARM; k++) {
      await run('reachable', `/api/reachable?${q(time)}`, 'warm')
      await run('destinations', `/api/destinations?${q(time)}`, 'warm')
      await run('verdict', `/api/verdict?${q(time)}`, 'warm')
    }
    // Groq's free plan: 8 000 tokens a minute, one verdict ≈ 3 400 - keep new verdicts a minute apart.
    if (i < times.length - 1) await sleep(60_000)
  }

  const table = Object.entries(results).map(([name, r]) => ({
    name,
    cold: r.cold.length ? stats(r.cold) : null,
    warm: r.warm.length ? stats(r.warm) : null,
  }))
  save(process.env.MEASURE_FILE ?? 'timing.json', { cold: COLD, warm: WARM, times, date: '2026-11-28', table, raw: results })

  const f = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`)
  const cell = (s: ReturnType<typeof stats> | null) => (s ? `${f(s.mean)} | ${f(s.median)} | ${f(s.min)}-${f(s.max)} | ${s.n}` : '- | - | - | -')
  console.log(`\nResponse time (${BASE}; Fulda, Sat 28.11.2026, up to 120 min)\n`)
  console.log('| Endpoint | New search: mean | median | min-max | n | Repeated (cache): mean | median | min-max | n |')
  console.log('| -------- | ---: | ---: | ---: | -: | ---: | ---: | ---: | -: |')
  for (const row of table) console.log(`| \`/api/${row.name}\` | ${cell(row.cold)} | ${cell(row.warm)} |`)
}

// ---- response time of the diploma's parts (D10) ------------------------------------------------------

/** The next Saturday at least a week ahead, in the forecast's range (the verdict needs the weather). */
function saturdayAhead(): string {
  const d = new Date(Date.now() + 7 * 86_400_000)
  d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7))
  return d.toISOString().slice(0, 10)
}
const addDaysIso = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10)

async function send(method: 'GET' | 'POST', path: string, body?: unknown) {
  const t0 = performance.now()
  const res = await fetch(BASE + path, {
    method,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json()) as Record<string, unknown>
  return { ms: performance.now() - t0, status: res.status, cache: res.headers.get('x-cache'), json }
}

/**
 * The diploma's new answers, new vs the same again: the weekend search from Austria and Latvia (every train and
 * coach), the AI verdict there, "Travel Europe" (a whole trip and a suggested route), the AI week plan of "the
 * first 30 days" in Austria and Latvia. Against a LOCAL server on the `diploma` branch (production runs the
 * coursework). A "new" request differs in its time or date, so nothing of it is cached as a whole; the smaller caches
 * (station → town, places, cities) stay warm, as for a real user.
 */
/** The diploma's measurements need the `diploma` branch: a local server (production runs the coursework). */
function localOnly(what: string) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    console.error(`${what} measures the diploma branch: run a local server and set BASE=http://localhost:8080`)
    process.exit(2)
  }
}

async function diploma() {
  localOnly('diploma')
  const COLD = Number(process.env.COLD ?? 2)
  const WARM = Number(process.env.WARM ?? 5)
  const date = saturdayAhead()
  const rows: Record<string, { cold: number[]; warm: number[]; notes: string[] }> = {}
  const row = (name: string) => (rows[name] ??= { cold: [], warm: [], notes: [] })

  const measure = async (name: string, kind: 'cold' | 'warm', method: 'GET' | 'POST', path: string, body?: unknown) => {
    const r = await send(method, path, body)
    if (r.status !== 200) throw new Error(`${name}: ${path} answered ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`)
    row(name)[kind].push(r.ms)
    const ai = (r.json.ai as { status?: string } | undefined)?.status
    const by = r.json.by as string | undefined
    const towns = Array.isArray(r.json.cities) ? ` towns=${(r.json.cities as unknown[]).length}` : ''
    const note = `${kind}${r.cache ? ` x-cache=${r.cache}` : ''}${ai ? ` ai=${ai}` : ''}${by ? ` by=${by}` : ''}${towns}`
    row(name).notes.push(note)
    console.log(`${name.padEnd(22)} ${Math.round(r.ms).toString().padStart(6)} ms  ${note}`)
    return r.json
  }
  const coldAndWarm = async (name: string, method: 'GET' | 'POST', path: (i: number) => string, body?: (i: number) => unknown) => {
    for (let i = 0; i < COLD; i++) {
      await measure(name, 'cold', method, path(i), body?.(i))
      for (let k = 0; k < WARM; k++) await measure(name, 'warm', method, path(i), body?.(i))
      // Groq's free plan (8 000 tokens a minute) and the sources' quotas: new answers a minute apart.
      await sleep(Number(process.env.SPACING_MS ?? 60_000))
    }
  }

  // the weekend search: towns, then the verdict over them (as the web app asks)
  const minute = 10 + Math.floor(Math.random() * 40)
  for (const from of ['Wien', 'Rīga']) {
    const q = (i: number) => `from=${encodeURIComponent(from)}&date=${date}&time=${String(8 + i).padStart(2, '0')}:${minute}&maxMinutes=120`
    await coldAndWarm(`reachable ${from}`, 'GET', (i) => `/api/reachable?${q(i)}`)
    await coldAndWarm(`verdict ${from}`, 'GET', (i) => `/api/verdict?${q(i)}`)
  }

  // Travel Europe: the cities once (as the form does while typing), then a suggested route and a whole trip
  const city = async (name: string) => ((await send('GET', `/api/cities?q=${encodeURIComponent(name)}`)).json.cities as unknown[])[0]
  const [fulda, praha, wien] = [await city('Fulda'), await city('Praha'), await city('Wien')]
  await coldAndWarm('trip/suggest', 'POST', () => '/api/trip/suggest', (i) => ({
    home: fulda,
    days: 2 + i,
    countries: [],
    countryCount: 1,
    stops: [{ city: null, nights: 1 + i }],
  }))
  await coldAndWarm('trip', 'POST', () => '/api/trip?lang=uk', (i) => ({
    home: fulda,
    stops: [
      { city: praha, nights: 2 },
      { city: wien, nights: 1 },
    ],
    start: addDaysIso(date, 7 * i),
    returnHome: true,
    guests: 1,
  }))

  // the first 30 days: the AI week plan in Austria and Latvia
  const arrival = new Date().toISOString().slice(0, 10)
  for (const country of ['AT', 'LV']) {
    await coldAndWarm(`settling/week ${country}`, 'GET', (i) => {
      const p = new URLSearchParams({ arrival: addDaysIso(arrival, -i), semesterStart: addDaysIso(arrival, 14), citizenship: 'eu', erasmus: 'true', country, lang: 'uk' })
      return `/api/settling/week?${p}&done=`
    })
  }

  const table = Object.entries(rows).map(([name, r]) => ({ name, cold: r.cold.length ? stats(r.cold) : null, warm: r.warm.length ? stats(r.warm) : null, notes: r.notes }))
  // not NAME: shells set it (Git Bash: the folder's name)
  save(process.env.MEASURE_FILE ?? `timing-diploma-${new Date().toISOString().slice(0, 10)}.json`, { cold: COLD, warm: WARM, date, table })

  const f = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`)
  const cell = (s: ReturnType<typeof stats> | null) => (s ? `${f(s.mean)} | ${f(s.min)} - ${f(s.max)} | ${s.n}` : '- | - | -')
  console.log(`\nResponse time, diploma (${BASE}; Saturday ${date})\n`)
  console.log('| Request | New: mean | min - max | n | The same again: mean | min - max | n |')
  console.log('| ------- | ---: | ---: | -: | ---: | ---: | -: |')
  for (const r of table) console.log(`| ${r.name} | ${cell(r.cold)} | ${cell(r.warm)} |`)
}

// ---- the diploma's control routes (D10): Wander Buddy's side of docs/measurements-data/control-diploma.json --------

type Ref = { dep: string; arr: string; transfers: number; lines?: string } | null
type ControlSet = {
  id: string
  kind: 'reachable' | 'journey'
  from?: string
  zone?: string
  time: string
  maxMinutes?: number
  routes: { from?: string; to: string; ref: Ref }[]
}

/**
 * For each route of the control file: Wander Buddy's answer on the given day (the weekend search through the
 * running server - BASE, a local `diploma` server; a long-distance leg through the journey planner directly, as
 * "Travel Europe" asks it) next to the reference written into the file. Saves control-diploma-<date>.json.
 */
async function control(date: string | undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) {
    console.error('Usage: npm run measure -w server -- control YYYY-MM-DD   (the day the references were taken for)')
    process.exit(2)
  }
  localOnly('control')
  const { readFileSync } = await import('node:fs')
  const { zonedTimeToUtc } = await import('../src/time.js')
  const { createJourneyPlanner } = await import('../src/transit/index.js')
  const file = JSON.parse(readFileSync(new URL('control-diploma.json', OUT), 'utf8')) as {
    threshold: { regional: number; longDistance: number }
    sets: ControlSet[]
  }
  const planner = createJourneyPlanner()
  const local = (iso: string, zone: string) => new Intl.DateTimeFormat('de-DE', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  const berlin = (d: Date) => ({
    date: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d),
    time: new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(d),
  })

  const out: unknown[] = []
  for (const set of file.sets) {
    const zone = set.zone ?? 'Europe/Berlin'
    const leave = zonedTimeToUtc(date!, set.time, zone)
    const limit = set.kind === 'reachable' ? file.threshold.regional : file.threshold.longDistance
    console.log(`\n${set.id} (${date} ${set.time} ${zone}; within ±${limit} min of the reference)\n`)
    console.log('| # | Route | Reference dep - arr (transfers) | Wander Buddy dep - arr (transfers) | Δ arrival, min | Wander Buddy lines / station |')
    console.log('| -: | ----- | ---- | ---- | ---: | ---- |')

    let cities: City[] = []
    if (set.kind === 'reachable') {
      const b = berlin(leave)
      const r = await timed(`/api/reachable?from=${encodeURIComponent(set.from!)}&date=${b.date}&time=${encodeURIComponent(b.time)}&maxMinutes=${set.maxMinutes ?? 180}&villages=true`)
      if (r.status !== 200) throw new Error(`${set.id}: reachable answered ${r.status}: ${JSON.stringify(r.body)}`)
      cities = (r.body as { cities: City[] }).cities
    }
    for (const [i, route] of set.routes.entries()) {
      const from = route.from ?? set.from!
      let wb: { dep: string; arr: string; transfers: number; lines: string } | null = null
      if (set.kind === 'reachable') {
        const c = cities.find((x) => x.name === route.to)
        // the search gives the arrival and the minutes from the time asked (waiting included), not the train's departure
        if (c) wb = { dep: '-', arr: local(c.arrival, zone), transfers: c.transfers, lines: c.station.name }
      } else {
        const [a] = await planner.findCities(from, 1)
        const [b] = await planner.findCities(route.to, 1)
        const [j] = a && b ? await planner.journeys({ from: { ...a, name: a.name }, to: { ...b, name: b.name }, departure: leave, count: 3 }) : []
        if (j) wb = { dep: local(j.departure, zone), arr: local(j.arrival, zone), transfers: j.transfers, lines: j.legs.map((l) => l.line ?? l.mode).join(' > ') }
        await sleep(2_000) // polite to Transitous
      }
      const diff = wb && route.ref ? toMin(wb.arr) - toMin(route.ref.arr) : null
      const ok = diff === null ? null : Math.abs(diff) <= limit
      out.push({ set: set.id, from, to: route.to, ref: route.ref, wb, diff, ok })
      const ref = route.ref ? `${route.ref.dep} - ${route.ref.arr} (${route.ref.transfers})` : 'to fill in'
      const mine = wb ? `${wb.dep} - ${wb.arr} (${wb.transfers})` : 'not found'
      console.log(`| ${i + 1} | ${from} → ${route.to} | ${ref} | ${mine} | ${diff === null ? '-' : `${diff > 0 ? '+' : ''}${diff}${ok ? '' : ' ⚠️'}`} | ${wb?.lines ?? '-'} |`)
    }
  }
  save(`control-diploma-${date}.json`, { date, rows: out })
  const done = (out as { ok: boolean | null }[]).filter((r) => r.ok !== null)
  console.log(`\nCompared ${done.length} of ${out.length}; within the threshold: ${done.filter((r) => r.ok).length}`)
}

const what = process.argv[2]
if (what === 'routes') await routes()
else if (what === 'timing') await timing()
else if (what === 'diploma') await diploma()
else if (what === 'control') await control(process.argv[3])
else {
  console.error('Usage: npm run measure -w server -- routes | timing | diploma | control YYYY-MM-DD')
  process.exit(2)
}
