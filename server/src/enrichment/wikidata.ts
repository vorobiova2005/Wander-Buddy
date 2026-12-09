import { UpstreamError, type Coordinates } from '../transit/types.js'
import type { FameProvider, FamousPlace, PlaceCategory } from './types.js'

/**
 * How famous a place is: the number of Wikipedia language editions with an article on it (Wikidata sitelinks).
 * The rating of the places source does not tell Charles Bridge from an old house next to it (both are listed
 * buildings), and its radius search returns the nearest objects first - in Prague 500 sights fit in 900 m, so
 * Prague Castle never comes. Research and figures: docs/diploma/journal.md, 09.12.2026.
 *
 * Wikidata Query Service (https://query.wikidata.org): data CC0; a meaningful User-Agent required, at most
 * 60 s of query time a minute per client - one short query per town (two at a time, 8 s at most), and towns'
 * places are cached for a month.
 * Only objects with a heritage designation (P1435) count: without it, states and events with a point in the
 * town ("Czechoslovakia", "Charter 77") come first and the query takes 26 s instead of 3.
 */

export type WikidataOptions = {
  userAgent: string
  endpoint?: string
  timeoutMs?: number
  /** Fewer articles than this - not famous (a small town's palace has 5, Prague Castle 66). */
  minLinks?: number
  limit?: number
  /** Gap after each query in its lane. */
  minIntervalMs?: number
  /** Queries at the same time (the service allows 5 per client; 2 keeps well inside its 60 s of query time a minute). */
  lanes?: number
  fetch?: typeof fetch
}

/** Types (P31) of what is not a place to visit: the town itself, its districts, its stations. */
const NOT_SIGHTS = new Set([
  'Q515', // city
  'Q1549591', // big city
  'Q3957', // town
  'Q42744322', // urban municipality in Germany
  'Q55488', // railway station
  'Q55490', // through station
  'Q18543139', // central station
  'Q27996466', // station (Bahnhof)
  'Q1793804', // S-Bahn station
  'Q55491', // underground railway station
])

/** Direct types (P31) → the app's category; a type not here leaves the place "historic" (it is a listed monument). */
const CATEGORY_OF: Record<string, PlaceCategory> = {
  Q33506: 'museum',
  Q207694: 'museum', // art museum
  Q16970: 'architecture', // church building
  Q2977: 'architecture', // cathedral
  Q163687: 'architecture', // basilica
  Q34627: 'architecture', // synagogue
  Q108325: 'architecture', // chapel
  Q12280: 'architecture', // bridge
  Q3397526: 'architecture', // stone bridge
  Q158438: 'architecture', // arch bridge
  Q1068842: 'architecture', // footbridge
  Q56242215: 'architecture', // Catholic cathedral
  Q317557: 'architecture', // parish church
  Q1509716: 'architecture', // collegiate church
  Q1497364: 'architecture', // building complex
  Q12518: 'architecture', // tower
  Q16560: 'architecture', // palace
  Q1802963: 'architecture', // mansion
  Q23413: 'historic', // castle
  Q751876: 'historic', // château
  Q57821: 'historic', // fortification
  Q82117: 'historic', // city gate
  Q57831: 'historic', // fortress
  Q109607: 'historic', // ruins
  Q846659: 'historic', // Jewish cemetery
  Q676050: 'historic', // old town
  Q1128397: 'historic', // convent
  Q44613: 'historic', // monastery
  Q160742: 'historic', // abbey
  Q4989906: 'historic', // monument
  Q179700: 'historic', // statue
  Q39614: 'historic', // cemetery
  Q22698: 'nature', // park
  Q1107656: 'nature', // garden
  Q54050: 'nature', // hill
  Q24354: 'culture', // theatre building
  Q153562: 'culture', // opera house
  Q174782: 'architecture', // square
}
/** The first match wins, so the more telling types go first. */
const CATEGORY_ORDER: PlaceCategory[] = ['museum', 'nature', 'culture', 'architecture', 'historic']

export function categoryOfTypes(types: string[]): PlaceCategory {
  const found = new Set(types.map((t) => CATEGORY_OF[t]).filter(Boolean))
  return CATEGORY_ORDER.find((c) => found.has(c)) ?? 'historic'
}

type Binding = Record<string, { value: string } | undefined>

export class Wikidata implements FameProvider {
  readonly name = 'wikidata'
  private readonly fetchImpl: typeof fetch
  private running = 0
  private readonly waiting: (() => void)[] = []
  private pausedUntil = 0

