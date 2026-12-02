import { TtlCache } from '../cache.js'
import { requestJson, sameName, type HttpOptions } from './http.js'
import type { Fare, FareProvider, FareQuery, TripCity } from './types.js'

/**
 * RegioJet - trains and coaches in Czechia, Slovakia, Austria, Hungary, Poland and beyond (15 countries,
 * 183 cities on 25.11.2026). Its public REST API, the one regiojet.com uses; no key. Checked live 25.11.2026
 * (Prague → Vienna: trains from 32.9 €, coaches from 19.9 €).
 */
const API = 'https://brn-ybus-pubapi.sa.cz/restapi'
const SITE = 'https://regiojet.com/'

type RjCity = { id: number; name: string; aliases?: string[] }
type RjCountry = { code: string; cities: RjCity[] }
type Route = {
  departureTime: string
  arrivalTime: string
  vehicleTypes: string[]
  transfersCount: number
  priceFrom: number | null
  bookable: boolean
}

export class RegioJet implements FareProvider {
  readonly name = 'regiojet'
  readonly modes = ['train', 'bus'] as const
  /** The whole city list is one request (~150 KB); it changes rarely. */
  private readonly locations = new TtlCache<Promise<RjCountry[]>>(24 * 3600_000, 1)

  constructor(private readonly http: HttpOptions) {}

  covers(): boolean {
    return true
  }

  async fares(query: FareQuery): Promise<Fare[]> {
    const [from, to] = await Promise.all([this.cityId(query.from), this.cityId(query.to)])
    if (from === null || to === null || from === to) return []
    const search = new URLSearchParams({
      tariffs: 'REGULAR',
      fromLocationType: 'CITY',
      fromLocationId: String(from),
      toLocationType: 'CITY',
      toLocationId: String(to),
      departureDate: query.date,
    })
    const answer = await requestJson<{ routes?: Route[] }>(this.name, this.http, `${API}/routes/search/simple?${search}`, {
      headers: { 'X-Currency': 'EUR', 'X-Lang': 'en' },
    })
    const url = `${SITE}?${search}`
    return (answer.routes ?? [])
      .filter((r) => r.bookable && typeof r.priceFrom === 'number')
      .map((r) => ({
        source: this.name,
        // a coach + train route is sold as a coach trip, like FlixBus: only all-train routes count as trains
        mode: r.vehicleTypes.length > 0 && r.vehicleTypes.every((v) => v === 'TRAIN') ? 'train' : 'bus',
        price: { amount: r.priceFrom as number, currency: 'EUR' },
        departure: r.departureTime,
        arrival: r.arrivalTime,
        transfers: r.transfersCount,
        carriers: ['RegioJet'],
        url,
      }))
  }

  /** RegioJet's city id, matched by country and by name or one of its names in other languages (Praha, Prague). */
  private async cityId(city: TripCity): Promise<number | null> {
    let loading = this.locations.get('all')
    if (!loading) {
      // the promise is kept, so both ends of a search wait for one request
      loading = requestJson<RjCountry[]>(this.name, this.http, `${API}/consts/locations`, { headers: { 'X-Lang': 'en' } })
      this.locations.set('all', loading)
      loading.catch(() => this.locations.set('all', loading as Promise<RjCountry[]>, 0))
    }
    const match = (await loading)
      .find((c) => c.code === city.country)
      ?.cities.find((c) => sameName(c.name, city.name) || (c.aliases ?? []).some((a) => sameName(a, city.name)))
    return match?.id ?? null
  }
}
