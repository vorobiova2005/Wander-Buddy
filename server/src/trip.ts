import { z } from 'zod'
import type { AiStatsRecorder } from './ai-stats.js'
import { AiBadAnswerError, NOT_JSON, type AiProvider, type ChatMessage } from './ai/types.js'
import { BusyError, RateLimiter, TtlCache } from './cache.js'
import { INTERESTS, sightsByInterest, type Interest, type Place, type PlacesProvider } from './enrichment/types.js'
import type { FareAttempt, FareSearch } from './prices/index.js'
import type { Fare } from './prices/types.js'
import { distanceKm } from './prices/http.js'
import { bookingLinks, type BookingLink, type Stay, type StayPriceProvider, type StayProvider } from './stays/index.js'
import { suggestTrip, type SuggestRequest, type Suggestion } from './suggest/index.js'
import { addDays, zonedTimeToUtc, zoneOf } from './time.js'
import type { City, Journey, JourneyPlanner } from './transit/types.js'

/**
 * Caches are shared by every traveller, and a city comes from the client: the key holds its id and its position, so a
 * city sent with someone else's id never fills that city's entries with places from elsewhere.
 */
const cityKey = (c: City) => `${c.id}|${c.lat.toFixed(2)}|${c.lon.toFixed(2)}`
import { wrongLanguage, type AiStatus, type Lang } from './verdict.js'

/**
 * "Travel Europe" (D09): a trip of a few cities, chosen by the traveller with the nights in each. For every leg -
 * the journeys (Transitous) and ticket prices (prices/); for every city - places to sleep (OpenStreetMap) with
 * booking links, and places to see; then a plan day by day from the AI, checked by ids before anyone sees it
 * (the pattern of the verdict and of the week plan), or a plan by the rules. Design: docs/trip.md.
 */

export const TRIP_LIMITS = {
  stops: { min: 1, max: 4 },
  nights: { min: 1, max: 7 },
  totalNights: 14,
  /** How far ahead a trip may start: timetables and prices are rarely known further. */
  aheadDays: 180,
  guests: { min: 1, max: 6 },
  /** Hours a day the traveller wants to walk around (D14d); 6 - the four places a day of before. */
  hours: { min: 2, max: 10, default: 6 },
}
/** The most places a day may hold (10 hours of walking). */
export const MAX_PER_DAY = 7

/**
 * Places a day may hold for the hours a day the traveller wants to walk: about an hour and a half a place (the place
 * and the way to the next one) - 2 h → 1, 6 h → 4, 10 h → 7; half of it on a day spent partly on a train.
 */
export function placesPerDay(hours: number = TRIP_LIMITS.hours.default): { stay: number; travel: number } {
  const stay = Math.min(MAX_PER_DAY, Math.max(1, Math.round(hours / 1.5)))
  return { stay, travel: Math.max(1, Math.floor(stay / 2)) }
}
/** Candidate places per city given to the AI (and to our plan). */
const PLACES_PER_CITY = { sights: 12, cafes: 3 }
const PLACES_RADIUS_M = 3000
const STAYS = { radiusKm: 3, limit: 20 }
/** Live prices: the cheapest of each source, and of all together on the screen. */
const OFFERS = { perSource: 10, total: 8 }
/** Journeys are looked for from this local time on the travel day. */
const TRAVEL_FROM = '07:00'

/** A city as /api/cities gave it; the client sends it back as it is. */
const CitySchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(100),
  country: z.string().regex(/^[A-Z]{2}$/),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  region: z.string().max(100).optional(),
})

