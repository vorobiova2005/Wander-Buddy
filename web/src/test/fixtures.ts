import type { City, Destination, Destinations, TripAnswer, VerdictAnswer } from '../api/types'

/** A small real-shaped answer: Fulda, Sat 21.11.2026, 09:00, up to 2 h - three towns. */

const town = (id: string, name: string, minutes: number, score: number, rain: number, lat: number): Destination => ({
  id,
  name,
  kind: 'town',
  minutes,
  transfers: 0,
  arrival: `2026-11-21T08:${String(minutes).padStart(2, '0')}:00Z`,
  station: { id: `s-${id}`, name: `${name} Bahnhof`, lat, lon: 9.7 },
  center: { lat, lon: 9.7 },
  weather: { date: '2026-11-21', code: 61, tempMax: 7.2, tempMin: 1.2, precipitationProbability: rain, precipitationMm: 1, windMaxKmh: 12, sunshineHours: 8 },
  places: [
    { id: `otm:${id}-m`, name: `${name} Museum`, category: 'museum', rating: 3, distance: 200, lat, lon: 9.71 },
    { id: `otm:${id}-c`, name: `Café ${name}`, category: 'food', rating: 1, distance: 100, lat, lon: 9.69 },
    { id: `otm:${id}-k`, name: `${name} Kirche`, category: 'architecture', rating: 2, distance: 300, lat, lon: 9.72 },
  ],
  sightsTotal: 6,
  score: { total: score, parts: { trip: 0.7, weather: 0.6, places: 0.5 }, weatherUnknown: false, placesUnknown: false },
})

export const destinations: Destinations = {
  origin: { id: 'f', name: 'Fulda', lat: 50.55, lon: 9.68, locality: 'Fulda' },
  departure: '2026-11-21T08:00:00Z',
  date: '2026-11-21',
  maxMinutes: 120,
  cities: [
    town('hunfeld', 'Hünfeld', 35, 62.8, 39, 50.67),
    town('schluchtern', 'Schlüchtern', 42, 61.7, 49, 50.35),
    town('steinau', 'Steinau an der Straße', 47, 60.4, 49, 50.31),
    town('bebra', 'Bebra', 55, 50.1, 20, 50.97),
  ],
  enrichment: { weather: 'ok', weatherSource: 'open-meteo', placesSource: 'opentripmap', placesFailures: 0, placesSkipped: 0, placesPaused: false },
}

export const verdict: VerdictAnswer = {
  verdict: {
    top: [
      { id: 'hunfeld', reason: 'Найкоротша поїздка і музей.' },
      { id: 'schluchtern', reason: 'Трохи далі, гарна архітектура.' },
      { id: 'steinau', reason: 'Замок і природа.' },
    ],
    comparison: 'Hünfeld найближче, Schlüchtern і Steinau трохи далі.',
    warnings: [{ text: 'Перевір поїзд назад увечері.' }],
    quest: {
      cityId: 'hunfeld',
      title: 'День у Hünfeld',
      steps: [
        { time: '09:35', title: 'Прибуття', description: 'Вийди з вокзалу.', xp: 10 },
        { time: '10:00', title: 'Музей', placeId: 'otm:hunfeld-m', description: 'Зазирни до музею.', xp: 20 },
        { time: '12:30', title: 'Кава', placeId: 'otm:hunfeld-c', description: 'Перерва на каву.', xp: 15 },
      ],
    },
    character: { mood: 'excited', line: 'Готові до пригод? Ходімо!' },
  },
  fallback: ['hunfeld', 'schluchtern', 'steinau', 'bebra'],
  ai: { status: 'ok', provider: 'groq', model: 'm', problems: [] },
}

// "Travel Europe": Fulda → Praha (2 nights) → Wien (1) → Fulda, shaped like the live answer of 02.12.2026.
export const cities: Record<string, City> = {
  fulda: { id: 'node/240034063', name: 'Fulda', country: 'DE', lat: 50.5528, lon: 9.6775, region: 'Hessen' },
  praha: { id: 'node/1601837931', name: 'Praha', country: 'CZ', lat: 50.0875, lon: 14.4214 },
  wien: { id: 'node/17328659', name: 'Wien', country: 'AT', lat: 48.2082, lon: 16.3738 },
}

