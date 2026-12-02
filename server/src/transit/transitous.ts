import {
  UpstreamError,
  type City,
  type Coordinates,
  type Journey,
  type JourneyEnd,
  type JourneyLeg,
  type JourneyPlanner,
  type JourneyQuery,
  type Locality,
  type LocalityResolver,
  type ReachableQuery,
  type ReachableStop,
  type Station,
  type TransitProvider,
} from './types.js'

/**
 * Transitous (https://transitous.org) - a free, community-run MOTIS instance for Europe.
 * Usage policy: https://transitous.org/api/ - open-source and non-commercial projects, a User-Agent with
 * name, version and contact, light use (one-to-all only on a user's action, cached), attribution in the UI.
 */

/** What the Deutschland-Ticket covers: everything except long-distance trains, coaches and planes. */
const REGIONAL_MODES = ['REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'BUS', 'TRAM', 'SUBWAY', 'FERRY']
const RAIL_MODES = new Set(['REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'RAIL', 'HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL'])
/** OSM place categories that make a municipality a town rather than a village. */
const TOWN_CATEGORIES = new Set(['city', 'town'])
/** What counts as a city for trip planning: a settlement (Transitous names capitals and big cities place_N). */
const SETTLEMENT = /^(city|town|village|place_\d+)$/
/** How far a city's main station may be from the point the city is known by. */
const STATION_KM = 15

type Area = { name: string; adminLevel: number }
type Match = {
  id: string
  name: string
  type: string
  category?: string
  country?: string
  lat: number
  lon: number
  areas?: Area[]
  modes?: string[]
}
type Place = { name: string; stopId?: string; lat: number; lon: number; arrival?: string; modes?: string[] }
type Reachable = { all?: { place: Place; duration: number; k: number }[] }
type PlanPlace = { name: string }
type PlanLeg = {
  mode: string
  startTime: string
  endTime: string
  agencyName?: string
  displayName?: string
  routeShortName?: string
  from: PlanPlace
  to: PlanPlace
}
type Itinerary = { duration: number; startTime: string; endTime: string; transfers: number; legs: PlanLeg[] }
/** Legs that are not a public-transport vehicle: walks to, between and from stops. */
const ON_FOOT = new Set(['WALK', 'BIKE', 'CAR', 'FLEX', 'ODM', 'RENTAL', 'CAR_PARKING', 'CAR_DROPOFF'])

export type TransitousOptions = {
  userAgent: string
  baseUrl?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

export class Transitous implements TransitProvider, LocalityResolver, JourneyPlanner {
  readonly name = 'transitous'
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: TransitousOptions) {
    this.baseUrl = options.baseUrl ?? 'https://api.transitous.org'
    this.timeoutMs = options.timeoutMs ?? 20_000
    this.fetchImpl = options.fetch ?? fetch
  }

  async findStations(text: string, limit: number): Promise<Station[]> {
    const found = await this.get<Match[]>('/api/v1/geocode', { text, type: 'STOP', numResults: String(limit) })
    // Of two stops with one name the railway station first: "Rīga" gave a coach stop of a Lithuanian operator
    // before Rīga's station (02.12.2026), and a search from there starts with a walk and a wait.
    const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
    const isRail = (m: Match) => (m.modes ?? []).some((mode) => RAIL_MODES.has(mode))
    const matches: Match[] = []
    for (const m of found) {
      if (matches.includes(m)) continue
      const station = isRail(m) ? undefined : found.find((x) => !matches.includes(x) && isRail(x) && norm(x.name) === norm(m.name))
      if (station) matches.push(station)
      matches.push(m)
    }
    return matches.map((m) => ({
      id: m.id,
      name: m.name,
      lat: m.lat,
      lon: m.lon,
      area: municipalityOf(m.areas)?.name,
      country: m.country,
    }))
  }

  async reachableStops(query: ReachableQuery): Promise<ReachableStop[]> {
    const body = await this.get<Reachable>('/api/v6/one-to-all', {
      one: `${query.origin.lat},${query.origin.lon}`,
      time: query.departure.toISOString(),
      maxTravelTime: String(query.maxMinutes),
      arriveBy: 'false',
      // every mode: no filter (MOTIS's default is all transit)
      ...(query.allModes ? {} : { transitModes: REGIONAL_MODES.join(',') }),
    })
    return (body.all ?? []).map(({ place, duration, k }) => ({
      id: place.stopId ?? `${place.lat},${place.lon}`,
      name: place.name,
      lat: place.lat,
      lon: place.lon,
      minutes: duration,
      vehicles: k,
      arrival: place.arrival ?? '',
      rail: (place.modes ?? []).some((m) => RAIL_MODES.has(m)),
    }))
  }

  async findCities(text: string, limit: number): Promise<City[]> {
    // more than asked: restaurants and hamlets of the same name are dropped below
    const matches = await this.get<Match[]>('/api/v1/geocode', { text, type: 'PLACE', numResults: String(limit * 3) })
    return matches
      .filter((m) => m.type === 'PLACE' && SETTLEMENT.test(m.category ?? '') && m.country)
      .slice(0, limit)
      .map((m) => ({
        id: m.id,
        name: m.name,
        country: (m.country as string).toUpperCase(),
        lat: m.lat,
        lon: m.lon,
        region: m.areas?.find((a) => a.adminLevel === 4 && a.name !== m.name)?.name,
      }))
  }

  /** Every mode (long-distance trains and coaches too), unlike reachableStops: a trip across Europe needs them. */
  async journeys(query: JourneyQuery): Promise<Journey[]> {
    const found = await this.plan(query.from, query.to, query)
    if (found.length > 0) return found
    // From some points Transitous finds nothing at all (seen 02.12.2026: Praha's Old Town Square - 0 journeys to
    // anywhere, while the main station has them): once more between the cities' main stations.
    // Best effort: the first answer was a valid "no journey", a failing second try must not turn it into an outage.
    try {
      const [from, to] = await Promise.all([this.mainStation(query.from), this.mainStation(query.to)])
      const moved = (p: Coordinates | null, from: Coordinates) => p !== null && kmBetween(p, from) > 0.1
      if (!moved(from, query.from) && !moved(to, query.to)) return []
      return await this.plan(from ?? query.from, to ?? query.to, query)
    } catch (err) {
      console.warn(`transitous: main-station retry failed: ${(err as Error).message}`)
      return []
    }
  }

  private async plan(from: Coordinates, to: Coordinates, query: JourneyQuery): Promise<Journey[]> {
    const body = await this.get<{ itineraries?: Itinerary[] }>('/api/v5/plan', {
      fromPlace: `${from.lat},${from.lon}`,
      toPlace: `${to.lat},${to.lon}`,
      time: query.departure.toISOString(),
      numItineraries: String(query.count),
      detailedTransfers: 'false',
    })
    return (body.itineraries ?? [])
      .map((it) => ({
        departure: it.startTime,
        arrival: it.endTime,
        minutes: Math.round(it.duration / 60),
        transfers: it.transfers,
        legs: it.legs.filter((l) => !ON_FOOT.has(l.mode)).map(toLeg),
      }))
      .filter((j) => j.legs.length > 0)
      .sort((a, b) => a.departure.localeCompare(b.departure))
  }

  /** The city's railway station that the name search puts first near its point (Praha → Praha hl.n.), or null. */
  private async mainStation(end: JourneyEnd): Promise<Coordinates | null> {
    if (!end.name) return null
    const near = await this.get<Match[]>('/api/v1/geocode', { text: end.name, type: 'STOP', place: `${end.lat},${end.lon}`, numResults: '5' })
    const station = near.find((m) => (m.modes ?? []).some((mode) => RAIL_MODES.has(mode)) && kmBetween(end, m) <= STATION_KM)
    return station ? { lat: station.lat, lon: station.lon } : null
  }

  async localityAt(point: Coordinates): Promise<Locality | null> {
    const near = await this.get<Match[]>('/api/v1/reverse-geocode', { place: `${point.lat},${point.lon}`, type: 'STOP' })
    const municipality = near.map((m) => municipalityOf(m.areas)).find(Boolean)
    if (!municipality) return null
    // no area of that name to match: its centre is fixed (Grand-Place)
    if (municipality === BRUSSELS) return { name: BRUSSELS.name, kind: 'city', center: BRUSSELS_CENTER }

    // The place itself in OSM: its category (town or village) and its centre.
    let places: Match[]
    try {
      places = await this.get<Match[]>('/api/v1/geocode', {
        text: municipality.name,
        type: 'PLACE',
        place: `${point.lat},${point.lon}`,
        numResults: '5',
      })
    } catch (err) {
      // A city that is its own district is a city anyway; only its centre is missing (the station stands in).
      if (municipality.adminLevel < 8) return { name: municipality.name, kind: 'city' }
      throw err
    }
    const same = places.filter(
      (p) =>
        p.name === municipality.name &&
        p.areas?.some((a) => a.name === municipality.name && a.adminLevel === municipality.adminLevel),
    )
    const settlement = same.find((p) => TOWN_CATEGORIES.has(p.category ?? '')) ?? same[0]
    const center =
      settlement && Number.isFinite(settlement.lat) && Number.isFinite(settlement.lon)
        ? { lat: settlement.lat, lon: settlement.lon }
        : undefined

    // A municipality on admin level 6 is a city that is its own district (Frankfurt, Kassel, Würzburg).
    if (municipality.adminLevel < 8) return { name: municipality.name, kind: 'city', center }
    // Big cities come as "place_N" (Gent, Leuven, Antwerpen: place_6, seen 02.12.2026) - towns, unless the same name
    // is also a village node (place_N is the boundary too).
    const isTown =
      same.some((p) => TOWN_CATEGORIES.has(p.category ?? '')) ||
      (!same.some((p) => p.category === 'village') && same.some((p) => /^place_\d+$/.test(p.category ?? '')))
    return { name: municipality.name, kind: isTown ? 'town' : 'village', center }
  }

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(path, this.baseUrl)
    url.search = new URLSearchParams(params).toString()
    let res: Response
    try {
      res = await this.fetchImpl(url, {
        headers: { 'User-Agent': this.options.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (err) {
      throw new UpstreamError(this.name, `${path} failed: ${(err as Error).message}`)
    }
    if (!res.ok) throw new UpstreamError(this.name, `${path} answered HTTP ${res.status}`)
    try {
      return (await res.json()) as T
    } catch {
      throw new UpstreamError(this.name, `${path} answered something that is not JSON`)
    }
  }
}

function kmBetween(a: Coordinates, b: Coordinates): number {
  const rad = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

function toLeg(l: PlanLeg): JourneyLeg {
  return {
    mode: l.mode,
    line: l.displayName || l.routeShortName || undefined,
    operator: l.agencyName || undefined,
    from: l.from.name,
    to: l.to.name,
    departure: l.startTime,
    arrival: l.endTime,
  }
}

/**
 * The municipality from OSM admin areas: level 8 (Gemeinde/Stadt) when present; otherwise a level-6 area
 * that is not a district (Landkreis, Main-Kinzig-Kreis, ...) - that is a city which is its own district.
 */
export function municipalityOf(areas: Area[] | undefined): Area | null {
  if (!areas) return null
  // Brussels: its 19 communes (Schaerbeek, Ixelles, ...) are one city for a traveller - the capital region on level 4
  if (areas.some((a) => a.adminLevel === 4 && BRUSSELS_REGION.test(a.name))) return BRUSSELS
  const level8 = areas.find((a) => a.adminLevel === 8)
  if (level8) return level8
  const level6 = areas.find((a) => a.adminLevel === 6)
  // Czechia, Slovakia, Poland: level 6 is a district of the city ("okres Bratislava I", "SO Praha 2") - the city is
  // the nearest area above it that is neither a district nor a region ("Bratislava" on 5, "Praha" on 4). Seen from
  // Wien on 02.12.2026 ("okres Bratislava IV" in the list).
  if (level6 && CITY_DISTRICT.test(level6.name)) {
    return (
      areas
        .filter((a) => a.adminLevel >= 4 && a.adminLevel < 6 && !CITY_DISTRICT.test(a.name) && !REGION.test(a.name))
        .sort((a, b) => b.adminLevel - a.adminLevel)[0] ?? null
    )
  }
  if (level6 && !/kreis/i.test(level6.name)) return level6
  // Latvia: no level 8 or 6 - a town is level 7 inside its municipality ("Sigulda" in "Siguldas novads"), a state
  // city is level 5 ("Rīga", "Jelgava", "Jūrmala"); a "novads" (municipality) or a "pagasts" (rural parish, also on
  // level 7) is not a town.
  if (areas.some((a) => a.adminLevel === 2 && a.name === 'Latvija')) {
    return (
      areas.find((a) => a.adminLevel === 7 && !/pagasts$/i.test(a.name)) ??
      areas.find((a) => a.adminLevel === 5 && !/novads$/i.test(a.name)) ??
      null
    )
  }
  return null
}

const CITY_DISTRICT = /^(okres|obvod|so|powiat|městská část|mestská časť)\s/i
const BRUSSELS_REGION = /Bruxelles-Capitale|Brussels Hoofdstedelijk/i
const BRUSSELS: Area = { name: 'Bruxelles - Brussel', adminLevel: 4 }
const BRUSSELS_CENTER = { lat: 50.8467, lon: 4.3525 }
const REGION = /\b(kraj|województwo|voivodeship)\b/i
