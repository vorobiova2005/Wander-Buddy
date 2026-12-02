/**
 * A whole "Travel Europe" trip with the live sources - to see it work end to end, and for the measurements:
 * cities by name, journeys and prices of every leg, places to sleep and to see, the AI's day plan and its check.
 * A few dozen requests to free sources and one or two AI calls; please do not loop it.
 *
 *   npm run trip -w server -- 2026-12-12 Fulda Praha:2 Wien:1          home, then city:nights ...; back home
 *   npm run trip -w server -- 2026-12-12 Fulda Praha:2 Wien:1 --one-way --lang=en
 */
import { createAiProvider } from '../src/ai/index.js'
import { createPlacesProvider } from '../src/enrichment/index.js'
import { createFareSearch } from '../src/prices/index.js'
import { createStayProvider } from '../src/stays/index.js'
import { createJourneyPlanner } from '../src/transit/index.js'
import { TripService, type TripRequest } from '../src/trip.js'
import { parseLang } from '../src/verdict.js'

const args = process.argv.slice(2)
const flags = args.filter((a) => a.startsWith('--'))
const [start, homeName, ...stopArgs] = args.filter((a) => !a.startsWith('--'))
if (!/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') || !homeName || stopArgs.length === 0) {
  console.error('usage: npm run trip -w server -- YYYY-MM-DD Home City:nights [City:nights ...] [--one-way] [--lang=en]')
  process.exit(1)
}
const lang = parseLang(flags.find((f) => f.startsWith('--lang='))?.slice(7))

const ai = createAiProvider()
const svc = new TripService({
  planner: createJourneyPlanner(),
  fares: createFareSearch(),
  stays: createStayProvider(),
  places: createPlacesProvider(),
  ai,
})

async function cityNamed(name: string) {
  const [best] = await svc.findCities(name, 1)
  if (!best) throw new Error(`no city named ${name}`)
  return best
}

const home = await cityNamed(homeName)
const stops = await Promise.all(
  stopArgs.map(async (s) => {
    const [name, nights] = s.split(':')
    return { city: await cityNamed(name), nights: Number(nights ?? 1) }
  }),
)
const req: TripRequest = { home, stops, start, returnHome: !flags.includes('--one-way'), guests: 1 }

let started = Date.now()
const trip = await svc.plan(req, lang)
const cold = Date.now() - started
started = Date.now()
await svc.plan(req, lang)
const warm = Date.now() - started

const hm = (iso: string) => iso.slice(11, 16)
console.log(`${[home, ...stops.map((s) => s.city)].map((c) => `${c.name} (${c.country})`).join(' → ')}${req.returnHome ? ` → ${home.name}` : ''}\n`)
for (const leg of trip.legs) {
  const best = leg.journeys[0]
  const route = best
    ? `${hm(best.departure)}-${hm(best.arrival)} UTC, ${Math.floor(best.minutes / 60)} h ${best.minutes % 60} min, ${best.transfers} transfers: ` +
      best.legs.map((l) => l.line ?? l.mode).join(' + ')
    : (leg.problem ?? 'no route')
  const cheapest = (mode: string) => leg.fares.find((f) => f.mode === mode)
  const prices = (['train', 'bus', 'flight'] as const)
    .map((m) => cheapest(m))
    .filter((f) => f !== undefined)
    .map((f) => `${f.mode} ${f.price.amount} ${f.price.currency} (${f.source})`)
  console.log(`${leg.date} ${leg.from.name} → ${leg.to.name}: ${leg.journeys.length} journeys; ${route}`)
  console.log(`  prices: ${prices.join(', ') || 'none'}`)
}
console.log('')
for (const s of trip.stops) {
  console.log(`${s.city.name}, ${s.arrive} → ${s.leave}: ${s.stays.length} places to sleep (nearest: ${s.stays.slice(0, 2).map((x) => `${x.name}, ${x.kind}, ${x.distanceKm} km`).join('; ')}), ${s.places.length} places to see`)
}
console.log(`\nday plan by ${trip.by} (AI: ${ai ? `${ai.name}:${ai.model}` : 'none'}, status ${trip.ai.status}${trip.ai.problems.length ? `: ${trip.ai.problems.join('; ')}` : ''})`)
const names = new Map(trip.stops.flatMap((s) => s.places.map((p) => [p.id, p.name] as const)))
for (const d of trip.plan.days) {
  console.log(`  ${d.date} ${trip.stops.find((s) => s.city.id === d.city)?.city.name}: ${d.places.map((id) => names.get(id) ?? id).join(', ')}${d.tip ? ` - ${d.tip}` : ''}`)
}
if (trip.plan.line) console.log(`  Wander: ${trip.plan.line}`)
console.log(`\n${cold} ms cold, ${warm} ms from memory`)
