import { BusyError, RateLimiter, TtlCache } from './cache.js'
import type { FoodProvider, LunchKind, Place } from './enrichment/types.js'
import type { Coordinates } from './transit/types.js'

/**
 * Lunch on the way (D14h): the places to eat nearest to a point of the walk - "швидко й дешево" (fast food, the big
 * chains first) or "гарне кафе". Asked only when the traveller chooses one; one answer per ~100 m and kind is kept
 * in memory up to a month (places to eat change slowly, the source's quota is 5 000 a day - shared with the places
 * to see, so lunch gets at most 1 500 new lookups a day).
 */
export const LUNCH_KINDS = ['fast', 'cafe'] as const satisfies readonly LunchKind[]

/** The chains people mean by "fast and cheap": a known name nearby beats an unknown kebab next door. */
const CHAINS = /mc ?donald|burger king|\bkfc\b|subway|five guys|nordsee|vapiano|domino|pizza hut|bageterie|wienerwald|ditsch|backwerk/i
/** A chain this much farther than the nearest place still comes first. */
const CHAIN_DETOUR_M = 300
const SEARCH_RADIUS_M = 800
const SHOWN = 5

export class FoodService {
  private readonly cache: TtlCache<Place[]>
  private readonly inflight = new Map<string, Promise<Place[]>>()

  constructor(
    private readonly deps: {
      food: FoodProvider
      /** New (not cached) lookups for the whole server: a minute's burst and the day's share of the source's quota. */
      limiter?: RateLimiter
      daily?: RateLimiter
      now?: () => number
    },
  ) {
    this.cache = new TtlCache(30 * 24 * 3600_000, 2000, deps.now)
  }

  /** The places to eat nearest to the point, the best first; throws BusyError past the limit of new lookups. */
  async near(point: Coordinates, kind: LunchKind): Promise<{ places: Place[]; cached: boolean }> {
    const key = `${point.lat.toFixed(3)},${point.lon.toFixed(3)}|${kind}`
    const hit = this.cache.get(key)
    if (hit) return { places: hit, cached: true }
    const running = this.inflight.get(key)
    if (running) return { places: await running, cached: false }
    if ((this.deps.limiter && !this.deps.limiter.tryTake()) || (this.deps.daily && !this.deps.daily.tryTake())) {
      throw new BusyError('Too many new lookups right now')
    }
    // the point of the key (rounded), so that every ask of this key gets the same answer
    const at = { lat: Number(point.lat.toFixed(3)), lon: Number(point.lon.toFixed(3)) }
    const work = this.deps.food
      .food(at, SEARCH_RADIUS_M, kind)
      .then((found) => {
        const best = rankFood(found, kind).slice(0, SHOWN)
        // nothing there: asked again in an hour (a new place, or the source missed it), not kept for a month
        this.cache.set(key, best, best.length ? undefined : 3600_000)
        return best
      })
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, work)
    return { places: await work, cached: false }
  }
}

/** Nearest first; for fast food a big chain comes before an unknown place unless it is much farther. */
export function rankFood(places: Place[], kind: LunchKind): Place[] {
  const named = places.filter((p) => p.name.trim())
  const byDistance = [...named].sort((a, b) => a.distance - b.distance)
  if (kind !== 'fast' || byDistance.length === 0) return byDistance
  const nearest = byDistance[0].distance
  const chains = byDistance.filter((p) => CHAINS.test(p.name) && p.distance <= nearest + CHAIN_DETOUR_M)
  return [...chains, ...byDistance.filter((p) => !chains.includes(p))]
}
