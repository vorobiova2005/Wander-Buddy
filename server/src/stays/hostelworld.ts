import { distanceKm, requestJson, type HttpOptions } from '../prices/http.js'
import { HOSTELWORLD_CITIES, type HostelworldCity } from './hostelworld-cities.js'
import type { PricedStayQuery, Stay, StayKind, StayPriceProvider } from './types.js'

/**
 * Hostelworld - hostels (and some hotels) with live prices, the mobile app's API; no key. One request per city and
 * dates: every property with its lowest price per night for a bed in a dorm and for a private room. Checked live
 * 02.12.2026 (Fulda) and 08.12.2026 (Praha, 15-17.01.2027: 46 properties, a dorm bed from 11.77 €, 0.7 s).
 * Cities - by id from a hand-made table (hostelworld-cities.ts), the nearest within CITY_RADIUS_KM.
 */
const API = 'https://api.m.hostelworld.com/2.2'
const CITY_RADIUS_KM = 20
/** A private room is taken for up to two guests; a bigger party counts beds in a dorm. */
const PRIVATE_ROOM_GUESTS = 2

type Price = { value: string; currency: string } | null
type Property = {
  id: number
  name: string
  type: string
  latitude: string | number | null
  longitude: string | number | null
  address1?: string
  lowestDormPricePerNight: Price
  lowestPrivatePricePerNight: Price
}

/** Hostelworld's types; anything else (apartments, campsites) is shown as a guest house, never as a hostel. */
const KIND: Record<string, StayKind> = { HOSTEL: 'hostel', HOTEL: 'hotel', GUESTHOUSE: 'guest_house', BNB: 'guest_house' }

/** A coordinate as a number; null for a missing one (Number(null) and Number('') would be 0 - a place off Africa). */
const coordinate = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? NaN : Number(v))

/** The table's city for a trip's city: the same country and its centre within CITY_RADIUS_KM. */
export function hostelworldCity(city: PricedStayQuery['city'], table: HostelworldCity[] = HOSTELWORLD_CITIES): HostelworldCity | null {
  let best: HostelworldCity | null = null
  let bestKm = CITY_RADIUS_KM
  for (const c of table) {
    if (c.country !== city.country.toUpperCase()) continue
    const km = distanceKm(c, city)
    if (km <= bestKm) [best, bestKm] = [c, km]
  }
  return best
}

const nightsBetween = (checkIn: string, checkOut: string) => Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000)

export class Hostelworld implements StayPriceProvider {
  readonly name = 'hostelworld'

  constructor(private readonly http: HttpOptions) {}

  async priced(query: PricedStayQuery): Promise<Stay[]> {
    const city = hostelworldCity(query.city)
    const nights = nightsBetween(query.checkIn, query.checkOut)
    if (!city || nights < 1) return []
    const params = new URLSearchParams({ 'date-start': query.checkIn, 'num-nights': String(nights), currency: 'EUR' })
    const answer = await requestJson<{ properties?: Property[] }>(this.name, this.http, `${API}/cities/${city.id}/properties/?${params}`)
    const stays: Stay[] = []
    for (const p of answer.properties ?? []) {
      const lat = coordinate(p.latitude)
      const lon = coordinate(p.longitude)
      const offer = partyPrice(p, query.guests)
      if (!offer || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
      stays.push({
        id: `hostelworld:${p.id}`,
        name: p.name,
        kind: KIND[p.type] ?? 'guest_house',
        lat,
        lon,
        distanceKm: Math.round(distanceKm(query.city, { lat, lon }) * 10) / 10,
        address: p.address1 || undefined,
        pricePerNight: { amount: offer.amount, currency: 'EUR' },
        priceFor: offer.for,
        source: this.name,
      })
    }
    return stays.sort((a, b) => (a.pricePerNight?.amount ?? 0) - (b.pricePerNight?.amount ?? 0)).slice(0, query.limit)
  }
}

/** The cheaper of: a bed in a dorm for each guest, or one private room (for one or two guests). Euro only. */
export function partyPrice(p: Pick<Property, 'lowestDormPricePerNight' | 'lowestPrivatePricePerNight'>, guests: number): { amount: number; for: 'dorm' | 'private' } | null {
  const euro = (price: Price) => (price && price.currency === 'EUR' && Number(price.value) > 0 ? Number(price.value) : null)
  const dorm = euro(p.lowestDormPricePerNight)
  const room = guests <= PRIVATE_ROOM_GUESTS ? euro(p.lowestPrivatePricePerNight) : null
  const options = [
    ...(dorm !== null ? [{ amount: Math.round(dorm * guests * 100) / 100, for: 'dorm' as const }] : []),
    ...(room !== null ? [{ amount: room, for: 'private' as const }] : []),
  ]
  return options.reduce<{ amount: number; for: 'dorm' | 'private' } | null>((min, o) => (!min || o.amount < min.amount ? o : min), null)
}