const tripFare = (source: string, mode: 'train' | 'bus' | 'flight', amount: number, carrier: string) => ({
  source,
  mode,
  price: { amount, currency: 'EUR' },
  departure: '2026-12-12T08:00:00+01:00',
  arrival: '2026-12-12T12:00:00+01:00',
  transfers: 0,
  carriers: [carrier],
  url: `https://${source}.example`,
})

export const europeTrip: TripAnswer = {
  legs: [
    {
      from: cities.fulda,
      to: cities.praha,
      date: '2026-12-12',
      journeys: [
        {
          departure: '2026-12-12T06:01:00Z',
          arrival: '2026-12-12T12:28:00Z',
          minutes: 387,
          transfers: 3,
          legs: [
            { mode: 'HIGHSPEED_RAIL', line: 'ICE 696', operator: 'DB Fernverkehr AG', from: 'Fulda', to: 'Leipzig Hbf', departure: '2026-12-12T06:12:00Z', arrival: '2026-12-12T08:09:00Z' },
            { mode: 'COACH', line: 'FlixBus 082', operator: 'FlixBus-eu', from: 'Dresden', to: 'Praha', departure: '2026-12-12T10:00:00Z', arrival: '2026-12-12T12:10:00Z' },
          ],
        },
      ],
      fares: [tripFare('flixbus', 'bus', 35.87, 'FlixBus')],
    },
    {
      from: cities.praha,
      to: cities.wien,
      date: '2026-12-14',
      journeys: [],
      fares: [tripFare('regiojet', 'train', 12.9, 'RegioJet'), tripFare('flixbus', 'bus', 15.88, 'FlixBus'), tripFare('kiwi', 'flight', 139, 'Austrian')],
      problem: 'no_route',
    },
    { from: cities.wien, to: cities.fulda, date: '2026-12-15', journeys: [], fares: [], problem: 'route_unavailable' },
  ],
  stops: [
    {
      city: cities.praha,
      arrive: '2026-12-12',
      leave: '2026-12-14',
      nights: 2,
      stays: [{ id: 'osm:N1', name: 'Hostel Ananas', kind: 'hostel', distanceKm: 0.4, lat: 50.084, lon: 14.424 }],
      links: [
        { site: 'booking', url: 'https://www.booking.com/searchresults.html?ss=Praha%2C+Czechia' },
        { site: 'airbnb', url: 'https://www.airbnb.com/s/Praha--CZ/homes' },
      ],
      places: [
        { id: 'otm:p1', name: 'Karlův most', category: 'architecture', rating: 3, distance: 600, lat: 50.086, lon: 14.411 },
        { id: 'otm:p2', name: 'Pražský orloj', category: 'historic', rating: 3, distance: 100, lat: 50.087, lon: 14.42 },
        { id: 'otm:p3', name: 'Vyšehrad', category: 'historic', rating: 2, distance: 3000, lat: 50.064, lon: 14.418 },
      ],
    },
    {
      city: cities.wien,
      arrive: '2026-12-14',
      leave: '2026-12-15',
      nights: 1,
      stays: [],
      offers: [
        { id: 'hostelworld:1', name: 'Wombat\'s City Hostel', kind: 'hostel', distanceKm: 1.2, lat: 48.197, lon: 16.36, pricePerNight: { amount: 22.5, currency: 'EUR' }, priceFor: 'dorm', source: 'hostelworld' },
        { id: 'liteapi:lp9', name: 'Hotel am Naschmarkt', kind: 'hotel', distanceKm: 1.4, lat: 48.198, lon: 16.362, pricePerNight: { amount: 61, currency: 'EUR' }, source: 'liteapi' },
      ],
      links: [{ site: 'booking', url: 'https://www.booking.com/searchresults.html?ss=Wien%2C+Austria' }],
      places: [{ id: 'otm:w1', name: 'Stephansdom', category: 'architecture', rating: 3, distance: 50, lat: 48.208, lon: 16.373 }],
    },
  ],
  plan: {
    days: [
      { date: '2026-12-12', city: cities.praha.id, places: ['otm:p2'], tip: 'Заселися й глянь на орлой о повній годині.' },
      { date: '2026-12-13', city: cities.praha.id, places: ['otm:p1'], tip: 'Карлів міст зранку, поки мало людей.' },
      { date: '2026-12-14', city: cities.wien.id, places: ['otm:w1'], tip: 'Потяг до Відня, увечері - собор.' },
      { date: '2026-12-15', city: cities.wien.id, places: [], tip: 'Кава і дорога додому.' },
    ],
    line: 'Три країни за чотири дні - вперед!',
  },
  by: 'ai',
  ai: { status: 'ok', problems: [] },
}

