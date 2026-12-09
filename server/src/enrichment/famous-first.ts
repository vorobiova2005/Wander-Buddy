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
 * missed is added. The fame source failing never costs the places: they come as before, not reordered, and
 * marked `partial` so that they are not kept long.
 */
export class FamousFirst implements PlacesProvider {
  readonly name: string

  constructor(
    private readonly inner: PlacesProvider,
    private readonly fame: FameProvider,
    private readonly maxFamous = 10,
  ) {
    this.name = `${inner.name}+${fame.name}`
  }

  async near(point: Coordinates, radiusMeters: number): Promise<PlacesNearby> {
    const [found, famous] = await Promise.all([
      this.inner.near(point, radiusMeters),
      this.fame.famous(point, radiusMeters).catch((err: Error) => {
        console.warn(`Famous places: ${err.message}`)
        return null
      }),
    ])
    if (!famous) return { ...found, partial: true } // kept only briefly: the next search asks for the fame again
    return { ...found, places: withFame(found.places, famous.slice(0, this.maxFamous), point) }
  }
}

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
