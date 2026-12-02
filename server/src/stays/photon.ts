import { distanceKm, requestJson, type HttpOptions } from '../prices/http.js'
import type { Stay, StayKind, StayProvider, StayQuery } from './types.js'

/**
 * Photon (photon.komoot.io) - a search engine over OpenStreetMap by komoot; no key, fair use, OSM data under
 * ODbL ("© OpenStreetMap contributors" in the app). Reverse search filtered by tag gives the hostels, hotels and
 * guest houses around a point. Checked live 02.12.2026: Praha centre, 3 km - 30 places (23 hotels, 4 guest
 * houses, 3 hostels) in 0.2 s; Fulda - 30 in 0.8 s.
 */
const API = 'https://photon.komoot.io/reverse'
const KINDS: StayKind[] = ['hostel', 'hotel', 'guest_house']

type Feature = {
  geometry: { coordinates: [number, number] }
  properties: {
    osm_type: string
    osm_id: number
    osm_key: string
    osm_value: string
    name?: string
    street?: string
    housenumber?: string
  }
}

export class Photon implements StayProvider {
  readonly name = 'photon'

  constructor(private readonly http: HttpOptions) {}

  async near(query: StayQuery): Promise<Stay[]> {
    const params = new URLSearchParams({
      lat: String(query.center.lat),
      lon: String(query.center.lon),
      radius: String(query.radiusKm),
      limit: String(query.limit),
    })
    for (const kind of KINDS) params.append('osm_tag', `tourism:${kind}`)
    const answer = await requestJson<{ features?: Feature[] }>(this.name, this.http, `${API}?${params}`)
    const seen = new Set<string>()
    const stays: Stay[] = []
    for (const f of answer.features ?? []) {
      const p = f.properties
      const id = `osm:${p.osm_type}${p.osm_id}`
      // a place without a name cannot be found on a booking site; Photon sometimes repeats one
      if (!p.name || seen.has(id) || p.osm_key !== 'tourism' || !KINDS.includes(p.osm_value as StayKind)) continue
      seen.add(id)
      const [lon, lat] = f.geometry.coordinates
      stays.push({
        id,
        name: p.name,
        kind: p.osm_value as StayKind,
        lat,
        lon,
        distanceKm: Math.round(distanceKm(query.center, { lat, lon }) * 10) / 10,
        address: p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : undefined,
      })
    }
    return stays.sort((a, b) => a.distanceKm - b.distanceKm)
  }
}
