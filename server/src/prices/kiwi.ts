import { TtlCache } from '../cache.js'
import { UpstreamError } from '../transit/types.js'
import { cityKey, distanceKm, requestJson, type HttpOptions } from './http.js'
import type { Fare, FareProvider, FareQuery, TripCity } from './types.js'

/**
 * Kiwi.com - flights of every airline (Ryanair and Wizz Air included), cheapest first.
 * The public GraphQL endpoint the kiwi.com site itself uses; no key. Checked live 25.11.2026
 * (Berlin → Prague, 5 itineraries in 0.4 s). One request per city lookup (cached) and one per search.
 */
const ENDPOINT = 'https://api.skypicker.com/umbrella/v2/graphql'
const SITE = 'https://www.kiwi.com'
/** A Kiwi city further than this from ours is a namesake (Fulda → Fukushima), not our city. */
const MAX_CITY_DISTANCE_KM = 40

const PLACES_QUERY = `query UmbrellaPlacesQuery($search: PlacesSearchInput, $filter: PlacesFilterInput, $options: PlacesOptionsInput, $first: Int) {
  places(search: $search, filter: $filter, options: $options, first: $first) {
    __typename
    ... on AppError { error: message }
    ... on PlaceConnection { edges { node { __typename id name gps { lat lng } ... on City { country { code } } } } }
  }
}`

const ONE_WAY_QUERY = `query SearchOneWayItinerariesQuery($search: SearchOnewayInput, $filter: ItinerariesFilterInput, $options: ItinerariesOptionsInput) {
  onewayItineraries(search: $search, filter: $filter, options: $options) {
    __typename
    ... on AppError { error: message }
    ... on Itineraries {
      itineraries {
        __typename
        ... on ItineraryOneWay {
          id
          price { amount currency { code } }
          bookingOptions { edges { node { bookingUrl } } }
          sector { sectorSegments { segment {
            carrier { name }
            source { localTime }
            destination { localTime }
          } } }
        }
      }
    }
  }
}`

type GraphQl<T> = { data?: T; errors?: { message?: string }[] }
type PlaceNode = { __typename: string; id: string; name: string; gps?: { lat: number; lng: number }; country?: { code: string } }
type PlacesData = { places: { __typename: string; error?: string; edges?: { node: PlaceNode }[] } }
type Segment = { carrier: { name: string }; source: { localTime: string }; destination: { localTime: string } }
type Itinerary = {
  __typename: string
  id: string
  price: { amount: string; currency: { code: string } }
  bookingOptions?: { edges: { node: { bookingUrl: string } }[] }
  sector: { sectorSegments: { segment: Segment }[] }
}
type OneWayData = { onewayItineraries: { __typename: string; error?: string; itineraries?: Itinerary[] } }

export class Kiwi implements FareProvider {
  readonly name = 'kiwi'
  readonly modes = ['flight'] as const
  private readonly cities = new TtlCache<string | null>(7 * 24 * 3600_000, 2000)

  constructor(private readonly http: HttpOptions) {}

  covers(): boolean {
    return true
  }

  async fares(query: FareQuery): Promise<Fare[]> {
    const [from, to] = await Promise.all([this.cityId(query.from), this.cityId(query.to)])
    if (!from || !to || from === to) return []
    const data = await this.graphQl<OneWayData>('SearchOneWayItinerariesQuery', ONE_WAY_QUERY, {
      search: {
        itinerary: {
          source: { ids: [from] },
          destination: { ids: [to] },
          outboundDepartureDate: { start: `${query.date}T00:00:00`, end: `${query.date}T23:59:59` },
        },
        passengers: { adults: 1, children: 0, infants: 0, adultsHoldBags: [0], adultsHandBags: [0], childrenHoldBags: [], childrenHandBags: [] },
        cabinClass: { cabinClass: 'ECONOMY', applyMixedClasses: false },
      },
      filter: { transportTypes: ['FLIGHT'], contentProviders: ['KIWI'], enableSelfTransfer: false, limit: 10, flightsApiLimit: 10 },
      // lower-case currency: the endpoint rejects 'EUR'; storeSearch: false - no search history at Kiwi
      options: { sortBy: 'PRICE', currency: 'eur', locale: 'en', partner: 'skypicker', storeSearch: false, searchStrategy: 'REDUCED' },
    })
    const result = data.onewayItineraries
    if (result.__typename === 'AppError') throw this.error(result.error ?? 'search failed')
    return (result.itineraries ?? []).flatMap((it) => toFare(it))
  }

  /** Kiwi's own id for the city ("City:prague_cz"), or null when it has no city by that name nearby. */
  private async cityId(city: TripCity): Promise<string | null> {
    const key = cityKey(city)
    const cached = this.cities.get(key)
    if (cached !== undefined) return cached
    const data = await this.graphQl<PlacesData>('UmbrellaPlacesQuery', PLACES_QUERY, {
      search: { term: city.name },
      filter: { onlyTypes: ['CITY'] },
      options: { locale: 'en' },
      first: 5,
    })
    if (data.places.__typename === 'AppError') throw this.error(data.places.error ?? 'place search failed')
    const match = (data.places.edges ?? [])
      .map((e) => e.node)
      .find(
        (n) =>
          n.country?.code === city.country &&
          n.gps !== undefined &&
          distanceKm(city, { lat: n.gps.lat, lon: n.gps.lng }) <= MAX_CITY_DISTANCE_KM,
      )
    const id = match?.id ?? null
    this.cities.set(key, id)
    return id
  }

  private async graphQl<T>(feature: string, query: string, variables: unknown): Promise<T> {
    const url = `${ENDPOINT}?featureName=${encodeURIComponent(feature)}`
    const body = await requestJson<GraphQl<T>>(this.name, this.http, url, { method: 'POST', body: { query, variables } })
    if (body.errors?.length) throw this.error(body.errors.map((e) => e.message ?? '?').join('; '))
    if (!body.data) throw this.error('no data in the answer')
    return body.data
  }

  private error(message: string): UpstreamError {
    return new UpstreamError(this.name, message)
  }
}

function toFare(it: Itinerary): Fare[] {
  const segments = it.sector.sectorSegments.map((s) => s.segment)
  const amount = Number(it.price.amount)
  if (it.__typename !== 'ItineraryOneWay' || segments.length === 0 || !Number.isFinite(amount)) return []
  const link = it.bookingOptions?.edges[0]?.node.bookingUrl
  return [
    {
      source: 'kiwi',
      mode: 'flight',
      price: { amount, currency: it.price.currency.code },
      departure: segments[0].source.localTime,
      arrival: segments[segments.length - 1].destination.localTime,
      transfers: segments.length - 1,
      carriers: [...new Set(segments.map((s) => s.carrier.name))],
      url: link ? new URL(link, SITE).toString() : SITE,
    },
  ]
}