  constructor(private readonly options: WikidataOptions) {
    this.fetchImpl = options.fetch ?? fetch
  }

  /** The most famous listed monuments within the radius, most famous first. */
  async famous(point: Coordinates, radiusMeters: number): Promise<FamousPlace[]> {
    // one row per object: a castle or a bridge has several points (SAMPLE takes one);
    // the inner query picks the most famous few first: with types and labels for every listed object in Prague
    // (thousands with 3+ articles) the query outlives the timeout; this way it takes ~2.5 s
    const query = `SELECT ?item ?itemLabel ?links (SAMPLE(?loc) AS ?at) (GROUP_CONCAT(?type; separator=" ") AS ?types) WHERE {
  { SELECT ?item ?links ?loc WHERE {
      SERVICE wikibase:around { ?item wdt:P625 ?loc . bd:serviceParam wikibase:center "Point(${point.lon.toFixed(5)} ${point.lat.toFixed(5)})"^^geo:wktLiteral . bd:serviceParam wikibase:radius "${(radiusMeters / 1000).toFixed(2)}" . }
      ?item wikibase:sitelinks ?links .
      FILTER(?links >= ${this.options.minLinks ?? 3})
      FILTER EXISTS { ?item wdt:P1435 [] }
    } ORDER BY DESC(?links) LIMIT ${this.options.limit ?? 40} }
  OPTIONAL { ?item wdt:P31 ?type }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul,de,cs,lv,nl,fr". }
} GROUP BY ?item ?itemLabel ?links ORDER BY DESC(?links)`

    const url = new URL(this.options.endpoint ?? 'https://query.wikidata.org/sparql')
    url.search = new URLSearchParams({ format: 'json', query }).toString()
    const body = await this.inLane(() => this.ask(url))
    const rows = body.results?.bindings
    if (!Array.isArray(rows)) throw new UpstreamError(this.name, 'query answered without results')

    const places: FamousPlace[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      const wikidata = row.item?.value.split('/').pop() ?? ''
      const name = row.itemLabel?.value.trim() ?? ''
      const at = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(row.at?.value ?? '')
      const links = Number(row.links?.value)
      // no label in any of the languages: the label service puts the id itself
      if (!/^Q\d+$/.test(wikidata) || !name || name === wikidata || !at || !Number.isFinite(links)) continue
      const types = (row.types?.value ?? '').split(' ').map((t) => t.split('/').pop() ?? '').filter(Boolean)
      if (types.some((t) => NOT_SIGHTS.has(t)) || seen.has(wikidata)) continue
      seen.add(wikidata)
      places.push({ wikidata, name, links, lat: Number(at[2]), lon: Number(at[1]), category: categoryOfTypes(types) })
    }
    return places
  }

  /** One query; after a 429 the source is paused (Retry-After, else a minute) and not asked meanwhile. */
  private async ask(url: URL): Promise<{ results?: { bindings?: Binding[] } }> {
    if (Date.now() < this.pausedUntil) throw new UpstreamError(this.name, 'paused after HTTP 429')
    let res: Response
    try {
      res = await this.fetchImpl(url, {
        headers: { 'User-Agent': this.options.userAgent, Accept: 'application/sparql-results+json' },
        // a town's fame is never worth a long wait: a slow query gives up, the places come without it (09.12.2026: two
        // queries of 15 s held up a whole search while the queries went one by one)
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 8_000),
      })
    } catch (err) {
      throw new UpstreamError(this.name, `query failed: ${(err as Error).message}`)
    }
    if (res.status === 429) {
      const seconds = Number(res.headers.get('retry-after'))
      this.pausedUntil = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000)
    }
    if (!res.ok) throw new UpstreamError(this.name, `query answered HTTP ${res.status}`)
    try {
      return await res.json()
    } catch {
      throw new UpstreamError(this.name, 'query answered something that is not JSON')
    }
  }

  /**
   * At most `lanes` queries at a time, each lane resting `minIntervalMs` after its query: the service counts query
   * time per client (60 s a minute), and a cold search asks for up to 40 towns at once.
   */
  private async inLane<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= (this.options.lanes ?? 2)) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.running++
    try {
      return await work()
    } finally {
      await sleep(this.options.minIntervalMs ?? 500)
      this.running--
      this.waiting.shift()?.()
    }
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
