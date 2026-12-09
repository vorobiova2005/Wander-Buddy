import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import type { AiProvider } from './ai/types.js'
import type { Place, PlacesProvider } from './enrichment/types.js'
import { FareSearch } from './prices/index.js'
import type { StayProvider } from './stays/types.js'
import type { City, Journey, JourneyPlanner } from './transit/types.js'
import { UpstreamError } from './transit/types.js'
import {
  checkPlan,
  legsOf,
  parseAndCheckPlan,
  placesPerDay,
  requestProblem,
  rulesPlan,
  schedule,
  tripDays,
  TripService,
  type TripPlan,
  TripRequestSchema,
  type TripRequest,
} from './trip.js'

const city = (id: string, name: string, country: string, lat: number, lon: number): City => ({ id, name, country, lat, lon })
const fulda = city('node/1', 'Fulda', 'DE', 50.55, 9.68)
const praha = city('node/2', 'Praha', 'CZ', 50.087, 14.421)
const wien = city('node/3', 'Wien', 'AT', 48.208, 16.373)

// Fulda → Praha (2 nights) → Wien (1 night) → Fulda, from 12.12.2026
const req: TripRequest = {
  home: fulda,
  stops: [
    { city: praha, nights: 2 },
    { city: wien, nights: 1 },
  ],
  start: '2026-12-12',
  returnHome: true,
  guests: 1,
}

const place = (id: string, rating: number, distance = 500): Place => ({ id, name: id, category: 'historic', rating, distance, lat: 0, lon: 0 })
const placesOf = new Map([
  [praha.id, [place('p1', 3), place('p2', 3), place('p3', 2), place('p4', 1), place('p5', 1), place('p6', 1), place('p7', 1)]],
  [wien.id, [place('w1', 3), place('w2', 2), place('w3', 1)]],
])

describe('trip frame', () => {
  it('gives each city its days and each journey its day', () => {
    expect(schedule(req).map((s) => [s.city.name, s.arrive, s.leave])).toEqual([
      ['Praha', '2026-12-12', '2026-12-14'],
      ['Wien', '2026-12-14', '2026-12-15'],
    ])
    expect(legsOf(req).map((l) => `${l.from.name}→${l.to.name} ${l.date}`)).toEqual([
      'Fulda→Praha 2026-12-12',
      'Praha→Wien 2026-12-14',
      'Wien→Fulda 2026-12-15',
    ])
  })

  it('counts the days: arrival and leaving days are travel days, the last one in the last city', () => {
    expect(tripDays(req)).toEqual([
      { date: '2026-12-12', city: praha.id, travel: true, max: 2 },
      { date: '2026-12-13', city: praha.id, travel: false, max: 4 },
      { date: '2026-12-14', city: wien.id, travel: true, max: 2 },
      { date: '2026-12-15', city: wien.id, travel: true, max: 2 },
    ])
  })

  it('gives a day as many places as the hours to walk allow, half on a travel day (D14d)', () => {
    expect(placesPerDay()).toEqual({ stay: 4, travel: 2 }) // 6 h, as before
    expect(placesPerDay(2)).toEqual({ stay: 1, travel: 1 })
    expect(placesPerDay(8)).toEqual({ stay: 5, travel: 2 })
    expect(placesPerDay(10)).toEqual({ stay: 7, travel: 3 })
    expect(tripDays({ ...req, hours: 9 }).map((f) => f.max)).toEqual([3, 6, 3, 3])
    // our own plan keeps each day's limit: 2 hours - one place a day
    const few = rulesPlan(tripDays({ ...req, hours: 2 }), placesOf)
    expect(few.days.map((d) => d.places.length)).toEqual([1, 1, 1, 1])
  })

  it('refuses a trip the server cannot plan', () => {
    const today = '2026-12-02'
    expect(requestProblem(req, today)).toBeNull()
    expect(requestProblem({ ...req, stops: [] }, today)).toMatch(/1-4 cities/)
    expect(requestProblem({ ...req, stops: [{ city: praha, nights: 8 }] }, today)).toMatch(/1-7 nights/)
    expect(requestProblem({ ...req, stops: [praha, wien, praha].map((c) => ({ city: c, nights: 5 })) }, today)).toMatch(/at most 14/)
    expect(requestProblem({ ...req, start: '2026-12-01' }, today)).toMatch(/starts between/)
    expect(requestProblem({ ...req, start: '2027-06-01' }, today)).toMatch(/180 days/)
    expect(requestProblem({ ...req, stops: [{ city: fulda, nights: 1 }] }, today)).toMatch(/same/)
    // back home from home: a journey to nowhere
    expect(requestProblem({ ...req, stops: [{ city: praha, nights: 1 }, { city: fulda, nights: 1 }] }, today)).toMatch(/same/)
    expect(requestProblem({ ...req, returnHome: false, stops: [{ city: praha, nights: 1 }, { city: fulda, nights: 1 }] }, today)).toBeNull()
    expect(requestProblem({ ...req, hours: 1 }, today)).toMatch(/2-10 hours/)
    expect(requestProblem({ ...req, hours: 10 }, today)).toBeNull()
  })

  it('lets a trip come back to a city it has been in (Praha → Wien → Praha)', () => {
    const loop = { ...req, stops: [{ city: praha, nights: 1 }, { city: wien, nights: 1 }, { city: praha, nights: 1 }] }
    expect(requestProblem(loop, '2026-12-02')).toBeNull()
    expect(tripDays(loop).map((d) => d.city)).toEqual([praha.id, wien.id, praha.id, praha.id])
  })
})

