import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { UpstreamError } from '../transit/types.js'
import { Hostelworld, hostelworldCity, partyPrice } from './hostelworld.js'
import { RateLimiter } from '../cache.js'
import { createStayPriceProviders, liteApiDailyLimit } from './index.js'
import { cheapestTotal, LiteApi, occupancies } from './liteapi.js'

// A real Hostelworld answer (08.12.2026): Praha, 15-17.01.2027, 2 nights, EUR - four hostels and a hotel, trimmed.
const hwPrague = JSON.parse(readFileSync(new URL('./fixtures/hostelworld-prague.json', import.meta.url), 'utf-8'))
const praha = { name: 'Praha', country: 'CZ', lat: 50.0875, lon: 14.4214 }
const nights = { checkIn: '2027-01-15', checkOut: '2027-01-17' }

function fetchOf(answer: unknown, status = 200) {
  return vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(answer), { status }))
}

describe('Hostelworld prices', () => {
  it('finds the city by country and position, never a namesake abroad or a town 30 km away', () => {
    expect(hostelworldCity(praha)?.id).toBe(19)
    expect(hostelworldCity({ ...praha, country: 'DE' })).toBeNull()
    expect(hostelworldCity({ name: 'Wien', country: 'AT', lat: 48.2082, lon: 16.3738 })?.name).toBe('Vienna')
    expect(hostelworldCity({ name: 'Kassel', country: 'DE', lat: 51.3127, lon: 9.4797 })).toBeNull()
  })

  it('asks the city by id for the dates and gives each place its price for the party, cheapest first', async () => {
    const f = fetchOf(hwPrague)
    const stays = await new Hostelworld({ userAgent: 'Test/1.0', fetch: f as typeof fetch }).priced({ city: praha, ...nights, guests: 1, limit: 10 })
    const url = new URL(String(f.mock.calls[0][0]))
    expect(url.pathname).toBe('/2.2/cities/19/properties/')
    expect(url.searchParams.get('date-start')).toBe('2027-01-15')
    expect(url.searchParams.get('num-nights')).toBe('2')
    expect(stays[0]).toMatchObject({ id: 'hostelworld:14982', name: 'Czech Inn', kind: 'hostel', source: 'hostelworld', priceFor: 'dorm', pricePerNight: { amount: 11.77, currency: 'EUR' } })
    expect(stays.find((s) => s.name === 'Minimino hotel')).toMatchObject({ kind: 'hotel', priceFor: 'private', pricePerNight: { amount: 51 } })
    expect(stays.every((s, i) => i === 0 || (stays[i - 1].pricePerNight?.amount ?? 0) <= (s.pricePerNight?.amount ?? 0))).toBe(true)
  })

  it('counts a bed per guest, a private room for one or two, only beds for more', () => {
    const p = { lowestDormPricePerNight: { value: '20.00', currency: 'EUR' }, lowestPrivatePricePerNight: { value: '50.00', currency: 'EUR' } }
    expect(partyPrice(p, 1)).toEqual({ amount: 20, for: 'dorm' })
    expect(partyPrice(p, 2)).toEqual({ amount: 40, for: 'dorm' })
    expect(partyPrice({ ...p, lowestDormPricePerNight: { value: '30.00', currency: 'EUR' } }, 2)).toEqual({ amount: 50, for: 'private' })
    expect(partyPrice({ ...p, lowestDormPricePerNight: null }, 3)).toBeNull()
    expect(partyPrice({ lowestDormPricePerNight: { value: '9', currency: 'USD' }, lowestPrivatePricePerNight: null }, 1)).toBeNull()
  })

  it('drops a place without coordinates, calls an unknown type a guest house', async () => {
    const p = (id: number, type: string, latitude: string | null) => ({
      id, name: `p${id}`, type, latitude, longitude: latitude === null ? null : '14.42',
      lowestDormPricePerNight: { value: '15.00', currency: 'EUR' }, lowestPrivatePricePerNight: null,
    })
    const f = fetchOf({ properties: [p(1, 'HOSTEL', null), p(2, 'APARTMENT', '50.08')] })
    const stays = await new Hostelworld({ userAgent: 'Test/1.0', fetch: f as typeof fetch }).priced({ city: praha, ...nights, guests: 1, limit: 10 })
    expect(stays.map((s) => [s.id, s.kind])).toEqual([['hostelworld:2', 'guest_house']])
  })

  it('asks nothing for a city it does not know', async () => {
    const f = fetchOf({})
    const kassel = { name: 'Kassel', country: 'DE', lat: 51.3127, lon: 9.4797 }
    expect(await new Hostelworld({ userAgent: 'Test/1.0', fetch: f as typeof fetch }).priced({ city: kassel, ...nights, guests: 1, limit: 10 })).toEqual([])
    expect(f).not.toHaveBeenCalled()
  })

  it('turns an HTTP error into an UpstreamError', async () => {
    const provider = new Hostelworld({ userAgent: 'Test/1.0', fetch: fetchOf({}, 503) as typeof fetch })
    await expect(provider.priced({ city: praha, ...nights, guests: 1, limit: 10 })).rejects.toBeInstanceOf(UpstreamError)
  })
})

