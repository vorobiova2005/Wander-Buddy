import type { Interest } from '../lib/interests'
/**
 * The shapes the server answers with (server/src: destinations.ts, verdict.ts, ai/types.ts). Kept by hand: the
 * web app only reads them, and the server's tests pin the contract.
 */

export type Coordinates = { lat: number; lon: number }

export type Station = Coordinates & { id: string; name: string; country?: string }

export type Weather = {
  date: string
  /** WMO weather code (lib/weather.ts turns it into words and an icon). */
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
  id: string
  name: string
  category: PlaceCategory
  rating: number
  distance: number
  /** How famous: Wikipedia articles in all languages; absent when not famous or unknown (D14e). */
  fame?: number
}

export type Score = {
  total: number
  parts: { trip: number; weather: number; places: number }
  weatherUnknown: boolean
  placesUnknown: boolean
}

export type Destination = {
  id: string
  name: string
  kind: 'city' | 'town' | 'village'
  minutes: number
  transfers: number
  /** ISO instant. */
  arrival: string
  station: Station
  center: Coordinates
  weather: Weather | null
  places: Place[]
  sightsTotal: number | null
  score: Score
}

export type Enrichment = {
  weather: 'ok' | 'out_of_range' | 'unavailable'
  weatherSource: string
  placesSource: string
  placesFailures: number
  placesSkipped: number
  placesPaused: boolean
}

export type Destinations = {
  origin: Station & { locality: string | null }
  /** ISO instant of the departure. */
  departure: string
  date: string
  maxMinutes: number
  /** Regional transport only (Germany) or every train and coach (Austria) - D12. */
  transport?: 'regional' | 'all'
  /** The clock of the start (Europe/Riga for Latvia); missing in answers cached before it - Berlin. */
  zone?: string
  cities: Destination[]
  enrichment: Enrichment
}

export type AiMood = 'happy' | 'excited' | 'thoughtful' | 'worried'

export type QuestStep = {
  time: string
  title: string
  placeId?: string
  description: string
  xp: number
  /** The lunch on the way the traveller chose (D14h): a place to eat that is not among the town's places - kept with the
   * step, so that a started quest still shows it on the map. */
  food?: { lat: number; lon: number }
}

export type Quest = { cityId: string; title: string; steps: QuestStep[] }

export type Verdict = {
  top: { id: string; reason: string }[]
  comparison: string
  warnings: { id?: string; text: string }[]
  quest: Quest
  character: { mood: AiMood; line: string }
}

export type AiStatus = 'ok' | 'disabled' | 'unavailable' | 'invalid' | 'no_candidates'

export type VerdictAnswer = {
  verdict: Verdict | null
  /** City ids by the formula, best first - the answer when there is no verdict. */
  fallback: string[]
  ai: { status: AiStatus; provider: string | null; model: string | null; problems: string[] }
}

/** A signed-in user as the server describes them. */
export type AccountUser = {
  id: string
  email: string
  emailVerified: boolean
  name: string | null
  hasPassword: boolean
  google: boolean
}

/** The next seven days of "the first 30 days" (server/src/settling-week.ts). `by: 'rules'` - not the AI's. */
export type WeekAnswer = {
  week: { days: { date: string; steps: string[]; tip: string }[]; line: string }
  by: 'ai' | 'rules'
  ai: { status: string; problems: string[] }
}

/** One step of "the first 30 days" in order (server/src/settling.ts `PlannedStep`). */
export type PlannedStep = {
  id: string
  needs: string[]
  /** YYYY-MM-DD - its own deadline, or earlier when a step that needs it is due sooner (`pulled`). */
  due: string
  kind: 'law' | 'programme' | 'advice'
  pulled: boolean
  ownDue: string
  source?: string
}

// ---- "Travel Europe" (server/src/trip.ts, docs/trip.md) ---------------------------------------------

/** A city or town from /api/cities; sent back as it is in a trip. */
export type City = Coordinates & { id: string; name: string; country: string; region?: string }

export type JourneyLeg = { mode: string; line?: string; operator?: string; from: string; to: string; departure: string; arrival: string }

/** Times are ISO 8601, UTC. */
export type Journey = { departure: string; arrival: string; minutes: number; transfers: number; legs: JourneyLeg[] }

export type TravelMode = 'flight' | 'train' | 'bus'

export type Fare = {
  source: string
  mode: TravelMode
  price: { amount: number; currency: string }
  departure: string
  arrival: string
  transfers: number
  carriers: string[]
  url: string
}

export type Stay = Coordinates & {
  id: string
  name: string
  kind: 'hostel' | 'hotel' | 'guest_house'
  distanceKm: number
  address?: string
  /** A live price for the whole party, one night (an offer); none for a place from OpenStreetMap. */
  pricePerNight?: { amount: number; currency: string }
  /** "hostelworld", "liteapi" - where the price is from. */
  source?: string
  /** Beds in a dorm or a private room (Hostelworld); none - a room. */
  priceFor?: 'dorm' | 'private'
}

export type BookingLink = { site: 'booking' | 'airbnb'; url: string }

export type TripLeg = {
  from: City
  to: City
  date: string
  /** The clocks at both ends: a departure on the start's, an arrival on the end's (Riga → Berlin). */
  zones?: { from: string; to: string }
  journeys: Journey[]
  /** Cheapest first within each mode. */
  fares: Fare[]
  problem?: 'no_route' | 'route_unavailable'
}

export type TripStop = {
  city: City
  arrive: string
  leave: string
  nights: number
  stays: Stay[]
  /** Live prices for these nights and guests, cheapest first (missing in answers from before them). */
  offers?: Stay[]
  links: BookingLink[]
  places: Place[]
}

export type TripPlanDay = { date: string; city: string; places: string[]; tip: string }

export type TripAnswer = {
  legs: TripLeg[]
  stops: TripStop[]
  plan: { days: TripPlanDay[]; line: string }
  by: 'ai' | 'rules'
  ai: { status: string; problems: string[] }
}

/** "Suggest a route" (server/src/suggest): the wishes, and the stops as the form has them. */
export type SuggestRequest = {
  home: City
  days: number
  countries: string[]
  countryCount: number
  stops: { city: City | null; nights: number }[]
}

export type Suggestion = {
  stops: { city: City; nights: number; kept: boolean }[]
  days: number
  countries: string[]
  /** Countries asked for with no big city within reach for so many days. */
  tooFar: string[]
  /** Countries asked for beyond the 4 a trip can have. */
  dropped: string[]
  /** Not every night fitted (at most 7 in a city, too few cities in reach): fewer days than asked. */
  shortened: boolean
  /** Countries a route can be suggested in. */
  available: string[]
}

export type TripRequest = {
  home: City
  stops: { city: City; nights: number }[]
  /** YYYY-MM-DD - the day of the first journey. */
  start: string
  returnHome: boolean
  guests: number
  /** Hours a day to walk around (2-10): the server gives each day as many places (D14d). */
  hours?: number
  /** Kinds of places liked (D14e): the server puts their places first. */
  interests?: Interest[]
}
