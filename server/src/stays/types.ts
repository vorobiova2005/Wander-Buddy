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
  /**
   * Only from a source with live prices (StayPriceProvider); OpenStreetMap has none. For the whole party, one night
   * (the average over the stay): beds in a dorm times the guests, or one private room.
   */
  pricePerNight?: Money
  /** The source of a live price ("hostelworld", "liteapi"); none for OpenStreetMap. */
  source?: string
  /** "a bed in a dorm" or "a private room" - what the price is for (Hostelworld); none = a room (LiteAPI). */
  priceFor?: 'dorm' | 'private'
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

/** A city and the nights in it: what a source of live prices is asked. */
export type PricedStayQuery = {
  city: Coordinates & { name: string; country: string }
  /** YYYY-MM-DD, the first night. */
  checkIn: string
  /** YYYY-MM-DD, the morning of leaving (after the last night). */
  checkOut: string
  guests: number
  limit: number
}

/**
 * A source of live prices of places to sleep (Hostelworld, LiteAPI). Like a FareProvider: one file and a line in
 * the registry (index.ts); the trip shows every source's offers, cheapest first.
 */
export interface StayPriceProvider {
  readonly name: string
  /** Offers with `pricePerNight`, cheapest first; [] when the source does not know the city. Throws UpstreamError when broken. */
  priced(query: PricedStayQuery): Promise<Stay[]>
}