export const TripRequestSchema = z.object({
  /** Where the traveller starts (and comes back to, with returnHome). */
  home: CitySchema,
  stops: z.array(z.object({ city: CitySchema, nights: z.number().int() })).min(1).max(10),
  /** The day of the first journey, YYYY-MM-DD. */
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  returnHome: z.boolean(),
  guests: z.number().int(),
  /** Hours a day to walk around; none - TRIP_LIMITS.hours.default. */
  hours: z.number().int().optional(),
  /** Kinds of places liked (D14e): their places come first; none - every kind, the most famous first. */
  // one form for one choice (order, repeats, an empty list): the answer cache and the rate limit key on the request
  interests: z
    .array(z.enum(INTERESTS))
    .max(INTERESTS.length)
    .optional()
    .transform((v) => (v?.length ? INTERESTS.filter((i) => v.includes(i)) : undefined)),
})
// interests optional, as the client sends it (the schema's output always has the key, maybe undefined)
export type TripRequest = Omit<z.infer<typeof TripRequestSchema>, 'interests'> & { interests?: Interest[] }
export type TripStopInput = TripRequest['stops'][number]

export type TripLeg = {
  from: City
  to: City
  date: string
  /** The clocks at both ends (Riga → Berlin): a departure is shown on the start's, an arrival on the end's. */
  zones: { from: string; to: string }
  journeys: Journey[]
  fares: Fare[]
  /** What happened with every price source (for "prices from ..." and the research log). */
  fareAttempts: FareAttempt[]
  /** `no_route` - no journey that day; `route_unavailable` - the timetable source failed. */
  problem?: 'no_route' | 'route_unavailable'
}

export type TripStop = {
  city: City
  /** The day of arrival and of leaving, YYYY-MM-DD; nights = the days between. */
  arrive: string
  leave: string
  nights: number
  stays: Stay[]
  /** Live prices for these nights and guests (Hostelworld, LiteAPI), cheapest first; [] when no source knows the city. */
  offers: Stay[]
  links: BookingLink[]
  places: Place[]
}

const text = (max: number) => z.string().trim().min(1).max(max)
export const TripPlanSchema = z.object({
  days: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        /** The id of the city the traveller is in that day (on a travel day - the one they arrive in). */
        city: z.string().min(1).max(60),
        places: z.array(z.string().min(1).max(60)).max(MAX_PER_DAY),
        /** The day as a quest step: one short, practical line. */
        tip: text(220),
      }),
    )
    .min(1)
    .max(TRIP_LIMITS.totalNights + 1),
  /** What Wander, the companion, says about the whole trip. */
  line: text(220),
})
export type TripPlan = z.infer<typeof TripPlanSchema>

export type TripAnswer = {
  legs: TripLeg[]
  stops: TripStop[]
  plan: TripPlan
  by: 'ai' | 'rules'
  ai: { status: AiStatus; problems: string[] }
}

/** When the traveller is in each city: the stops with their days. */
export function schedule(req: TripRequest): { city: City; arrive: string; leave: string; nights: number }[] {
  let day = req.start
  return req.stops.map((s) => {
    const arrive = day
    day = addDays(day, s.nights)
    return { city: s.city, arrive, leave: day, nights: s.nights }
  })
}

/** The journeys of the trip: home → first city → ... → last city (→ home). */
export function legsOf(req: TripRequest): { from: City; to: City; date: string }[] {
  const stops = schedule(req)
  const legs = stops.map((s, i) => ({ from: i === 0 ? req.home : stops[i - 1].city, to: s.city, date: s.arrive }))
  const last = stops[stops.length - 1]
  if (req.returnHome) legs.push({ from: last.city, to: req.home, date: last.leave })
  return legs
}

/** Each day of the trip with the city it belongs to and whether it is (partly) a travel day. */
/** A day of the trip: its date, its city, whether a journey takes part of it, and the most places it may hold. */
export type TripDayFrame = { date: string; city: string; travel: boolean; max: number }

export function tripDays(req: TripRequest): TripDayFrame[] {
  const stops = schedule(req)
  const travelDays = new Set(legsOf(req).map((l) => l.date))
  const per = placesPerDay(req.hours)
  const frame = (date: string, city: string, travel: boolean): TripDayFrame => ({ date, city, travel, max: travel ? per.travel : per.stay })
  const days: TripDayFrame[] = []
  for (const s of stops) {
    for (let d = s.arrive; d < s.leave; d = addDays(d, 1)) days.push(frame(d, s.city.id, travelDays.has(d)))
  }
  // The day of leaving the last city: still a morning there, then the journey home (or onwards).
  const last = stops[stops.length - 1]
  days.push(frame(last.leave, last.city.id, true))
  return days
}