const goodPlan: TripPlan = {
  days: [
    { date: '2026-12-12', city: praha.id, places: ['p1', 'p2'], tip: 'Заселися й пройдися Старим містом.' },
    { date: '2026-12-13', city: praha.id, places: ['p3', 'p4', 'p5'], tip: 'День для замку й мостів.' },
    { date: '2026-12-14', city: wien.id, places: ['w1'], tip: 'Потяг зранку, увечері центр.' },
    { date: '2026-12-15', city: wien.id, places: ['w2'], tip: 'Кава і дорога додому.' },
  ],
  line: 'Три країни за чотири дні - вперед!',
}

describe('checkPlan', () => {
  const frames = tripDays(req)

  it('accepts a plan that keeps every rule', () => {
    expect(checkPlan(goodPlan, frames, placesOf)).toEqual([])
  })

  it('catches a place of another city, a place twice, a wrong city and too much on a travel day', () => {
    const bad: TripPlan = {
      ...goodPlan,
      days: [
        { ...goodPlan.days[0], places: ['p1', 'p2', 'p3'] },
        { ...goodPlan.days[1], places: ['p1', 'w3'] },
        { ...goodPlan.days[2], city: praha.id },
        goodPlan.days[3],
      ],
    }
    const problems = checkPlan(bad, frames, placesOf)
    expect(problems).toContain('2026-12-12 is a travel day: at most 2 places')
    expect(problems).toContain('place "p1" is in the plan twice')
    expect(problems).toContain(`place "w3" on 2026-12-13 is not a place of city "${praha.id}"`)
    expect(problems).toContain(`on 2026-12-14 the traveller is in city "${wien.id}", not "${praha.id}"`)
  })

  it('catches missing or shuffled days and texts in the wrong language', () => {
    const shuffled = { ...goodPlan, days: [goodPlan.days[1], goodPlan.days[0], goodPlan.days[2]] }
    const problems = checkPlan(shuffled, frames, placesOf)
    expect(problems.some((p) => p.includes('exactly 4 days'))).toBe(true)
    expect(problems.some((p) => p.includes('days of the trip in order'))).toBe(true)
    expect(checkPlan({ ...goodPlan, line: 'Это будет отличная поездка!' }, frames, placesOf).some((p) => p.includes('not Ukrainian'))).toBe(true)
    expect(checkPlan(goodPlan, frames, placesOf, 'en').some((p) => p.includes('not English'))).toBe(true)
  })

  it('catches an id written in a text', () => {
    const otm = new Map([...placesOf].map(([c, ps]) => [c, ps.map((p) => ({ ...p, id: `otm:${p.id}` }))]))
    const plan = { ...goodPlan, days: goodPlan.days.map((d) => ({ ...d, places: d.places.map((id) => `otm:${id}`) })) }
    expect(checkPlan(plan, frames, otm)).toEqual([])
    const leaky = { ...plan, line: `Почни з otm:p1 у ${praha.id}!` }
    expect(checkPlan(leaky, frames, otm)).toEqual(['line: an id in the text - write the name of the place or city, ids go only into the id fields'])
  })

  it('reads JSON and the schema first', () => {
    expect(parseAndCheckPlan('not json', frames, placesOf)).toEqual(['the answer is not JSON'])
    expect(parseAndCheckPlan('{"days":[]}', frames, placesOf)[0]).toMatch(/^days: /)
  })
})

