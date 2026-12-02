import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { UpstreamError } from '../transit/types.js'
import { FlixBus } from './flixbus.js'
import { Kiwi } from './kiwi.js'
import { RegioJet } from './regiojet.js'
import { Trenitalia } from './trenitalia.js'
import type { FareQuery, TripCity } from './types.js'

// Fixtures: real answers of each source (25.11.2026), trimmed to a few results.
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8'))

const berlin: TripCity = { name: 'Berlin', country: 'DE', lat: 52.52, lon: 13.405 }
const prague: TripCity = { name: 'Prague', country: 'CZ', lat: 50.0875, lon: 14.4214 }
const vienna: TripCity = { name: 'Wien', country: 'AT', lat: 48.2082, lon: 16.3738 }
const milano: TripCity = { name: 'Milano', country: 'IT', lat: 45.4642, lon: 9.19 }
const roma: TripCity = { name: 'Roma', country: 'IT', lat: 41.9028, lon: 12.4964 }
const query = (from: TripCity, to: TripCity): FareQuery => ({ from, to, date: '2026-12-05' })

type Handler = (url: URL, body: any) => unknown
function fakeFetch(handler: Handler) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const answer = handler(new URL(String(input)), body)
    if (answer instanceof Response) return answer
    return new Response(JSON.stringify(answer), { status: 200 })
  })
}
const http = (f: ReturnType<typeof fakeFetch>) => ({ userAgent: 'Test/1.0', fetch: f as typeof fetch })