/** The rules a request must keep; a problem in words for the API (400), or null. */
export function requestProblem(req: TripRequest, today: string): string | null {
  const { stops, nights, totalNights, aheadDays, guests } = TRIP_LIMITS
  if (req.stops.length < stops.min || req.stops.length > stops.max) return `a trip has ${stops.min}-${stops.max} cities`
  if (req.stops.some((s) => !Number.isInteger(s.nights) || s.nights < nights.min || s.nights > nights.max)) {
    return `${nights.min}-${nights.max} nights in each city`
  }
  if (req.stops.reduce((n, s) => n + s.nights, 0) > totalNights) return `at most ${totalNights} nights in all`
  if (req.start < today || req.start > addDays(today, aheadDays)) return `the trip starts between today and ${aheadDays} days ahead`
  if (!Number.isInteger(req.guests) || req.guests < guests.min || req.guests > guests.max) return `${guests.min}-${guests.max} travellers`
  const { hours } = TRIP_LIMITS
  if (req.hours !== undefined && (!Number.isInteger(req.hours) || req.hours < hours.min || req.hours > hours.max)) {
    return `${hours.min}-${hours.max} hours a day`
  }
  const ids = [req.home.id, ...req.stops.map((s) => s.city.id)]
  for (let i = 1; i < ids.length; i++) if (ids[i] === ids[i - 1]) return 'two cities in a row are the same'
  // the journey home would go nowhere
  if (req.returnHome && ids[ids.length - 1] === req.home.id) return 'two cities in a row are the same'
  return null
}

/** The rules a day plan must keep - the AI's and ours alike. */
export function checkPlan(plan: TripPlan, frames: TripDayFrame[], placesOf: Map<string, Place[]>, lang: Lang = 'uk'): string[] {
  const problems: string[] = []
  if (plan.days.length !== frames.length) problems.push(`the plan must have exactly ${frames.length} days (${frames[0].date}..${frames[frames.length - 1].date}), it has ${plan.days.length}`)
  const used = new Set<string>()
  plan.days.forEach((day, i) => {
    const frame = frames[i]
    if (!frame) return
    if (day.date !== frame.date) problems.push(`day ${i + 1} must be ${frame.date}, not ${day.date}: days of the trip in order`)
    if (day.city !== frame.city) problems.push(`on ${frame.date} the traveller is in city "${frame.city}", not "${day.city}"`)
    const own = new Set((placesOf.get(frame.city) ?? []).map((p) => p.id))
    const cap = frame.max
    if (day.places.length > cap) problems.push(`${frame.date} is ${frame.travel ? 'a travel day' : 'a day'}: at most ${cap} places`)
    for (const id of day.places) {
      if (!own.has(id)) problems.push(`place "${id}" on ${frame.date} is not a place of city "${frame.city}"`)
      else if (used.has(id)) problems.push(`place "${id}" is in the plan twice`)
      used.add(id)
    }
  })
  const texts: [string, string][] = [['line', plan.line], ...plan.days.map((d, i): [string, string] => [`days.${i}.tip`, d.tip])]
  problems.push(...idsInTexts(texts, frames, placesOf))
  problems.push(...wrongLanguage(texts, lang))
  return problems
}

/** Ids belong in the id fields: a city id ("node/1601837931") or anything shaped like a place id ("otm:…") in a text. */
function idsInTexts(texts: [string, string][], frames: TripDayFrame[], placesOf: Map<string, Place[]>): string[] {
  const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const places = [...placesOf.values()].flat()
  const prefixes = [...new Set(places.filter((p) => p.id.includes(':')).map((p) => p.id.split(':')[0] + ':'))]
  const patterns = [
    ...[...new Set(frames.map((f) => f.city))].map((id) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(id)}(?![\\p{L}\\p{N}])`, 'u')),
    ...prefixes.map((p) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(p)}\\S`, 'u')),
  ]
  return texts
    .filter(([, text]) => patterns.some((re) => re.test(text)))
    .map(([field]) => `${field}: an id in the text - write the name of the place or city, ids go only into the id fields`)
}