describe('rulesPlan', () => {
  it('keeps every rule of checkPlan, best places first, fewer on travel days', () => {
    const frames = tripDays(req)
    const plan = rulesPlan(frames, placesOf)
    // our plan has no texts: the app shows its own; only the rules about places and days apply
    expect(checkPlan({ ...plan, line: 'x', days: plan.days.map((d) => ({ ...d, tip: 'x' })) }, frames, placesOf)).toEqual([])
    expect(plan.days.map((d) => d.places)).toEqual([['p1', 'p3'], ['p2', 'p4', 'p5', 'p6'], ['w1', 'w3'], ['w2']])
  })
})

// --- the service, with fake sources ---

const journey: Journey = {
  departure: '2026-12-12T06:10:00Z',
  arrival: '2026-12-12T12:19:00Z',
  minutes: 369,
  transfers: 1,
  legs: [{ mode: 'HIGHSPEED_RAIL', line: 'ICE 696', operator: 'DB', from: 'Fulda', to: 'Dresden', departure: '2026-12-12T06:12:00Z', arrival: '2026-12-12T09:00:00Z' }],
}

function service(answers: string[] | null, overrides: Partial<{ planner: JourneyPlanner }> = {}) {
  const planner: JourneyPlanner = overrides.planner ?? {
    name: 'fake',
    findCities: vi.fn(async () => [praha]),
    journeys: vi.fn(async () => [journey]),
  }
  const stays: StayProvider = { name: 'fake', near: vi.fn(async () => [{ id: 'osm:N1', name: 'Hostel', kind: 'hostel' as const, distanceKm: 0.4, lat: 0, lon: 0 }]) }
  const places: PlacesProvider = {
    name: 'fake',
    near: vi.fn(async (point) => ({ places: placesOf.get(point === praha ? praha.id : wien.id) ?? [], sightsTotal: null })),
  }
  const ai: AiProvider | null = answers && {
    name: 'fake',
    model: 'fake-1',
    completeJson: vi.fn(async () => answers.shift() ?? '{}'),
  }
  const stats = { record: vi.fn() }
  const fares = new FareSearch({ flight: [], train: [], bus: [] })
  return { svc: new TripService({ planner, fares, stays, places, ai, stats }), ai, stats, planner }
}

