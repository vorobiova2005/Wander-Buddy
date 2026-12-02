/**
 * The contract between Wander Buddy and any source of public-transport data.
 *
 * The rest of the server talks only to these interfaces. Switching to another API or library
 * (an unofficial DB client, a self-hosted MOTIS, ...) means writing one more implementation and
 * selecting it with TRANSIT_PROVIDER / LOCALITY_RESOLVER - see transit/index.ts.
 */

export type Coordinates = { lat: number; lon: number }

/** A stop or station as the provider names it. */
export type Station = Coordinates & {
  id: string
  name: string
  /** The municipality the station belongs to, when the provider knows it (for display only). */
  area?: string
  /** ISO 3166-1 alpha-2 country code, when the provider knows it. */
  country?: string
}

export type ReachableStop = Station & {
  /** Minutes from the requested departure time to the arrival, waiting for the first vehicle included. */
  minutes: number
  /** How many vehicles are used: 1 = direct, 2 = one transfer, ... */
  vehicles: number
  /** Arrival time, ISO 8601 (UTC). */
  arrival: string
  /** True for a railway station (regional or long-distance trains stop there). */
  rail: boolean
}

export type ReachableQuery = {
  origin: Coordinates
  /** Departure time (UTC). */
  departure: Date
  maxMinutes: number
  /** Every train and coach (ICE, Railjet, long-distance coaches), not only regional transport (D12: outside Germany). */
  allModes?: boolean
}

/** `city` - a city that is its own district (kreisfreie Stadt); `town` - a town; `village` - everything smaller. */
export type LocalityKind = 'city' | 'town' | 'village'

export type Locality = {
  name: string
  kind: LocalityKind
  /** The town's centre (its place node in OSM), when known: weather and places are looked up there. */
  center?: Coordinates
}

export interface TransitProvider {
  readonly name: string
  /** Stations matching a free-text query, best match first. */
  findStations(text: string, limit: number): Promise<Station[]>
  /** Every stop reachable from the origin within maxMinutes: by regional transport only (no ICE/IC), or by every mode. */
  reachableStops(query: ReachableQuery): Promise<ReachableStop[]>
}

export interface LocalityResolver {
  readonly name: string
  /** The municipality at a point, or null when it cannot be told. */
  localityAt(point: Coordinates): Promise<Locality | null>
}

/** A city or town found by name (trip planning): its centre and country. */
export type City = Coordinates & {
  /** The provider's id of the place (OSM node or way). */
  id: string
  name: string
  /** ISO 3166-1 alpha-2, upper case. */
  country: string
  /** The region it lies in, to tell namesakes apart in a list (Bayern, Jihomoravský kraj). */
  region?: string
}

/** One vehicle of a journey; walks between stops are left out. */
export type JourneyLeg = {
  /** The provider's mode name: HIGHSPEED_RAIL, REGIONAL_RAIL, COACH, BUS, SUBWAY, ... */
  mode: string
  /** ICE 696, FlixBus 060, C - as the line is shown to travellers. */
  line?: string
  /** Who runs it: DB Fernverkehr AG, FlixBus-eu. */
  operator?: string
  from: string
  to: string
  /** ISO 8601, UTC. */
  departure: string
  /** ISO 8601, UTC. */
  arrival: string
}

/** One way to get from A to B by public transport, every mode included (long-distance trains and coaches too). */
export type Journey = {
  /** ISO 8601, UTC: leaving the start point (walk to the first stop included). */
  departure: string
  /** ISO 8601, UTC. */
  arrival: string
  minutes: number
  transfers: number
  legs: JourneyLeg[]
}

/** An end of a journey: a point, and the city's name when known (to find its main station if the point fails). */
export type JourneyEnd = Coordinates & { name?: string }

export type JourneyQuery = {
  from: JourneyEnd
  to: JourneyEnd
  /** Leave no earlier than this (UTC). */
  departure: Date
  /** How many journeys to ask for. */
  count: number
}

/** Trip planning across Europe: cities by name and journeys between them. */
export interface JourneyPlanner {
  readonly name: string
  /** Cities and towns matching a name, best match first. */
  findCities(text: string, limit: number): Promise<City[]>
  /** Journeys from A to B, earliest first; [] when there is no connection that day. */
  journeys(query: JourneyQuery): Promise<Journey[]>
}

/** A data source failed or answered something unusable. Mapped to HTTP 502 by the API. */
export class UpstreamError extends Error {
  constructor(
    readonly source: string,
    message: string,
  ) {
    super(`${source}: ${message}`)
    this.name = 'UpstreamError'
  }
}