/**
 * Our own plan: each city's places over its days in the given order (best first for this traveller - placesNear),
 * fewer on travel days; cafés are not places to see; tips are left to the app's texts.
 */
export function rulesPlan(frames: TripDayFrame[], placesOf: Map<string, Place[]>): TripPlan {
  const queue = new Map([...placesOf].map(([city, places]) => [city, places.filter((p) => p.category !== 'food')]))
  const days = frames.map((f) => ({ date: f.date, city: f.city, places: [] as string[], tip: '' }))
  // round by round, so the best places spread over the days instead of filling the first one
  const rounds = Math.max(0, ...frames.map((f) => f.max))
  for (let round = 0; round < rounds; round++) {
    frames.forEach((f, i) => {
      if (round >= f.max) return
      const next = queue.get(f.city)?.shift()
      if (next) days[i].places.push(next.id)
    })
  }
  return { days, line: '' }
}

type Deps = {
  planner: JourneyPlanner
  fares: FareSearch
  stays: StayProvider
  /** Sources of live prices of places to sleep; none - the traveller types the price (as before). */
  stayPrices?: StayPriceProvider[]
  places: PlacesProvider | null
  ai: AiProvider | null
  stats?: AiStatsRecorder
  /** New (uncached) trips a minute for the whole server: each asks several free sources. */
  tripsPerMinute?: number
  aiCallsPerMinute?: number
  aiBudgetMs?: number
  now?: () => number
}

export class TripService {
  private readonly answers: TtlCache<TripAnswer>
  private readonly inflight = new Map<string, Promise<TripAnswer>>()
  private readonly journeysCache: TtlCache<Journey[]>
  private readonly staysCache: TtlCache<Stay[]>
  private readonly offersCache: TtlCache<Stay[]>
  private readonly placesCache: TtlCache<Place[]>
  private readonly citiesCache: TtlCache<City[]>
  private readonly trips: RateLimiter
  private readonly aiCalls: RateLimiter

  constructor(private readonly deps: Deps) {
    const now = () => this.now()
    this.answers = new TtlCache(30 * 60_000, 200, now)
    this.journeysCache = new TtlCache(6 * 3600_000, 500, now)
    this.staysCache = new TtlCache(7 * 24 * 3600_000, 500, now)
    // prices move: a few hours, per city, dates and party
    this.offersCache = new TtlCache(3 * 3600_000, 500, now)
    this.placesCache = new TtlCache(24 * 3600_000, 500, now)
    this.citiesCache = new TtlCache(24 * 3600_000, 1000, now)
    this.trips = new RateLimiter(deps.tripsPerMinute ?? 10, 60_000, now)
    this.aiCalls = new RateLimiter(deps.aiCallsPerMinute ?? 10, 60_000, now)
  }

  private now() {
    return (this.deps.now ?? Date.now)()
  }

  async findCities(text: string, limit = 6): Promise<City[]> {
    const key = `${text.toLowerCase()}|${limit}`
    const hit = this.citiesCache.get(key)
    if (hit) return hit
    const cities = await this.deps.planner.findCities(text, limit)
    this.citiesCache.set(key, cities)
    return cities
  }

