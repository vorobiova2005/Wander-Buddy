/**
 * Live prices for one journey from the sources of prices/ - to see the chain work, and for the measurements.
 * One request per source (and one per city lookup); please do not loop it.
 *
 *   npm run prices -w server -- "Prague,CZ,50.0875,14.4214" "Wien,AT,48.2082,16.3738" 2026-12-05
 *   FARES_TRAIN=regiojet npm run prices -w server -- ...      another chain, without code
 */
import { createFareSearch, type TripCity } from '../src/prices/index.js'

function city(arg: string | undefined): TripCity {
  const [name, country, lat, lon] = (arg ?? '').split(',')
  if (!name || !country || Number.isNaN(Number(lat)) || Number.isNaN(Number(lon)) || lat === undefined || lon === undefined) {
    console.error('usage: npm run prices -w server -- "Name,CC,lat,lon" "Name,CC,lat,lon" YYYY-MM-DD')
    process.exit(1)
  }
  return { name, country: country.toUpperCase(), lat: Number(lat), lon: Number(lon) }
}

const [from, to, date] = [city(process.argv[2]), city(process.argv[3]), process.argv[4] ?? '']
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error('the date must be YYYY-MM-DD')
  process.exit(1)
}

const started = Date.now()
const result = await createFareSearch().search({ from, to, date })
const ms = Date.now() - started

for (const a of result.attempts) console.log(`${a.mode.padEnd(6)} ${a.source.padEnd(11)} ${a.outcome}${a.message ? ` (${a.message})` : ''}`)
console.log('')
for (const mode of ['flight', 'train', 'bus'] as const) {
  const fares = result.fares.filter((f) => f.mode === mode)
  if (fares.length === 0) continue
  const cheapest = fares[0]
  console.log(
    `${mode.padEnd(6)} ${fares.length} options, from ${cheapest.price.amount} ${cheapest.price.currency}` +
      ` (${cheapest.carriers.join(', ')}, ${cheapest.departure} → ${cheapest.arrival}, transfers ${cheapest.transfers})`,
  )
}
console.log(`\n${ms} ms`)
