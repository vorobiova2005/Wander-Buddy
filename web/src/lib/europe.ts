import { readInterests, type Interest } from './interests'
import { daysFor } from './days'
import type { City, SuggestRequest, Suggestion, TripAnswer, TripRequest } from '../api/types'
import { NO_CHOICES, type BudgetChoices } from './budget'
import { addDays } from './time'

/**
 * The "Travel Europe" form as it is kept in this browser (localStorage), and its rules - the server's limits
 * (server/src/trip.ts TRIP_LIMITS), so a trip the server would refuse is not sent.
 */
export const LIMITS = { stops: 4, nights: 7, totalNights: 14, guests: 6, aheadDays: 180, days: { min: 2, max: 15 }, countries: 4, hours: { min: 2, max: 10, default: 6 } }
export const STORE = 'wb.europe.v1'

export type DraftStop = { id: string; city: City | null; nights: number }
export type Draft = {
  home: City | null
  stops: DraftStop[]
  start: string
  returnHome: boolean
  guests: number
  /** Hours a day to walk around: more hours - more places a day. */
  hours: number
  /** Kinds of places liked (D14e); none - every kind. */
  interests: Interest[]
  /** For "suggest a route": how many days (2 by default) ... */
  days: number
  /** ... in which countries (ISO; may be empty) ... */
  countries: string[]
  /** ... or in how many (1 by default) - the owner's default: 2 days, 1 country. */
  countryCount: number
}
export type Saved = { draft: Draft; choices: BudgetChoices }

let counter = 0
/** A stop's own key: it stays the stop's when another one is removed. */
export const newStopId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`

export const emptyDraft = (today: string): Draft => ({
  home: null,
  // 2 days by default (the owner's default): 1 night
  stops: [{ id: newStopId(), city: null, nights: 1 }],
  start: addDays(today, 7),
  returnHome: true,
  guests: 1,
  hours: LIMITS.hours.default,
  interests: [],
  days: 2,
  countries: [],
  countryCount: 1,
})

const DATE = /^\d{4}-\d{2}-\d{2}$/
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max

function readCity(v: unknown): City | null {
  if (!isObject(v)) return null
  const { id, name, country, lat, lon, region } = v
  if (typeof id !== 'string' || typeof name !== 'string' || typeof country !== 'string') return null
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return { id, name, country, lat, lon, ...(typeof region === 'string' ? { region } : {}) }
}

/** What the browser kept, checked field by field: anything broken or from another version - a fresh form. */
export function parseSaved(raw: string | null, today: string): Saved {
  const fresh = { draft: emptyDraft(today), choices: NO_CHOICES }
  let data: unknown
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    return fresh
  }
  if (!isObject(data) || !isObject(data.draft)) return fresh
  const d = data.draft
  if (!Array.isArray(d.stops) || d.stops.length < 1 || d.stops.length > LIMITS.stops) return fresh
  const stops: DraftStop[] = []
  for (const s of d.stops) {
    if (!isObject(s) || !isInt(s.nights, 1, LIMITS.nights)) return fresh
    stops.push({ id: typeof s.id === 'string' && s.id ? s.id : newStopId(), city: readCity(s.city), nights: s.nights })
  }
  const start = typeof d.start === 'string' && DATE.test(d.start) && d.start >= today ? d.start : addDays(today, 7)
  const draft: Draft = {
    home: readCity(d.home),
    stops,
    start,
    returnHome: d.returnHome !== false,
    guests: isInt(d.guests, 1, LIMITS.guests) ? d.guests : 1,
    hours: isInt(d.hours, LIMITS.hours.min, LIMITS.hours.max) ? d.hours : LIMITS.hours.default,
    interests: readInterests(d.interests),
    // a draft from before "suggest a route" has no days: its nights tell them
    days: isInt(d.days, LIMITS.days.min, LIMITS.days.max) ? d.days : daysOf(stops),
    countries: Array.isArray(d.countries) ? d.countries.filter((c): c is string => typeof c === 'string' && /^[A-Z]{2}$/.test(c)).slice(0, LIMITS.countries) : [],
    countryCount: isInt(d.countryCount, 1, LIMITS.countries) ? d.countryCount : 1,
  }
  const c = isObject(data.choices) ? data.choices : {}
  const numbers = (o: unknown) =>
    Object.fromEntries(Object.entries(isObject(o) ? o : {}).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0))
  const strings = (o: unknown) => Object.fromEntries(Object.entries(isObject(o) ? o : {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
  const days = Object.fromEntries(
    Object.entries(isObject(c.days) ? c.days : {}).filter(
      (e): e is [string, string[]] => DATE.test(e[0]) && Array.isArray(e[1]) && e[1].every((id) => typeof id === 'string'),
    ),
  )
  const choices: BudgetChoices = {
    fares: strings(c.fares),
    nightly: numbers(c.nightly),
    stays: strings(c.stays),
    ...(Object.keys(days).length > 0 ? { days } : {}),
    daily: typeof c.daily === 'number' && Number.isFinite(c.daily) && c.daily >= 0 ? c.daily : 0,
  }
  return { draft, choices }
}

/** The request for the server, or null while a city is missing. */
export function toRequest(d: Draft): TripRequest | null {
  if (!d.home || d.stops.some((s) => !s.city)) return null
  return { home: d.home, stops: d.stops.map((s) => ({ city: s.city as City, nights: s.nights })), start: d.start, returnHome: d.returnHome, guests: d.guests, hours: d.hours, ...(d.interests.length ? { interests: d.interests } : {}) }
}

/** What "suggest a route" sends: the wishes and the stops as they are (a city put in is kept, an empty one is filled). */
export function toSuggest(d: Draft): SuggestRequest | null {
  if (!d.home) return null
  return { home: d.home, days: d.days, countries: d.countries, countryCount: d.countryCount, stops: d.stops.map((s) => ({ city: s.city, nights: s.nights })) }
}

/** The stops of a suggestion in the form, each with a new key; the days follow its nights. */
export function withSuggestion(d: Draft, s: Suggestion): Draft {
  if (s.stops.length === 0) return d
  return { ...d, days: s.days, stops: s.stops.map((x) => ({ id: newStopId(), city: x.city, nights: x.nights })) }
}

/** Nights changed by hand: the days of the trip follow them. */
export const daysOf = (stops: DraftStop[]) => Math.min(LIMITS.days.max, Math.max(LIMITS.days.min, stops.reduce((n, s) => n + s.nights, 0) + 1))

/** The most nights this stop may have: 7, and never past 14 for the whole trip. */
export function maxNights(d: Draft, index: number): number {
  const others = d.stops.reduce((n, s, i) => (i === index ? n : n + s.nights), 0)
  return Math.max(1, Math.min(LIMITS.nights, LIMITS.totalNights - others))
}

/** The choices of this trip only: fares and prices of trips planned before are dropped. */
export function choicesFor(trip: TripAnswer, c: BudgetChoices): BudgetChoices {
  const cities = new Set(trip.stops.map((s) => s.city.id))
  return {
    fares: Object.fromEntries(Object.entries(c.fares).filter(([i]) => Number(i) < trip.legs.length)),
    nightly: Object.fromEntries(Object.entries(c.nightly).filter(([id]) => cities.has(id))),
    stays: Object.fromEntries(Object.entries(c.stays).filter(([id]) => cities.has(id))),
    ...(c.days ? { days: daysFor(trip, c.days) } : {}),
    daily: c.daily,
  }
}