  /**
   * A suggested route (suggest/): the rules pick big cities from the Wikidata list; each is then turned into the
   * city the rest of the app knows (its local name and id from the planner: "Prague" → "Praha"), so a suggested
   * stop is just like one the traveller picked. Not found nearby: the Wikidata city as it is.
   */
  async suggest(req: SuggestRequest): Promise<Omit<Suggestion, 'stops'> & { stops: { city: City; nights: number; kept: boolean }[] }> {
    const s = suggestTrip(req)
    const stops = await Promise.all(
      s.stops.map(async (stop) => {
        if (!('population' in stop.city)) return { ...stop, city: stop.city }
        const big = stop.city
        let local: City | undefined
        try {
          local = (await this.findCities(big.name, 5)).find((c) => c.country === big.country && distanceKm(c, big) <= 25)
        } catch (err) {
          console.warn(`suggest: ${big.name}: ${(err as Error).message}`)
        }
        return { ...stop, city: local ?? { id: big.id, name: big.name, country: big.country, lat: big.lat, lon: big.lon } }
      }),
    )
    return { ...s, stops }
  }

  async plan(req: TripRequest, lang: Lang = 'uk'): Promise<TripAnswer> {
    const key = JSON.stringify([lang, req])
    const hit = this.answers.get(key)
    if (hit) return hit
    const running = this.inflight.get(key)
    if (running) return running
    if (!this.trips.tryTake()) throw new BusyError('Too many new trips right now')
    const work = this.compute(req, lang)
      .then(({ answer, degraded }) => {
        // Kept briefly when a source failed for a moment, or our plan stood in for a failed AI: the next ask may do better.
        const lasting = !degraded && (answer.by === 'ai' || answer.ai.status === 'disabled')
        this.answers.set(key, answer, lasting ? undefined : 2 * 60_000)
        return answer
      })
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, work)
    return work
  }

  private async compute(req: TripRequest, lang: Lang): Promise<{ answer: TripAnswer; degraded: boolean }> {
    let degraded = false
    const orNone = <T>(found: T[] | null): T[] => {
      if (found === null) degraded = true
      return found ?? []
    }
    const [legs, stops] = await Promise.all([
      Promise.all(legsOf(req).map((l) => this.leg(l))),
      Promise.all(
        schedule(req).map(async (s) => {
          const [foundStays, foundPlaces, found] = await Promise.all([
            this.staysNear(s.city),
            this.placesNear(s.city, req.interests),
            this.offersFor({ city: s.city, checkIn: s.arrive, checkOut: s.leave, guests: req.guests }),
          ])
          const stays = orNone(foundStays)
          const places = orNone(foundPlaces)
          if (found.failed) degraded = true
          const links = bookingLinks({ city: s.city.name, country: s.city.country, checkIn: s.arrive, checkOut: s.leave, guests: req.guests })
          return { ...s, stays, offers: found.offers, places, links }
        }),
      ),
    ])
    const frames = tripDays(req)
    const placesOf = new Map(stops.map((s) => [s.city.id, s.places]))
    const { plan, by, ai } = await this.dayPlan(frames, stops, placesOf, lang)
    if (legs.some((l) => l.problem === 'route_unavailable')) degraded = true
    return { answer: { legs, stops, plan, by, ai }, degraded }
  }

  private async leg(l: { from: City; to: City; date: string }): Promise<TripLeg> {
    const key = `${cityKey(l.from)}|${cityKey(l.to)}|${l.date}`
    const [journeys, fares] = await Promise.all([
      (async () => {
        const hit = this.journeysCache.get(key)
        if (hit) return hit
        try {
          const found = await this.deps.planner.journeys({ from: l.from, to: l.to, departure: zonedTimeToUtc(l.date, TRAVEL_FROM, zoneOf(l.from.country)), count: 4 })
          this.journeysCache.set(key, found)
          return found
        } catch (err) {
          console.warn(`trip: journeys ${l.from.name} → ${l.to.name}: ${(err as Error).message}`)
          return null
        }
      })(),
      this.deps.fares.search({ from: l.from, to: l.to, date: l.date }),
    ])
    return {
      ...l,
      zones: { from: zoneOf(l.from.country), to: zoneOf(l.to.country) },
      journeys: journeys ?? [],
      fares: fares.fares,
      fareAttempts: fares.attempts,
      ...(journeys === null ? { problem: 'route_unavailable' as const } : journeys.length === 0 ? { problem: 'no_route' as const } : {}),
    }
  }

  /**
   * Live prices from every source at once, cheapest first. A source that fails is left out (and the answer is kept
   * briefly - `failed`); its offers are not remembered, the others' are.
   */
  private async offersFor(q: { city: City; checkIn: string; checkOut: string; guests: number }): Promise<{ offers: Stay[]; failed: boolean }> {
    const sources = this.deps.stayPrices ?? []
    if (sources.length === 0 || q.checkOut <= q.checkIn) return { offers: [], failed: false }
    const key = `${cityKey(q.city)}|${q.checkIn}|${q.checkOut}|${q.guests}`
    let failed = false
    const found = await Promise.all(
      sources.map(async (source) => {
        const k = `${source.name}|${key}`
        const hit = this.offersCache.get(k)
        if (hit) return hit
        try {
          const offers = await source.priced({ ...q, limit: OFFERS.perSource })
          this.offersCache.set(k, offers)
          return offers
        } catch (err) {
          failed = true
          console.warn(`trip: ${source.name} prices in ${q.city.name}: ${(err as Error).message}`)
          return []
        }
      }),
    )
    const offers = found.flat().sort((a, b) => (a.pricePerNight?.amount ?? 0) - (b.pricePerNight?.amount ?? 0))
    return { offers: offers.slice(0, OFFERS.total), failed }
  }

  /** null - the source failed (not remembered). */
  private async staysNear(city: City): Promise<Stay[] | null> {
    const key = cityKey(city)
    const hit = this.staysCache.get(key)
    if (hit) return hit
    try {
      const stays = await this.deps.stays.near({ center: city, ...STAYS })
      this.staysCache.set(key, stays)
      return stays
    } catch (err) {
      console.warn(`trip: stays in ${city.name}: ${(err as Error).message}`)
      return null
    }
  }

  /**
   * The city's places for this traveller, best first: the liked kinds, the most famous first; sights and cafés taken
   * apart, so that the famous places never push the cafés out. null - the source failed (not remembered).
   */
  private async placesNear(city: City, interests: Interest[] = []): Promise<Place[] | null> {
    if (!this.deps.places) return []
    const key = cityKey(city)
    let all = this.placesCache.get(key)
    try {
      if (!all) {
        const found = await this.deps.places.near(city, PLACES_RADIUS_M)
        all = found.places
        if (!found.partial) this.placesCache.set(key, all) // partial: asked again next time
      }
      return [
        ...sightsByInterest(all, interests).slice(0, PLACES_PER_CITY.sights),
        ...all.filter((p) => p.category === 'food').slice(0, PLACES_PER_CITY.cafes),
      ]
    } catch (err) {
      console.warn(`trip: places in ${city.name}: ${(err as Error).message}`)
      return null
    }
  }

  private async dayPlan(
    frames: TripDayFrame[],
    stops: TripStop[],
    placesOf: Map<string, Place[]>,
    lang: Lang,
  ): Promise<Pick<TripAnswer, 'plan' | 'by' | 'ai'>> {
    const rules = (status: AiStatus, problems: string[] = []) => ({ plan: rulesPlan(frames, placesOf), by: 'rules' as const, ai: { status, problems } })
    const ai = this.deps.ai
    if (!ai) return rules('disabled')
    if (stops.every((s) => s.places.length === 0)) return rules('no_candidates')

    const started = this.now()
    const tries: string[][] = []
    const record = (status: AiStatus) =>
      this.deps.stats?.record({
        kind: 'trip',
        lang,
        at: new Date(started).toISOString(),
        provider: ai.name,
        model: ai.model,
        // only the countries of the chosen cities: names come from the client as free text, the home is never logged
        origin: stops.map((s) => s.city.country).join(' → '),
        date: frames[0].date,
        departure: '',
        maxMinutes: 0,
        candidates: stops.reduce((n, s) => n + s.places.length, 0),
        status,
        tries,
        flags: [],
        ms: this.now() - started,
      })
    const messages = tripMessages(frames, stops, lang)
    let problems: string[] = []
    const deadline = started + (this.deps.aiBudgetMs ?? 30_000)
    for (let attempt = 1; attempt <= 2; attempt++) {
      const left = deadline - this.now()
      if (attempt === 2 && left < 5_000) break
      if (!this.aiCalls.tryTake()) {
        if (tries.length) record('unavailable')
        return rules('unavailable', ['too many AI calls this minute'])
      }
      let raw: string
      try {
        raw = await ai.completeJson(attempt === 1 ? messages : [...messages, retry(problems)], AbortSignal.timeout(Math.max(1, left)))
      } catch (err) {
        if (err instanceof AiBadAnswerError) {
          problems = [NOT_JSON]
          tries.push(problems)
          continue // a broken JSON answer: asked once more
        }
        console.warn(`AI trip: ${(err as Error).message}`)
        record('unavailable')
        return rules('unavailable')
      }
      problems = parseAndCheckPlan(raw, frames, placesOf, lang)
      tries.push(problems)
      if (problems.length === 0) {
        record('ok')
        return { plan: TripPlanSchema.parse(JSON.parse(raw)), by: 'ai', ai: { status: 'ok', problems: [] } }
      }
    }
    console.warn(`AI trip: no valid plan: ${problems.join('; ')}`)
    record('invalid')
    return rules('invalid', problems)
  }
}

