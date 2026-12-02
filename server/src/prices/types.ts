/**
 * The contract between Wander Buddy and any source of ticket prices (planes, trains, coaches).
 *
 * Same rule as transit/ and enrichment/: the rest of the server knows only these types. A source is one file
 * implementing FareProvider; which sources are asked, and in what order, is a list per mode (prices/index.ts).
 */
import type { Coordinates } from '../transit/types.js'

export type TravelMode = 'flight' | 'train' | 'bus'

/** A city on a trip, as the app knows it. Each source finds its own id for it by name, country and position. */
export type TripCity = Coordinates & {
  name: string
  /** ISO 3166-1 alpha-2, upper case (DE, CZ, IT). */
  country: string
}

export type FareQuery = {
  from: TripCity
  to: TripCity
  /** The travel day, YYYY-MM-DD (local). */
  date: string
}

export type Money = { amount: number; currency: string }

/** One way to make the journey on that day, with the price of one adult ticket. */
export type Fare = {
  /** The source that priced it (kiwi, flixbus, ...). */
  source: string
  mode: TravelMode
  price: Money
  /** Local date-time at the departure station, ISO 8601 (with the offset when the source gives one). */
  departure: string
  /** Local date-time at the arrival station, ISO 8601 (with the offset when the source gives one). */
  arrival: string
  /** 0 = direct. */
  transfers: number
  /** Who runs it: airlines, rail or coach companies, as the source names them. */
  carriers: string[]
  /** Where the traveller sees and buys it. */
  url: string
}

export interface FareProvider {
  readonly name: string
  /** The modes this source can price. */
  readonly modes: readonly TravelMode[]
  /** Whether it is worth asking at all (no network): a national railway only covers its own country. */
  covers(query: FareQuery): boolean
  /** Every priced connection on that day; [] when the source knows no connection. Throws UpstreamError when broken. */
  fares(query: FareQuery): Promise<Fare[]>
}
