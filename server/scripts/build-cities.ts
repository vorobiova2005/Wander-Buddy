/**
 * Builds server/src/suggest/cities.json - the big cities of Europe a suggested trip is made of - from Wikidata
 * (CC0), through the QLever SPARQL endpoint of the University of Freiburg (query.wikidata.org timed out at 60 s on
 * 02.12.2026; QLever answers the same data in about 2 s). Run it again to refresh; the file is committed, so the app
 * never waits for Wikidata.
 *
 *   npm run build-cities -w server
 *
 * Kept: settlements that are a city (Q515 and its subclasses) or a municipality of the Netherlands (Dutch cities are
 * typed so), with at least 100 000 people, not dissolved, in the EU, Switzerland, Norway, the United Kingdom and the
 * Western Balkans. One entry per name in a country (Amsterdam is both a city and a municipality): the larger figure.
 */
import { writeFileSync } from 'node:fs'

const ENDPOINT = 'https://qlever.cs.uni-freiburg.de/api/wikidata'
const OUT = new URL('../src/suggest/cities.json', import.meta.url)
const COUNTRIES = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT PL PT RO SK SI ES SE CH NO GB RS BA ME MK AL'

const QUERY = `
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?city ?cc (SAMPLE(?en) AS ?name) (MAX(?pop) AS ?population) (SAMPLE(?coord) AS ?point) WHERE {
  {
    VALUES ?cc { ${COUNTRIES.split(' ').map((c) => `"${c}"`).join(' ')} }
    ?country wdt:P297 ?cc .
  } UNION {
    VALUES (?country ?cc) { (wd:Q55 "NL") }
  }
  ?city wdt:P17 ?country ; wdt:P1082 ?pop ; wdt:P625 ?coord .
  { ?city wdt:P31/wdt:P279* wd:Q515 } UNION { ?city wdt:P31 wd:Q2039348 }
  FILTER(?pop >= 100000)
  FILTER NOT EXISTS { ?city wdt:P576 ?ended }
  ?city rdfs:label ?en . FILTER(LANG(?en) = "en")
} GROUP BY ?city ?cc`

type Binding = Record<'city' | 'cc' | 'name' | 'population' | 'point', { value: string }>

const res = await fetch(`${ENDPOINT}?${new URLSearchParams({ query: QUERY })}`, {
  headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'WanderBuddy-build (+https://wander-buddy.zebaro.dev)' },
  redirect: 'follow',
  signal: AbortSignal.timeout(120_000),
})
if (!res.ok) throw new Error(`QLever answered HTTP ${res.status}`)
const rows = ((await res.json()) as { results: { bindings: Binding[] } }).results.bindings

const NOT_A_CITY = /\b(metropolis|metropolitan|urban area|agglomeration|county borough|region|district|province)\b/i

const best = new Map<string, { id: string; name: string; country: string; lat: number; lon: number; population: number }>()
for (const r of rows) {
  const point = /POINT\(([-\d.]+) ([-\d.]+)\)/i.exec(r.point.value)
  // an administrative area typed as a city ("Metropolis of Lyon", "Katowice urban area"): not a place to visit
  if (!point || NOT_A_CITY.test(r.name.value)) continue
  const city = {
    id: `wd:${r.city.value.split('/').pop()}`,
    name: r.name.value,
    country: r.cc.value,
    lat: Math.round(Number(point[2]) * 1e4) / 1e4,
    lon: Math.round(Number(point[1]) * 1e4) / 1e4,
    population: Math.round(Number(r.population.value)),
  }
  const key = `${city.country}|${city.name}`
  if ((best.get(key)?.population ?? -1) < city.population) best.set(key, city)
}
const cities = [...best.values()].sort((a, b) => a.country.localeCompare(b.country) || b.population - a.population)
writeFileSync(
  OUT,
  JSON.stringify({ source: 'Wikidata (CC0) via QLever', built: new Date().toISOString().slice(0, 10), minPopulation: 100000, cities }, null, 0)
    .replace(/\},\{/g, '},\n{') + '\n',
)
console.log(`${cities.length} cities in ${new Set(cities.map((c) => c.country)).size} countries → src/suggest/cities.json`)