/** JSON, the schema, then the rules of the trip. */
export function parseAndCheckPlan(raw: string, frames: TripDayFrame[], placesOf: Map<string, Place[]>, lang: Lang = 'uk'): string[] {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return ['the answer is not JSON']
  }
  const parsed = TripPlanSchema.safeParse(data)
  if (!parsed.success) return parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
  return checkPlan(parsed.data, frames, placesOf, lang)
}

const retry = (problems: string[]): ChatMessage => ({
  role: 'user',
  content: `Your previous answer could not be used: ${problems.join('; ')}. Answer again with one JSON object that follows the schema and keeps every rule.`,
})

function tripMessages(frames: TripDayFrame[], stops: TripStop[], lang: Lang): ChatMessage[] {
  const cities = stops.map((s) => ({
    id: s.city.id,
    name: s.city.name,
    country: s.city.country,
    arrive: s.arrive,
    leave: s.leave,
    places: s.places.map((p) => ({ id: p.id, name: p.name, category: p.category, metresFromCentre: p.distance })),
  }))
  return [
    {
      role: 'system',
      content: [
        'You plan a short trip across Europe of an international student, day by day, as the steps of a quest.',
        // Each day carries its own limit: with the limits only as a rule below, half of the first answers put
        // 3 places on the arrival day (D10 sample, 02.12.2026).
        `The days are fixed: ${frames
          .map((f) => `${f.date} in city "${f.city}" - ${f.travel ? 'travel day, ' : ''}at most ${f.max} places`)
          .join('; ')}.`,
        'Rules: one entry per day, in this order, with exactly that date and city id; on each day only places of that day\'s city, by their ids;',
        'no place twice in the whole trip; no day over its own limit above (the traveller chose how long to walk);',
        // the list is already in the traveller's order (D14e): the most famous, the liked kinds first
        'each city\'s places are listed best first for this traveller (the most famous and the kinds they like): take them from the top, near ones together.',
        'For each day write one short practical tip, like a quest step; for the whole trip one cheerful line of Wander, the companion -',
        lang === 'uk'
          ? 'in Ukrainian, addressing the student informally as «ти» (never «Ви») and without words that show a gender (not «готовий/готова»); never the letters ё, ы, э, ъ; names of places as given.'
          : 'in English, friendly and short, no Cyrillic letters; names of places as given.',
        'Never write an id in a tip or the line.',
        'Answer with one JSON object: {"days":[{"date":"YYYY-MM-DD","city":"<city id>","places":["<place id>"],"tip":"..."}],"line":"..."}.',
      ].join(' '),
    },
    { role: 'user', content: JSON.stringify({ cities }) },
  ]
}
