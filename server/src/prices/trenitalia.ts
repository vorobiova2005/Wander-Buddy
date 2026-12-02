import { TtlCache } from '../cache.js'
import { cityKey, requestJson, sameName, type HttpOptions } from './http.js'
import type { Fare, FareProvider, FareQuery, TripCity } from './types.js'

/**
 * Trenitalia - Italian trains (Frecciarossa, Intercity, regional). The search API of lefrecce.it, Trenitalia's
 * own ticket site; no key. Checked live 25.11.2026 (Milano Centrale → Roma Termini: Frecciarossa 125-147 €,
 * Intercity + regional 62.85 €, 2.3 s).
 */
const API = 'https://www.lefrecce.it/Channels.Website.BFF.WEB/website'
const SITE = 'https://www.lefrecce.it/'
/** The first train of the day worth showing; the search returns trains from this time on. */
const DAY_START = '05:00:00.000'

type Location = { id: number; name: string; multistation?: boolean }
type Train = { acronym?: string; denomination?: string }
type Solution = {
  departureTime: string
  arrivalTime: string
  status: string
  trains: Train[]
  price: { amount: number | null; currency: string } | null
  nodes?: unknown[]
}

export class Trenitalia implements FareProvider {
  readonly name = 'trenitalia'
  readonly modes = ['train'] as const
  private readonly stations = new TtlCache<number | null>(7 * 24 * 3600_000, 2000)

  constructor(private readonly http: HttpOptions) {}

  /** Trains within Italy only: abroad lefrecce knows a few stations, but not enough to be worth asking. */
  covers(query: FareQuery): boolean {
    return query.from.country === 'IT' && query.to.country === 'IT'
  }

  async fares(query: FareQuery): Promise<Fare[]> {
    const [from, to] = await Promise.all([this.stationId(query.from), this.stationId(query.to)])
    if (from === null || to === null || from === to) return []
    const answer = await requestJson<{ solutions?: { solution: Solution }[] }>(this.name, this.http, `${API}/ticket/solutions`, {
      method: 'POST',
      body: {
        departureLocationId: from,
        arrivalLocationId: to,
        departureTime: `${query.date}T${DAY_START}`,
        adults: 1,
        children: 0,
        criteria: { frecceOnly: false, regionalOnly: false, noChanges: false, order: 'DEPARTURE_DATE', limit: 10, offset: 0 },
        advancedSearchRequest: { bestFare: false },
      },
    })
    return (answer.solutions ?? [])
      .map((s) => s.solution)
      .filter((s) => s.status === 'SALEABLE' && typeof s.price?.amount === 'number')
      .map((s) => ({
        source: this.name,
        mode: 'train' as const,
        // lefrecce sells in euro only and writes the currency as the sign
        price: { amount: s.price?.amount as number, currency: 'EUR' },
        departure: s.departureTime,
        arrival: s.arrivalTime,
        transfers: Math.max(0, (s.nodes?.length ?? s.trains.length) - 1),
        carriers: [...new Set(s.trains.map((t) => (t.denomination ?? t.acronym ?? 'Trenitalia').trim()))],
        url: SITE,
      }))
  }

  /**
   * The station for a city: lefrecce's "all stations" entry (Milano - Tutte le stazioni) when there is one,
   * else a station of that city ("Roma Termini" for Roma). lefrecce matches the start of names and gives no
   * position, so an entry of another town ("Milazzo" for "Mila") is never taken.
   */
  private async stationId(city: TripCity): Promise<number | null> {
    const key = cityKey(city)
    const cached = this.stations.get(key)
    if (cached !== undefined) return cached
    const params = new URLSearchParams({ name: city.name, limit: '5' })
    const found = await requestJson<Location[]>(this.name, this.http, `${API}/locations/search?${params}`)
    const ofCity = found.filter((l) => isStationOf(l.name, city.name))
    const id = (ofCity.find((l) => l.multistation) ?? ofCity[0])?.id ?? null
    this.stations.set(key, id)
    return id
  }
}

/** "Milano ( Tutte Le Stazioni )", "Milano" and "Milano Centrale" are Milano's; "Milazzo" is not. */
function isStationOf(station: string, city: string): boolean {
  const name = station.replace(/\(\s*tutte le stazioni\s*\)/i, '').trim()
  if (sameName(name, city)) return true
  const words = name.split(/\s+/)
  return words.some((_, i) => i > 0 && sameName(words.slice(0, i).join(' '), city))
}