describe('Kiwi', () => {
  const city = (id: string, lat: number, lng: number, code: string) => ({ __typename: 'City', id, name: id, gps: { lat, lng }, country: { code } })
  const places: Record<string, unknown[]> = {
    Berlin: [city('City:berlin_de', 52.52, 13.4, 'DE')],
    Prague: [city('City:prague_cz', 50.08, 14.43, 'CZ')],
    Fulda: [city('City:fukushima_jp', 37.76, 140.47, 'JP')],
  }
  const kiwiFetch = () =>
    fakeFetch((url, body) => {
      if (url.searchParams.get('featureName') === 'UmbrellaPlacesQuery') {
        return { data: { places: { __typename: 'PlaceConnection', edges: (places[body.variables.search.term] ?? []).map((node) => ({ node })) } } }
      }
      return fixture('kiwi-ber-prg.json')
    })

  it('finds both cities, then maps itineraries to fares with carriers, transfers and a link', async () => {
    const f = kiwiFetch()
    const fares = await new Kiwi(http(f)).fares(query(berlin, prague))
    const search = JSON.parse(String(f.mock.calls.find((c) => String(c[0]).includes('SearchOneWay'))?.[1]?.body))
    expect(search.variables.search.itinerary.source.ids).toEqual(['City:berlin_de'])
    expect(search.variables.search.itinerary.outboundDepartureDate.start).toBe('2026-12-05T00:00:00')
    expect(fares[0]).toEqual({
      source: 'kiwi',
      mode: 'flight',
      price: { amount: 238, currency: 'EUR' },
      departure: '2026-12-05T15:35:00',
      arrival: expect.stringMatching(/^2026-12-05T/),
      transfers: 1,
      carriers: ['SAS'],
      url: expect.stringMatching(/^https:\/\/www\.kiwi\.com\/en\/booking\//),
    })
  })

  it('takes no namesake far away: Fulda has no Kiwi city, so no request for flights', async () => {
    const f = kiwiFetch()
    const fulda: TripCity = { name: 'Fulda', country: 'DE', lat: 50.55, lon: 9.68 }
    expect(await new Kiwi(http(f)).fares(query(fulda, prague))).toEqual([])
    expect(f.mock.calls.every((c) => String(c[0]).includes('UmbrellaPlacesQuery'))).toBe(true)
  })

  it('remembers cities: a second search asks for flights only', async () => {
    const f = kiwiFetch()
    const kiwi = new Kiwi(http(f))
    await kiwi.fares(query(berlin, prague))
    await kiwi.fares(query(berlin, prague))
    expect(f).toHaveBeenCalledTimes(4)
  })

  it('turns a GraphQL error into an UpstreamError', async () => {
    const f = fakeFetch(() => ({ errors: [{ message: 'Bad input' }] }))
    await expect(new Kiwi(http(f)).fares(query(berlin, prague))).rejects.toThrow(UpstreamError)
  })
})

describe('FlixBus', () => {
  const flixFetch = () =>
    fakeFetch((url) => {
      if (url.pathname.endsWith('/autocomplete/cities')) {
        if (url.searchParams.get('q') === 'Berlin') {
          return [{ country: 'de', name: 'Berlin', location: { lat: 52.52, lon: 13.41 }, id: 'berlin-id', is_flixbus_city: true }]
        }
        return fixture('flixbus-autocomplete-prague.json')
      }
      return fixture('flixbus-ber-prg.json')
    })

  it('searches by FlixBus city ids and keeps the price with the platform fee', async () => {
    const f = flixFetch()
    const fares = await new FlixBus(http(f)).fares(query(berlin, prague))
    const search = new URL(String(f.mock.calls.find((c) => String(c[0]).includes('/service/v4/search'))?.[0]))
    expect(search.searchParams.get('from_city_id')).toBe('berlin-id')
    expect(search.searchParams.get('to_city_id')).toBe('40de1ad1-8646-11e6-9066-549f350fcb0c')
    expect(search.searchParams.get('departure_date')).toBe('05.12.2026')
    expect(fares).toHaveLength(2)
    expect(fares[0]).toMatchObject({ source: 'flixbus', mode: 'bus', price: { amount: 26.98, currency: 'EUR' }, transfers: 0, carriers: ['FlixBus'] })
    expect(fares[0].departure).toBe('2026-12-05T00:15:00+01:00')
    expect(fares[0].url).toContain('rideDate=05.12.2026')
  })

  it('calls a FlixTrain ride a train', async () => {
    const trip = fixture('flixbus-ber-prg.json')
    const first = Object.values(trip.trips[0].results)[0] as { legs: { means_of_transport: string }[] }
    first.legs.forEach((l) => (l.means_of_transport = 'train'))
    const f = fakeFetch((url) =>
      url.pathname.endsWith('/autocomplete/cities')
        ? [{ country: url.searchParams.get('q') === 'Berlin' ? 'de' : 'cz', name: 'x', location: url.searchParams.get('q') === 'Berlin' ? { lat: 52.52, lon: 13.41 } : { lat: 50.09, lon: 14.44 }, id: url.searchParams.get('q') }]
        : trip,
    )
    const fares = await new FlixBus(http(f)).fares(query(berlin, prague))
    expect(fares.map((x) => x.mode).sort()).toEqual(['bus', 'train'])
    expect(fares.find((x) => x.mode === 'train')?.carriers).toEqual(['FlixTrain'])
  })
})

describe('RegioJet', () => {
  const rjFetch = () => fakeFetch((url) => (url.pathname.endsWith('/consts/locations') ? fixture('regiojet-locations.json') : fixture('regiojet-prg-vie.json')))

  it('finds cities by any of their names (Wien = Vienna) and maps routes', async () => {
    const f = rjFetch()
    const fares = await new RegioJet(http(f)).fares(query(prague, vienna))
    const search = new URL(String(f.mock.calls.find((c) => String(c[0]).includes('/routes/'))?.[0]))
    expect(search.searchParams.get('fromLocationId')).toBe('10202003')
    expect(search.searchParams.get('toLocationId')).toBe('10202052')
    expect(fares[0]).toMatchObject({ source: 'regiojet', mode: 'train', price: { amount: 42.9, currency: 'EUR' }, transfers: 0, carriers: ['RegioJet'] })
    expect(fares[0].url).toBe(`https://regiojet.com/?${search.searchParams}`)
  })

  it('counts a coach + train route as a coach trip, an all-train route as a train', async () => {
    const routes = (types: string[]) => ({ departureTime: '2026-12-05T08:00:00+01:00', arrivalTime: '2026-12-05T12:00:00+01:00', vehicleTypes: types, transfersCount: 1, priceFrom: 20, bookable: true })
    const f = fakeFetch((url) =>
      url.pathname.endsWith('/consts/locations') ? fixture('regiojet-locations.json') : { routes: [routes(['BUS', 'TRAIN']), routes(['TRAIN'])] },
    )
    const fares = await new RegioJet(http(f)).fares(query(prague, vienna))
    expect(fares.map((x) => x.mode)).toEqual(['bus', 'train'])
  })

  it('loads the city list once for many searches', async () => {
    const f = rjFetch()
    const rj = new RegioJet(http(f))
    await rj.fares(query(prague, vienna))
    await rj.fares(query(vienna, prague))
    expect(f.mock.calls.filter((c) => String(c[0]).endsWith('/consts/locations'))).toHaveLength(1)
  })

  it('knows nothing of a city it does not serve', async () => {
    const roma2: TripCity = { ...roma }
    expect(await new RegioJet(http(rjFetch())).fares(query(prague, roma2))).toEqual([])
  })
})

describe('Trenitalia', () => {
  const trenFetch = () =>
    fakeFetch((url) =>
      url.pathname.endsWith('/locations/search')
        ? url.searchParams.get('name') === 'Milano'
          ? [{ id: 830001650, name: 'Milano ( Tutte Le Stazioni )', multistation: true }, { id: 830001700, name: 'Milano Centrale' }]
          : [{ id: 830008409, name: 'Roma Termini' }]
        : fixture('trenitalia-mi-rm.json'),
    )

  it('covers trains inside Italy only', () => {
    const t = new Trenitalia(http(trenFetch()))
    expect(t.covers(query(milano, roma))).toBe(true)
    expect(t.covers(query(prague, roma))).toBe(false)
  })

  it('searches from the all-stations entry and maps solutions', async () => {
    const f = trenFetch()
    const fares = await new Trenitalia(http(f)).fares(query(milano, roma))
    const body = JSON.parse(String(f.mock.calls.find((c) => String(c[0]).includes('/ticket/solutions'))?.[1]?.body))
    expect(body).toMatchObject({ departureLocationId: 830001650, arrivalLocationId: 830008409, departureTime: '2026-12-05T05:00:00.000' })
    expect(fares[0]).toMatchObject({ source: 'trenitalia', mode: 'train', price: { amount: 147, currency: 'EUR' }, transfers: 0, carriers: ['FRECCIAROSSA'] })
  })

  it('never takes a station of another town that only starts like the city', async () => {
    const f = fakeFetch((url) =>
      url.pathname.endsWith('/locations/search')
        ? [{ id: 1, name: 'Milazzo ( Tutte Le Stazioni )', multistation: true }, { id: 2, name: 'Milazzo' }]
        : fixture('trenitalia-mi-rm.json'),
    )
    const mila: TripCity = { name: 'Mila', country: 'IT', lat: 38.2, lon: 15.2 }
    expect(await new Trenitalia(http(f)).fares(query(mila, roma))).toEqual([])
    expect(f.mock.calls.some((c) => String(c[0]).includes('/ticket/solutions'))).toBe(false)
  })
})

describe('city ids of namesakes', () => {
  it('a town with the same name elsewhere in the country gets its own lookup', async () => {
    // Frankfurt am Main and Frankfurt (Oder): one name, one country, 450 km apart
    const f = fakeFetch((url) =>
      url.pathname.endsWith('/autocomplete/cities')
        ? [
            { id: 'ffm', name: 'Frankfurt', country: 'DE', is_flixbus_city: true, location: { lat: 50.11, lon: 8.68 } },
            { id: 'ffo', name: 'Frankfurt (Oder)', country: 'DE', is_flixbus_city: true, location: { lat: 52.34, lon: 14.55 } },
            { id: 'ber', name: 'Berlin', country: 'DE', is_flixbus_city: true, location: { lat: 52.52, lon: 13.405 } },
          ]
        : { trips: [] },
    )
    const flix = new FlixBus(http(f))
    await flix.fares(query({ name: 'Frankfurt', country: 'DE', lat: 50.11, lon: 8.68 }, berlin))
    await flix.fares(query({ name: 'Frankfurt', country: 'DE', lat: 52.34, lon: 14.55 }, berlin))
    const searches = f.mock.calls.map((c) => new URL(String(c[0]))).filter((u) => u.pathname.endsWith('/search'))
    expect(searches.map((u) => u.searchParams.get('from_city_id'))).toEqual(['ffm', 'ffo'])
  })
})
