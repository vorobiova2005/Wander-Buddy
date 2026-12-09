import { TtlCache } from '../cache.js'
import type { Coordinates } from '../transit/types.js'
import type { FameProvider, FamousPlace, Place, PlacesNearby, PlacesProvider } from './types.js'

/** Metres between two points (haversine). */
export function metresBetween(a: Coordinates, b: Coordinates): number {
  const r = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

/**
 * Places of another source with the famous ones first: a place it already has gets its `fame`; a famous place it
 * missed is added. The fame never holds the places up: once they are there, it is waited for `waitMs` at most (the
 * fame source answers one town at a time - 12 towns took 22.6 s on 09.12.2026, a search asks for up to 40). Late
 * or failed: the places come as they are, marked `partial` (kept only briefly); a late answer is still kept here, so
 * the next ask for that town has it at once.
 */
export class FamousFirst implements PlacesProvider {
  readonly name: string
  private readonly known: TtlCache<FamousPlace[]>
  private readonly asking = new Map<string, Promise<FamousPlace[] | null>>()

  constructor(
    private readonly inner: PlacesProvider,
    private readonly fame: FameProvider,
    private readonly options: { maxFamous?: number; waitMs?: number; now?: () => number } = {},
  ) {
    this.name = `${inner.name}+${fame.name}`
    // listed monuments and their articles change slowly: a month, like the places
    this.known = new TtlCache(30 * 24 * 3600_000, 5000, options.now)
  }

  async near(point: Coordinates, radiusMeters: number): Promise<PlacesNearby> {
    const key = `${point.lat.toFixed(3)},${point.lon.toFixed(3)}|${radiusMeters}`
    const fame = this.known.get(key) ?? this.ask(key, point, radiusMeters)
    const found = await this.inner.near(point, radiusMeters)
    const famous = Array.isArray(fame) ? fame : await Promise.race([fame, sleep(this.options.waitMs ?? 3000).then(() => null)])
    if (!famous) return { ...found, partial: true } // kept only briefly: the next search finds the fame known
    return { ...found, places: withFame(found.places, famous.slice(0, this.options.maxFamous ?? 10), point) }
  }

  /** One ask per town at a time; its answer is kept even when the search that asked has gone on without it. */
  private ask(key: string, point: Coordinates, radiusMeters: number): Promise<FamousPlace[] | null> {
    const running = this.asking.get(key)
    if (running) return running
    const work = this.fame
      .famous(point, radiusMeters)
      .then((famous) => {
        this.known.set(key, famous)
        return famous
      })
      .catch((err: Error) => {
        console.warn(`Famous places: ${err.message}`)
        return null
      })
      .finally(() => this.asking.delete(key))
    this.asking.set(key, work)
    return work
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Joins the two lists (by Wikidata id, else by name) and sorts: more famous first, then the source's own order. */
export function withFame(places: Place[], famous: FamousPlace[], centre: Coordinates): Place[] {
  const byId = new Map(famous.map((f) => [f.wikidata, f]))
  const byName = new Map(famous.map((f) => [f.name.toLowerCase(), f]))
  const used = new Set<string>()
  const marked = places.map((p) => {
    const f = (p.wikidata ? byId.get(p.wikidata) : undefined) ?? byName.get(p.name.toLowerCase())
    if (!f) return p
    used.add(f.wikidata)
    // a listed café (Café Slavia) stays a café among the cafés: not added again, not moved among the sights
    return p.category === 'food' ? p : { ...p, fame: f.links }
  })
  const added: Place[] = famous
    .filter((f) => !used.has(f.wikidata))
    .map((f) => ({
      id: `wd:${f.wikidata}`,
      name: f.name,
      category: f.category,
      rating: 3,
      distance: Math.round(metresBetween(centre, f)),
      lat: f.lat,
      lon: f.lon,
      wikidata: f.wikidata,
      fame: f.links,
    }))
  // stable sort: places without fame keep the source's order (best rating, then nearest)
  return [...added, ...marked]
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (b.p.fame ?? 0) - (a.p.fame ?? 0) || a.i - b.i)
    .map(({ p }) => p)
}
