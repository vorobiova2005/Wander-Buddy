import type { RateLimiter } from '../cache.js'
import { distanceKm, requestJson, type HttpOptions } from '../prices/http.js'
import { UpstreamError } from '../transit/types.js'
import type { PricedStayQuery, Stay, StayPriceProvider } from './types.js'

/**
 * LiteAPI (Nuitée) - hotels with live prices, an official API with a free sandbox key (LITEAPI_KEY; no card): one
 * `POST /hotels/rates` with the city's coordinates, the dates and the rooms, the cheapest offer per hotel. Free
 * within a 5000:1 search-to-book ratio; sandbox 5 requests a second. A public page may not show a price below the
 * hotel's suggested selling price - the higher of the two is taken. Docs read 08.12.2026: docs.nuitee.com
 * (reference/post_hotels-rates, rate-limiting, api-pricing-usage-costs, revenue-management-and-commission).
 */
const API = 'https://api.liteapi.travel/v3.0'
const RADIUS_M = 5000
/** Who the price is for: the guests' nationality is required; the app does not ask it - the EU price of Germany. */
const GUEST_NATIONALITY = 'DE'
/** Two adults a room: a party of three takes two rooms. */
const ROOM_SIZE = 2

type Amount = { amount: number; currency: string }
type RatesAnswer = {
  data?: { hotelId: string; roomTypes?: { offerRetailRate?: Amount; suggestedSellingPrice?: Amount }[] }[]
  hotels?: { id: string; name: string; latitude: number; longitude: number; address?: string }[]
  error?: { code: number; message?: string }
}

/** "No availability" is an answer, not a failure (the API says it with HTTP 200 and an error object). */
const NO_AVAILABILITY = 2001

/** The rooms for a party: two adults each ([2, 1] for three). */
export function occupancies(guests: number): { adults: number }[] {
  const rooms: { adults: number }[] = []
  for (let left = guests; left > 0; left -= ROOM_SIZE) rooms.push({ adults: Math.min(ROOM_SIZE, left) })
  return rooms
}

const nightsBetween = (checkIn: string, checkOut: string) => Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000)

export class LiteApi implements StayPriceProvider {
  readonly name = 'liteapi'

  /** Said once while the limit holds: the log is not flooded. */
  private limitSaid = false

  /**
   * `searches` caps the requests (LITEAPI_DAILY_LIMIT): searching is free only within the 5000:1 search-to-book
   * ratio and the app never books. Over the cap the source answers nothing - the trip keeps the hostels.
   */
  constructor(
    private readonly apiKey: string,
    private readonly http: HttpOptions,
    private readonly searches?: RateLimiter,
  ) {}

  async priced(query: PricedStayQuery): Promise<Stay[]> {
    const nights = nightsBetween(query.checkIn, query.checkOut)
    if (nights < 1) return []
    if (this.searches && !this.searches.tryTake()) {
      if (!this.limitSaid) console.warn('stays: liteapi - the daily limit of searches is reached, hotels are off for now')
      this.limitSaid = true
      return []
    }
    this.limitSaid = false
    const answer = await requestJson<RatesAnswer>(this.name, { timeoutMs: 15_000, ...this.http }, `${API}/hotels/rates`, {
      method: 'POST',
      headers: { 'X-API-Key': this.apiKey },
      body: {
        checkin: query.checkIn,
        checkout: query.checkOut,
        currency: 'EUR',
        guestNationality: GUEST_NATIONALITY,
        occupancies: occupancies(query.guests),
        latitude: query.city.lat,
        longitude: query.city.lon,
        radius: RADIUS_M,
        limit: query.limit,
        maxRatesPerHotel: 1,
        timeout: 8,
      },
    })
    if (answer.error) {
      if (answer.error.code === NO_AVAILABILITY) return []
      throw new UpstreamError(this.name, `error ${answer.error.code}`)
    }
    const hotels = new Map((answer.hotels ?? []).map((h) => [h.id, h]))
    const stays: Stay[] = []
    for (const rate of answer.data ?? []) {
      const hotel = hotels.get(rate.hotelId)
      const total = cheapestTotal(rate.roomTypes ?? [])
      if (!hotel || total === null || !Number.isFinite(hotel.latitude) || !Number.isFinite(hotel.longitude)) continue
      const at = { lat: hotel.latitude, lon: hotel.longitude }
      stays.push({
        id: `liteapi:${hotel.id}`,
        name: hotel.name,
        kind: 'hotel',
        ...at,
        distanceKm: Math.round(distanceKm(query.city, at) * 10) / 10,
        address: hotel.address || undefined,
        // the offer is for the whole stay and every room; the budget counts a night
        pricePerNight: { amount: Math.round((total / nights) * 100) / 100, currency: 'EUR' },
        source: this.name,
      })
    }
    // rates came but none could be read: the answer's shape changed - a broken source, not "no hotels here"
    if (stays.length === 0 && (answer.data ?? []).length > 0) throw new UpstreamError(this.name, 'rates without readable hotels')
    return stays.sort((a, b) => (a.pricePerNight?.amount ?? 0) - (b.pricePerNight?.amount ?? 0)).slice(0, query.limit)
  }
}

/** The cheapest offer in euro for the stay, never below its suggested selling price (the display rule). */
export function cheapestTotal(roomTypes: { offerRetailRate?: Amount; suggestedSellingPrice?: Amount }[]): number | null {
  let min: number | null = null
  for (const r of roomTypes) {
    if (r.offerRetailRate?.currency !== 'EUR' || !(r.offerRetailRate.amount > 0)) continue
    const floor = r.suggestedSellingPrice?.currency === 'EUR' ? r.suggestedSellingPrice.amount : 0
    const price = Math.max(r.offerRetailRate.amount, floor)
    if (min === null || price < min) min = price
  }
  return min
}
