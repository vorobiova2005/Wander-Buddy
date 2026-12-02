import { z } from 'zod'
// imported, not read from disk: tsc puts the file into dist/ with the code (the Docker image has only dist/)
import citiesFile from './cities.json' with { type: 'json' }
import { distanceKm } from '../prices/http.js'
import type { City } from '../transit/types.js'

/**
 * "Suggest a route" for Travel Europe (docs/trip.md): from the days, the countries (chosen, or how many) and the cities
 * the traveller already put in, the rest of the trip - by rules of our own, pure functions (tests in suggest.test.ts).
 * Nothing chosen: 2 days, 1 country - the nearest one abroad. Every suggestion can be edited, and suggesting again
 * keeps what the traveller entered.
 */

/** A big city of Europe (cities.json, built by scripts/build-cities.ts from Wikidata). */
export type BigCity = { id: string; name: string; country: string; lat: number; lon: number; population: number }

export const BIG_CITIES: BigCity[] = (citiesFile as { cities: BigCity[] }).cities

export const SUGGEST_LIMITS = { days: { min: 2, max: 15 }, countries: { min: 1, max: 4 }, stops: 4 }
/** How far from home a suggested city may be: a longer trip may go further. */
export const reachKm = (nights: number) => 250 + 200 * nights
/** A city this close to home or to another stop is the same place for a trip (Offenbach next to Frankfurt). */
const SAME_PLACE_KM = 40

const CitySchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(100),
  country: z.string().regex(/^[A-Z]{2}$/),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  region: z.string().max(100).optional(),
})

export const SuggestRequestSchema = z.object({
  home: CitySchema,
  days: z.number().int().min(SUGGEST_LIMITS.days.min).max(SUGGEST_LIMITS.days.max),
  /** Countries the traveller picked (ISO); may be empty. */
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(SUGGEST_LIMITS.countries.max),
  /** How many countries, when fewer are picked. */
  countryCount: z.number().int().min(SUGGEST_LIMITS.countries.min).max(SUGGEST_LIMITS.countries.max),
  /** The form's stops as they are: a city the traveller put in is kept, an empty one is for the suggestion. */
  stops: z.array(z.object({ city: CitySchema.nullable(), nights: z.number().int().min(1).max(7) })).max(SUGGEST_LIMITS.stops),
})
export type SuggestRequest = z.infer<typeof SuggestRequestSchema>

export type SuggestedStop = { city: City | BigCity; nights: number; kept: boolean }

export type Suggestion = {
  stops: SuggestedStop[]
  /** Days of the trip as suggested: more than asked when the kept cities need more nights, fewer when `shortened`. */
  days: number
  countries: string[]
  /** Countries asked for that have no big city within reach of home. */
  tooFar: string[]
  /** Countries asked for beyond the 4 a trip can have (the kept cities' countries come first). */
  dropped: string[]
  /** Not every night fitted: at most 7 in a city, and the countries had too few cities in reach. */
  shortened: boolean
}

/** The nearest country abroad: the one whose nearest big city is closest to home. */
function countriesByDistance(home: City, cities: BigCity[]): string[] {
  const nearest = new Map<string, number>()
  for (const c of cities) {
    const d = distanceKm(home, c)
    if (d < (nearest.get(c.country) ?? Infinity)) nearest.set(c.country, d)
  }
  return [...nearest].sort((a, b) => a[1] - b[1]).map(([cc]) => cc)
}

const MAX_NIGHTS = 7

