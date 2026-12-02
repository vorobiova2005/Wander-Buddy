import type { City, TripAnswer, TripRequest } from '../api/types'
import { NO_CHOICES, type BudgetChoices } from './budget'
import { addDays } from './time'

/**
 * The "Travel Europe" form as it is kept in this browser (localStorage), and its rules - the server's limits
 * (server/src/trip.ts TRIP_LIMITS), so a trip the server would refuse is not sent.
 */
export const LIMITS = { stops: 4, nights: 7, totalNights: 14, guests: 6, aheadDays: 180 }
export const STORE = 'wb.europe.v1'

export type DraftStop = { id: string; city: City | null; nights: number }
export type Draft = { home: City | null; stops: DraftStop[]; start: string; returnHome: boolean; guests: number }
export type Saved = { draft: Draft; choices: BudgetChoices }

let counter = 0
/** A stop's own key: it stays the stop's when another one is removed. */
export const newStopId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`

export const emptyDraft = (today: string): Draft => ({
  home: null,
  stops: [{ id: newStopId(), city: null, nights: 2 }],
  start: addDays(today, 7),
  returnHome: true,
  guests: 1,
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
  }
  const c = isObject(data.choices) ? data.choices : {}
  const numbers = (o: unknown) =>
    Object.fromEntries(Object.entries(isObject(o) ? o : {}).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0))
  const strings = (o: unknown) => Object.fromEntries(Object.entries(isObject(o) ? o : {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
  const choices: BudgetChoices = {
    fares: strings(c.fares),
    nightly: numbers(c.nightly),
    daily: typeof c.daily === 'number' && Number.isFinite(c.daily) && c.daily >= 0 ? c.daily : 0,
  }
  return { draft, choices }
}

/** The request for the server, or null while a city is missing. */
export function toRequest(d: Draft): TripRequest | null {
  if (!d.home || d.stops.some((s) => !s.city)) return null
  return { home: d.home, stops: d.stops.map((s) => ({ city: s.city as City, nights: s.nights })), start: d.start, returnHome: d.returnHome, guests: d.guests }
}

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
    daily: c.daily,
  }
}
