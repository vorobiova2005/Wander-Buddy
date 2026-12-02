/**
 * The contract between Wander Buddy and any source of places to sleep.
 *
 * Same rule as transit/, enrichment/ and prices/: the rest of the server knows only these types. Today the
 * source is OpenStreetMap (through Photon) and gives places without prices; the traveller sees the price on a
 * booking site (links.ts) and types it in. A source with live prices fills `pricePerNight` - nothing else changes.
 */
import type { Coordinates } from '../transit/types.js'
import type { Money } from '../prices/types.js'

export type StayKind = 'hostel' | 'hotel' | 'guest_house'

export type Stay = Coordinates & {
  /** Stable across sources and requests: "osm:N3620539878". */
  id: string
  name: string
  kind: StayKind
  /** Straight-line distance from the point asked about (the city centre). */
  distanceKm: number
  /** Street and house number, when known. */
  address?: string
  /** Only from a source with live prices; OpenStreetMap has none. */
  pricePerNight?: Money
}

export type StayQuery = {
  center: Coordinates
  radiusKm: number
  limit: number
}

export interface StayProvider {
  readonly name: string
  /** Places to sleep around the point, nearest first; [] when there are none. Throws UpstreamError when broken. */
  near(query: StayQuery): Promise<Stay[]>
}
