import { TtlCache } from '../cache.js'
import { cityKey, distanceKm, requestJson, type HttpOptions } from './http.js'
import type { Fare, FareProvider, FareQuery, TripCity } from './types.js'

/**
 * FlixBus and FlixTrain - coaches across Europe and FlixTrain in Germany. The public search API the
 * flixbus.com shop uses; no key. Checked live 25.11.2026 (Frankfurt → Prague: 28 rides from 32.98 €).
 */
const API = 'https://global.api.flixbus.com'
const SHOP = 'https://shop.flixbus.com/search'
/** The FlixBus city must be ours, not a namesake elsewhere in the country. */
const MAX_CITY_DISTANCE_KM = 30

type City = { id: string; name: string; country: string; location: { lat: number; lon: number }; is_flixbus_city?: boolean }
type Leg = { means_of_transport: string }
type Result = {
  status: string
  departure: { date: string }
  arrival: { date: string }
  price: { total: number; total_with_platform_fee?: number }
  legs: Leg[]
}
type Search = { trips?: { results: Record<string, Result> }[] }

export class FlixBus implements FareProvider {
  readonly name = 'flixbus'
  readonly modes = ['bus', 'train'] as const
  private readonly cities = new TtlCache<string | null>(7 * 24 * 3600_000, 2000)

  constructor(private readonly http: HttpOptions) {}

  covers(): boolean {
    return true
  }

  async fares(query: FareQuery): Promise<Fare[]> {
    const [from, to] = await Promise.all([this.cityId(query.from), this.cityId(query.to)])
    if (!from || !to || from === to) return []
    const day = query.date.split('-').reverse().join('.') // DD.MM.YYYY, as the API and the shop want it
    const params = new URLSearchParams({
      from_city_id: from,
      to_city_id: to,
      departure_date: day,
      products: JSON.stringify({ adult: 1 }),
      currency: 'EUR',
      locale: 'en',
      search_by: 'cities',
      include_after_midnight_rides: '0',
    })
    const search = await requestJson<Search>(this.name, this.http, `${API}/search/service/v4/search?${params}`)
    const url = `${SHOP}?${new URLSearchParams({ departureCity: from, arrivalCity: to, rideDate: day, adult: '1' })}`
    return (search.trips ?? []).flatMap((trip) =>
      Object.values(trip.results)
        .filter((r) => r.status === 'available' && r.legs.length > 0)
        .map((r) => toFare(r, url)),
    )
  }

  private async cityId(city: TripCity): Promise<string | null> {
    const key = cityKey(city)
    const cached = this.cities.get(key)
    if (cached !== undefined) return cached
    const params = new URLSearchParams({ q: city.name, lang: 'en', flixbus_cities_only: 'false', stations: 'false' })
    const found = await requestJson<City[]>(this.name, this.http, `${API}/search/autocomplete/cities?${params}`)
    const match = found.find(
      (c) =>
        c.is_flixbus_city !== false &&
        c.country.toUpperCase() === city.country &&
        distanceKm(city, c.location) <= MAX_CITY_DISTANCE_KM,
    )
    const id = match?.id ?? null
    this.cities.set(key, id)
    return id
  }
}

function toFare(r: Result, url: string): Fare {
  const byTrain = r.legs.every((l) => l.means_of_transport === 'train')
  return {
    source: 'flixbus',
    mode: byTrain ? 'train' : 'bus',
    // the platform fee is charged on every booking, so it is part of the price the traveller pays
    price: { amount: r.price.total_with_platform_fee ?? r.price.total, currency: 'EUR' },
    departure: r.departure.date,
    arrival: r.arrival.date,
    transfers: r.legs.length - 1,
    carriers: [byTrain ? 'FlixTrain' : 'FlixBus'],
    url,
  }
}