export function suggestTrip(req: SuggestRequest, cities: BigCity[] = BIG_CITIES): Suggestion {
  const kept = req.stops.filter((s): s is { city: City; nights: number } => s.city !== null)
  // every row of the form is a stop, an empty one to be filled
  let nights = Math.max(req.days - 1, req.stops.length)
  const reach = reachKm(nights)

  // Countries: those of the kept cities first, then the picked ones - 4 at most, the rest named;
  // then the nearest ones abroad, up to how many were asked.
  const asked = [...new Set([...kept.map((s) => s.city.country), ...req.countries])]
  const countries = asked.slice(0, SUGGEST_LIMITS.countries.max)
  const dropped = asked.slice(SUGGEST_LIMITS.countries.max)
  const wanted = Math.min(SUGGEST_LIMITS.countries.max, Math.max(req.countryCount, countries.length))
  for (const cc of countriesByDistance(req.home, cities.filter((c) => distanceKm(req.home, c) <= reach))) {
    if (countries.length >= wanted) break
    if (cc !== req.home.country && !countries.includes(cc)) countries.push(cc)
  }
  // Nothing abroad within reach (a short trip from far away): a trip at home.
  const atHome = countries.length === 0
  if (atHome) countries.push(req.home.country)

  // How many stops: the form's rows, a city for each country, about one for every two nights, and enough that no
  // city needs more than 7; 4 at most and never more than nights.
  const slots = Math.min(
    SUGGEST_LIMITS.stops,
    Math.max(req.stops.length, countries.length, Math.ceil(nights / 2), Math.ceil(nights / MAX_NIGHTS)),
  )
  if (slots > nights) nights = slots

  const chosen: (City | BigCity)[] = kept.map((s) => s.city)
  const free = (c: BigCity) =>
    distanceKm(req.home, c) <= reach && [req.home, ...chosen].every((p) => distanceKm(p, c) > SAME_PLACE_KM)
  const best = (cc: string) => cities.filter((c) => c.country === cc && free(c)).sort((a, b) => b.population - a.population)[0]
  const added: BigCity[] = []
  const tooFar: string[] = []
  // First a city for every country that has none yet, then more in the countries with the fewest stops.
  for (const cc of countries) {
    if (chosen.some((c) => c.country === cc)) continue
    const city = chosen.length < slots ? best(cc) : undefined
    if (city) {
      chosen.push(city)
      added.push(city)
    } else if (chosen.length < slots && !atHome) tooFar.push(cc)
    else if (chosen.length >= slots) dropped.push(cc)
  }
  while (chosen.length < slots) {
    const byStops = [...countries].sort((a, b) => chosen.filter((c) => c.country === a).length - chosen.filter((c) => c.country === b).length)
    const city = byStops.map(best).find(Boolean)
    if (!city) break
    chosen.push(city)
    added.push(city)
  }

  // Nights: the kept cities keep theirs when there is room; the rest is shared out, the bigger cities first,
  // 7 at most in a city - what does not fit makes the trip shorter, and the answer says so.
  const nightsOf = new Map<City | BigCity, number>()
  const keptNights = kept.reduce((n, s) => n + s.nights, 0)
  const share = (stops: (City | BigCity)[], total: number): number => {
    const order = [...stops].sort((a, b) => ('population' in b ? b.population : 0) - ('population' in a ? a.population : 0))
    order.forEach((c) => nightsOf.set(c, 0))
    let left = total
    while (left > 0) {
      const room = order.filter((c) => (nightsOf.get(c) ?? 0) < MAX_NIGHTS)
      if (room.length === 0) break
      for (const c of room) {
        if (left === 0) break
        nightsOf.set(c, (nightsOf.get(c) ?? 0) + 1)
        left--
      }
    }
    return left
  }
  let unplaced = 0
  if (added.length > 0 && nights - keptNights >= added.length) {
    kept.forEach((s) => nightsOf.set(s.city, s.nights))
    unplaced = share(added, nights - keptNights)
  } else if (added.length === 0 && keptNights === nights) {
    kept.forEach((s) => nightsOf.set(s.city, s.nights))
  } else if (chosen.length > 0) {
    unplaced = share(chosen, Math.max(nights, chosen.length))
  }

  // The order: always on to the nearest city not yet visited, from home.
  const route: (City | BigCity)[] = []
  let at: City | BigCity = req.home
  const left = [...chosen]
  while (left.length) {
    left.sort((a, b) => distanceKm(at, a) - distanceKm(at, b))
    at = left.shift() as City | BigCity
    route.push(at)
  }
  const stops = route.map((city) => ({ city, nights: Math.max(1, nightsOf.get(city) ?? 1), kept: !added.includes(city as BigCity) }))
  // no city in reach at all (Spain for 3 days from Fulda): the days stay as asked, tooFar says why
  const days = stops.length ? stops.reduce((n, s) => n + s.nights, 0) + 1 : req.days
  return {
    stops,
    days,
    countries: [...new Set(stops.map((s) => s.city.country))],
    tooFar,
    dropped,
    shortened: stops.length > 0 && (unplaced > 0 || days < req.days),
  }
}

/** The countries a route can be suggested in. */
export const SUGGEST_COUNTRIES = [...new Set(BIG_CITIES.map((c) => c.country))].sort()