// The shape of POST /hotels/rates from the docs (docs.nuitee.com, reference/post_hotels-rates, read 08.12.2026);
// the numbers are made up - no sandbox key yet to take a real answer.
const liteAnswer = {
  data: [
    { hotelId: 'lp1', roomTypes: [{ offerRetailRate: { amount: 180, currency: 'EUR' }, suggestedSellingPrice: { amount: 190, currency: 'EUR' } }] },
    { hotelId: 'lp2', roomTypes: [{ offerRetailRate: { amount: 150, currency: 'EUR' } }, { offerRetailRate: { amount: 120, currency: 'EUR' } }] },
    { hotelId: 'lp3', roomTypes: [{ offerRetailRate: { amount: 99, currency: 'USD' } }] },
    { hotelId: 'nohotel', roomTypes: [{ offerRetailRate: { amount: 10, currency: 'EUR' } }] },
  ],
  hotels: [
    { id: 'lp1', name: 'Hotel Golden Key', latitude: 50.088, longitude: 14.42, address: 'Malá Štupartská 1' },
    { id: 'lp2', name: 'Pension Vltava', latitude: 50.08, longitude: 14.41 },
    { id: 'lp3', name: 'Dollar Inn', latitude: 50.09, longitude: 14.43 },
  ],
  sandbox: true,
}

describe('LiteAPI prices', () => {
  it('asks by the city point, dates and rooms with the key, and gives a night of the cheapest offer per hotel', async () => {
    const f = fetchOf(liteAnswer)
    const stays = await new LiteApi('sand_test', { userAgent: 'Test/1.0', fetch: f as typeof fetch }).priced({ city: praha, ...nights, guests: 3, limit: 10 })
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toBe('https://api.liteapi.travel/v3.0/hotels/rates')
    expect((init?.headers as Record<string, string>)['X-API-Key']).toBe('sand_test')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      checkin: '2027-01-15',
      checkout: '2027-01-17',
      currency: 'EUR',
      occupancies: [{ adults: 2 }, { adults: 1 }],
      latitude: praha.lat,
      longitude: praha.lon,
      maxRatesPerHotel: 1,
    })
    // 120 € for 2 nights → 60 a night; 180 € under a 190 € floor → 95 a night; USD and a hotel with no data - left out
    expect(stays.map((s) => [s.name, s.pricePerNight?.amount])).toEqual([
      ['Pension Vltava', 60],
      ['Hotel Golden Key', 95],
    ])
    expect(stays[1]).toMatchObject({ id: 'liteapi:lp1', kind: 'hotel', source: 'liteapi', address: 'Malá Štupartská 1' })
  })

  it('takes "no availability" as no offers, any other error as a broken source', async () => {
    const provider = (answer: unknown) => new LiteApi('k', { userAgent: 'Test/1.0', fetch: fetchOf(answer) as typeof fetch })
    expect(await provider({ error: { code: 2001, message: 'no availability found' } }).priced({ city: praha, ...nights, guests: 1, limit: 10 })).toEqual([])
    await expect(provider({ error: { code: 4000, message: 'bad' } }).priced({ city: praha, ...nights, guests: 1, limit: 10 })).rejects.toBeInstanceOf(UpstreamError)
  })

  it('calls rates it cannot read a broken answer, not "no hotels"', async () => {
    const provider = new LiteApi('k', { userAgent: 'Test/1.0', fetch: fetchOf({ data: liteAnswer.data }) as typeof fetch })
    await expect(provider.priced({ city: praha, ...nights, guests: 1, limit: 10 })).rejects.toThrow(/without readable hotels/)
  })

  it('asks nothing over its daily limit - no offers, not a broken source', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fetchOf({ error: { code: 2001 } })
    const provider = new LiteApi('k', { userAgent: 'Test/1.0', fetch: f as typeof fetch }, new RateLimiter(1, 24 * 3600_000))
    await provider.priced({ city: praha, ...nights, guests: 1, limit: 10 })
    expect(await provider.priced({ city: praha, ...nights, guests: 1, limit: 10 })).toEqual([])
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('rooms: two adults each', () => {
    expect(occupancies(1)).toEqual([{ adults: 1 }])
    expect(occupancies(4)).toEqual([{ adults: 2 }, { adults: 2 }])
    expect(cheapestTotal([])).toBeNull()
  })
})

describe('the registry of price sources', () => {
  it('leaves LiteAPI out without a key, keeps Hostelworld, refuses an unknown name', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(createStayPriceProviders({}).map((p) => p.name)).toEqual(['hostelworld'])
    expect(createStayPriceProviders({ LITEAPI_KEY: 'sand_x' }).map((p) => p.name)).toEqual(['hostelworld', 'liteapi'])
    expect(createStayPriceProviders({ STAY_PRICES: '' })).toEqual([])
    expect(() => createStayPriceProviders({ STAY_PRICES: 'airbnb' })).toThrow(/STAY_PRICES has "airbnb"/)
  })

  it('LiteAPI: 100 searches a day unless LITEAPI_DAILY_LIMIT says otherwise; the log tells a sandbox key', () => {
    expect(liteApiDailyLimit({})).toBe(100)
    expect(liteApiDailyLimit({ LITEAPI_DAILY_LIMIT: '30' })).toBe(30)
    expect(liteApiDailyLimit({ LITEAPI_DAILY_LIMIT: 'lots' })).toBe(100)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    createStayPriceProviders({ LITEAPI_KEY: 'sand_x', STAY_PRICES: 'liteapi' })
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/SANDBOX key, at most 100 searches a day/))
  })
})