describe('TripService', () => {
  it('builds the trip and takes the AI plan that passes the check', async () => {
    const { svc, stats } = service([JSON.stringify(goodPlan)])
    const trip = await svc.plan(req)
    expect(trip.by).toBe('ai')
    expect(trip.legs).toHaveLength(3)
    expect(trip.legs[0].journeys[0].legs[0].line).toBe('ICE 696')
    expect(trip.stops[0].links.map((l) => l.site)).toEqual(['booking', 'airbnb'])
    expect(trip.stops[0].stays[0].name).toBe('Hostel')
    expect(stats.record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'trip', status: 'ok', tries: [[]] }))
  })

  it('asks again with the problems, then falls back to our plan', async () => {
    const wrong = JSON.stringify({ ...goodPlan, days: goodPlan.days.map((d) => ({ ...d, places: ['nope'] })) })
    const { svc, ai, stats } = service([wrong, wrong])
    const trip = await svc.plan(req)
    expect(ai?.completeJson).toHaveBeenCalledTimes(2)
    const second = vi.mocked(ai!.completeJson).mock.calls[1][0]
    expect(second[second.length - 1].content).toMatch(/place "nope"/)
    expect(trip).toMatchObject({ by: 'rules', ai: { status: 'invalid' } })
    expect(stats.record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'trip', status: 'invalid' }))
  })

  it('works without AI, and says which leg has no route', async () => {
    const planner: JourneyPlanner = {
      name: 'fake',
      findCities: vi.fn(async () => []),
      journeys: vi.fn(async (q) => {
        if (q.to.lat === wien.lat) throw new UpstreamError('fake', 'HTTP 503')
        return []
      }),
    }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { svc } = service(null, { planner })
    const trip = await svc.plan(req)
    expect(trip).toMatchObject({ by: 'rules', ai: { status: 'disabled' } })
    expect(trip.legs.map((l) => l.problem)).toEqual(['no_route', 'route_unavailable', 'no_route'])
  })

  it('gives each city the live prices of every source, cheapest first; a failed source is left out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { svc: base } = service(null)
    const offer = (id: string, amount: number) => ({ id, name: id, kind: 'hostel' as const, distanceKm: 1, lat: 0, lon: 0, pricePerNight: { amount, currency: 'EUR' } })
    const cheap = { name: 'cheap', priced: vi.fn(async () => [offer('a', 30), offer('b', 12)].sort((x, y) => x.pricePerNight.amount - y.pricePerNight.amount)) }
    const broken = { name: 'broken', priced: vi.fn(async () => Promise.reject(new UpstreamError('broken', 'HTTP 503'))) }
    const svc = new TripService({ ...(base as unknown as { deps: ConstructorParameters<typeof TripService>[0] }).deps, stayPrices: [cheap, broken] })
    const trip = await svc.plan(req)
    expect(trip.stops[0].offers.map((o) => o.id)).toEqual(['b', 'a'])
    expect(cheap.priced).toHaveBeenCalledWith(expect.objectContaining({ checkIn: '2026-12-12', checkOut: '2026-12-14', guests: 1 }))
  })

  it('answers the same trip from memory, and computes two identical asks at once only once', async () => {
    const { svc, planner } = service(null)
    await Promise.all([svc.plan(req), svc.plan(req)])
    await svc.plan(req)
    expect(planner.journeys).toHaveBeenCalledTimes(3)
  })

  it('keeps a trip with a failed source only briefly', async () => {
    let now = 0
    let down = true
    const planner: JourneyPlanner = {
      name: 'fake',
      findCities: vi.fn(async () => []),
      journeys: vi.fn(async () => {
        if (down) throw new UpstreamError('fake', 'HTTP 503')
        return [journey]
      }),
    }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { svc: base } = service(null, { planner })
    // the same sources, a clock of our own
    const svc = new TripService({ ...(base as unknown as { deps: ConstructorParameters<typeof TripService>[0] }).deps, now: () => now })
    expect((await svc.plan(req)).legs[0].problem).toBe('route_unavailable')
    down = false
    now = 3 * 60_000
    expect((await svc.plan(req)).legs[0].problem).toBeUndefined()
  })

  it('never lets a city sent with another city\'s id take that city\'s cached places', async () => {
    const { svc } = service(null)
    const stays: StayProvider = (svc as unknown as { deps: { stays: StayProvider } }).deps.stays
    await svc.plan(req)
    const fake = { ...praha, lat: 38.72, lon: -9.14 } // Praha's id, Lisbon's position
    await svc.plan({ ...req, stops: [{ city: fake, nights: 2 }, req.stops[1]] })
    expect(vi.mocked(stays.near).mock.calls.map((c) => c[0].center.lat)).toContain(38.72)
  })

  it('gives each city its places in the traveller\'s order: liked kinds first, famous first, cafés kept (D14e)', async () => {
    const { svc } = service(null)
    const prague: Place[] = [
      { ...place('house', 3, 100), category: 'historic' },
      { ...place('castle', 3, 1500), category: 'historic', fame: 66 },
      { ...place('museum', 2, 800), category: 'museum' },
      { ...place('famous-museum', 1, 900), category: 'museum', fame: 40 },
      { ...place('cafe', 1, 50), category: 'food' },
    ]
    const places = (svc as unknown as { deps: { places: PlacesProvider } }).deps.places
    vi.mocked(places.near).mockImplementation(async () => ({ places: prague, sightsTotal: null }))
    const ids = async (interests?: TripRequest['interests']) =>
      (await svc.plan({ ...req, ...(interests ? { interests } : {}) })).stops[0].places.map((p) => p.id)
    expect(await ids()).toEqual(['castle', 'famous-museum', 'house', 'museum', 'cafe'])
    expect(await ids(['museum'])).toEqual(['famous-museum', 'museum', 'castle', 'house', 'cafe'])
    // our plan takes them in that order (spread over the city's days: each day's first place is a museum) and never
    // puts the café among the places to see
    const plan = (await svc.plan({ ...req, interests: ['museum'] })).plan
    expect(plan.days.slice(0, 2).map((d) => d.places[0])).toEqual(['famous-museum', 'museum'])
    expect(plan.days.flatMap((d) => d.places)).not.toContain('cafe')
  })

  it('is busy past its limit of new trips a minute', async () => {
    const { svc: base } = service(null)
    const svc = new TripService({ ...(base as unknown as { deps: ConstructorParameters<typeof TripService>[0] }).deps, tripsPerMinute: 1 })
    await svc.plan(req)
    const res = await createApp({ trips: svc, today: () => '2026-12-02' }).request('/api/trip', {
      method: 'POST',
      body: JSON.stringify({ ...req, guests: 2 }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(429)
  })
})

describe('trip routes', () => {
  const app = (svc = service(null).svc) => createApp({ trips: svc, today: () => '2026-12-02' })
  const post = (body: unknown) =>
    app().request('/api/trip?lang=uk', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })

  it('plans a trip', async () => {
    const res = await post(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.plan.days).toHaveLength(4)
  })

  it('refuses a broken body and a trip out of the rules', async () => {
    expect((await post({ home: fulda })).status).toBe(400)
    const tooLong = await post({ ...req, stops: [{ city: praha, nights: 9 }] })
    expect(tooLong.status).toBe(400)
    expect((await tooLong.json()).error.code).toBe('bad_trip')
    expect((await post({ ...req, start: '2026-02-30' })).status).toBe(400)
    expect((await post({ ...req, interests: ['shopping'] })).status).toBe(400) // only the known kinds
    expect((await post({ ...req, interests: ['museum', 'nature'] })).status).toBe(200)
    // one choice, one form: the app's order, no repeats, an empty list is none
    expect(TripRequestSchema.parse({ ...req, interests: ['nature', 'museum', 'museum'] }).interests).toEqual(['museum', 'nature'])
    expect(TripRequestSchema.parse({ ...req, interests: [] }).interests).toBeUndefined()
  })

  it('finds cities by name', async () => {
    const res = await app().request('/api/cities?q=Praha')
    expect(await res.json()).toEqual({ ok: true, cities: [praha] })
    expect((await app().request('/api/cities?q=P')).status).toBe(400)
  })
})