/** A fetch that answers the app's API calls from the fixtures. */
export function fakeApi(over: { verdict?: VerdictAnswer; destinations?: Destinations | 'fail' } = {}) {
  return async (input: string | URL | Request) => {
    const url = String(input)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (url.startsWith('/api/stations')) return json({ ok: true, stations: [{ id: 'f', name: 'Fulda', lat: 50.55, lon: 9.68 }] })
    if (url.startsWith('/api/destinations')) {
      if (over.destinations === 'fail') return json({ ok: false, error: { code: 'upstream_unavailable', message: 'down' } }, 502)
      return json({ ok: true, ...(over.destinations ?? destinations) })
    }
    if (url.startsWith('/api/verdict')) return json({ ok: true, ...(over.verdict ?? verdict) })
    if (url.startsWith('/api/cities')) {
      const q = new URLSearchParams(url.split('?')[1]).get('q')?.toLowerCase() ?? ''
      return json({ ok: true, cities: Object.values(cities).filter((c) => c.name.toLowerCase().startsWith(q)) })
    }
    if (url.startsWith('/api/trip/countries')) return json({ ok: true, countries: ['AT', 'CZ', 'PL'] })
    if (url.startsWith('/api/trip/suggest')) {
      return json({ ok: true, stops: [{ city: cities.praha, nights: 1, kept: false }], days: 2, countries: ['CZ'], tooFar: [], dropped: [], shortened: false, available: ['AT', 'CZ', 'PL'] })
    }
    if (url.startsWith('/api/trip')) return json({ ok: true, ...europeTrip })
    // lunch on the way (D14h): the nearest place to eat of the kind asked
    if (url.startsWith('/api/food')) {
      const q = new URLSearchParams(url.split('?')[1])
      const lat = Number(q.get('lat')), lon = Number(q.get('lon'))
      const name = q.get('kind') === 'fast' ? 'Burger King' : 'Café Lumen'
      return json({ ok: true, places: [{ id: `otm:food-${q.get('kind')}`, name, category: 'food', rating: 1, distance: 120, lat: lat + 0.0005, lon }] })
    }
    if (url.startsWith('/api/settling/plan')) return json({ ok: true, steps: url.includes('country=AT') ? settlingStepsAustria : settlingSteps })
    if (url.startsWith('/api/settling/week')) {
      return json({
        ok: true,
        by: 'ai',
        ai: { status: 'ok', problems: [] },
        week: {
          line: 'Цей тиждень - для паперів, наступний - для пригод!',
          days: [
            { date: '2030-09-23', steps: ['landlord-confirmation'], tip: 'Попроси підтвердження в орендодавця одразу.' },
            { date: '2030-09-24', steps: ['registration'], tip: 'Бронюй запис у Bürgerbüro зранку.' },
          ],
        },
      })
    }
    return json({ ok: false, error: { code: 'not_found', message: url } }, 404)
  }
}

/** A short "first 30 days" plan as the server orders it (dates far ahead: never overdue in a test). */
export const settlingSteps = [
  { id: 'landlord-confirmation', needs: [], due: '2030-09-27', kind: 'advice', pulled: false, ownDue: '2030-09-27' },
  { id: 'registration', needs: ['landlord-confirmation'], due: '2030-10-04', kind: 'law', pulled: false, ownDue: '2030-10-04', source: 'https://www.gesetze-im-internet.de/bmg/__17.html' },
  { id: 'bank-account', needs: ['registration'], due: '2030-10-11', kind: 'advice', pulled: false, ownDue: '2030-10-11' },
]

/** Austria (D12c): the plan the server gives for country=AT, shaped like server/src/settling.ts STEPS_AT. */
export const settlingStepsAustria = [
  { id: 'at-meldezettel-signature', needs: [], due: '2030-09-22', kind: 'advice', pulled: false, ownDue: '2030-09-22' },
  { id: 'at-meldezettel', needs: ['at-meldezettel-signature'], due: '2030-09-23', kind: 'law', pulled: false, ownDue: '2030-09-23', source: 'https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10005799&Paragraf=3' },
  { id: 'at-orf-fee', needs: ['at-meldezettel'], due: '2030-10-20', kind: 'advice', pulled: false, ownDue: '2030-10-20' },
]
