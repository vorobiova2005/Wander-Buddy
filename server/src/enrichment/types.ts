/**
 * The contract for the data that makes a town worth the trip: weather on the day and places to see.
 * Same rule as transit/: the rest of the server knows only these interfaces; a source is swapped with
 * WEATHER_PROVIDER / PLACES_PROVIDER (enrichment/index.ts).
 */
import type { Coordinates } from '../transit/types.js'

/** The forecast for one day at one point. Units: °C, %, mm, km/h, hours. */
export type Weather = {
  date: string
  /** WMO weather code (0 clear ... 99 thunderstorm); the web app turns it into words and an icon. */
  code: number
  tempMax: number
  tempMin: number
  precipitationProbability: number | null
  precipitationMm: number
  windMaxKmh: number
  sunshineHours: number
}

export type PlaceCategory = 'museum' | 'historic' | 'architecture' | 'nature' | 'culture' | 'food' | 'other'

export type Place = Coordinates & {
  /** The source's own id, prefixed with the source name (otm:N123). */
  id: string
  name: string
  category: PlaceCategory
  /** Popularity 1-3 from the source; 0 when unknown. */
  rating: number
  /** Metres from the point it was looked up from (the town centre). */
  distance: number
  wikidata?: string
  /** How famous: Wikipedia articles in all languages (FameProvider); absent when unknown or not famous. */
  fame?: number
}

/** Best place first: more famous, then the source's higher rating, then nearer the centre. */
export const bestFirst = (a: Place, b: Place): number =>
  (b.fame ?? 0) - (a.fame ?? 0) || b.rating - a.rating || a.distance - b.distance

/** Kinds of places a traveller can say they like (D14e). */
export const INTERESTS = ['architecture', 'museum', 'historic', 'nature', 'culture'] as const satisfies readonly PlaceCategory[]
export type Interest = (typeof INTERESTS)[number]

/** Places to see (no cafés) for a traveller: the liked kinds first (none liked - all alike), each part best first. */
export function sightsByInterest(places: Place[], interests: readonly Interest[] = []): Place[] {
  const likes = (p: Place) => interests.length === 0 || (interests as readonly string[]).includes(p.category)
  const sights = places.filter((p) => p.category !== 'food').sort(bestFirst)
  return [...sights.filter(likes), ...sights.filter((p) => !likes(p))]
}

export interface WeatherProvider {
  readonly name: string
  /** How many days ahead (today = 0) a forecast exists. */
  readonly horizonDays: number
  /** Forecasts for many points on one date, in the same order; null where the source has none. */
  daily(points: Coordinates[], date: string): Promise<(Weather | null)[]>
}

export type PlacesNearby = {
  /** A short list of the best places, best first. */
  places: Place[]
  /** How many notable sights there are within the radius in total (the list above is only the top); null if unknown. */
  sightsTotal: number | null
  /** Some of the data is missing (the fame source failed): good enough to show, not to keep for long. */
  partial?: boolean
}

export interface PlacesProvider {
  readonly name: string
  /** Notable places within `radiusMeters`: the best few and how many there are in all. */
  near(point: Coordinates, radiusMeters: number): Promise<PlacesNearby>
}

/** Lunch on the way (D14h): "швидко й дешево" - fast food; "гарне кафе" - a café. */
export type LunchKind = 'fast' | 'cafe'

/** Places to eat of one kind around a point, any order; `distance` - metres from the point (FOOD_PROVIDER = places). */
export interface FoodProvider {
  readonly name: string
  food(point: Coordinates, radiusMeters: number, kind: LunchKind): Promise<Place[]>
}

/** A famous place (a listed monument) with how famous it is: Wikipedia articles in all languages. */
export type FamousPlace = Coordinates & {
  wikidata: string
  name: string
  links: number
  category: PlaceCategory
}

/** Tells the famous places around a point, most famous first; the places list is reordered by it (FAME_PROVIDER). */
export interface FameProvider {
  readonly name: string
  famous(point: Coordinates, radiusMeters: number): Promise<FamousPlace[]>
}
