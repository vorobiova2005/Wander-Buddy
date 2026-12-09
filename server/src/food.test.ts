import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { RateLimiter } from './cache.js'
import { OpenTripMap } from './enrichment/opentripmap.js'
import type { FoodProvider, Place } from './enrichment/types.js'
import { FoodService, rankFood } from './food.js'

const food = (id: string, name: string, distance: number): Place => ({ id, name, category: 'food', rating: 1, distance, lat: 50.087, lon: 14.42 })
// Shape of the real answer near the Old Town Square, Prague (09.12.2026, kinds=fast_food)
const prague = [food('otm:1', 'Trdelnik', 74), food('otm:2', 'Kebab Gyros Pizza', 75), food('otm:3', 'KFC', 201), food('otm:4', 'Burrito Loco', 301), food('otm:5', "McDonald's", 700)]

describe('lunch on the way (D14h)', () => {
  it('puts a big chain first for "fast and cheap", unless it is much farther; a café - the nearest', () => {
    expect(rankFood(prague, 'fast').map((p) => p.name)).toEqual(['KFC', 'Trdelnik', 'Kebab Gyros Pizza', 'Burrito Loco', "McDonald's"])
    expect(rankFood(prague, 'cafe').map((p) => p.name)).toEqual(['Trdelnik', 'Kebab Gyros Pizza', 'KFC', 'Burrito Loco', "McDonald's"])
    expect(rankFood([], 'fast')).toEqual([])
  })

  it('asks the source once per ~100 m and kind, and is busy past its limit of new lookups', async () => {
    const source: FoodProvider = { name: 'fake', food: vi.fn(async () => prague) }
    const svc = new FoodService({ food: source, limiter: new RateLimiter(2, 60_000) })
    const a = await svc.near({ lat: 50.08701, lon: 14.42079 }, 'fast')
    const b = await svc.near({ lat: 50.08704, lon: 14.42081 }, 'fast') // the same 100 m
    expect([a.cached, b.cached]).toEqual([false, true])
    expect(source.food).toHaveBeenCalledTimes(1)
    expect(vi.mocked(source.food).mock.calls[0][0]).toEqual({ lat: 50.087, lon: 14.421 })
    expect(a.places[0].name).toBe('KFC')
    await svc.near({ lat: 50.087, lon: 14.421 }, 'cafe') // another kind - another lookup
    await expect(svc.near({ lat: 48.2, lon: 16.37 }, 'cafe')).rejects.toThrow(/Too many/)
  })

  it('keeps to its share of the day, and asks again in an hour where nothing was found', async () => {
    let clock = 0
    const source: FoodProvider = { name: 'fake', food: vi.fn(async () => []) }
    const svc = new FoodService({ food: source, daily: new RateLimiter(2, 24 * 3600_000, () => clock), now: () => clock })
    expect((await svc.near({ lat: 50, lon: 9 }, 'cafe')).places).toEqual([])
    await svc.near({ lat: 50, lon: 9 }, 'cafe') // kept for now
    expect(source.food).toHaveBeenCalledTimes(1)
    clock += 61 * 60_000
    await svc.near({ lat: 50, lon: 9 }, 'cafe') // an hour later: asked again
    expect(source.food).toHaveBeenCalledTimes(2)
    await expect(svc.near({ lat: 51, lon: 9 }, 'cafe')).rejects.toThrow(/Too many/) // the day's share is spent
  })

  it('reads fast food and cafés from OpenTripMap in one call', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify([
        { xid: 'N1', name: 'KFC', kinds: 'foods,fast_food', rate: 1, dist: 201.4, point: { lat: 50.0868, lon: 14.4221 } },
        { xid: 'N2', name: '', kinds: 'foods,fast_food', rate: 0, dist: 20, point: { lat: 50.087, lon: 14.42 } },
      ])),
    )
    const otm = new OpenTripMap({ apiKey: 'k', userAgent: 'T', fetch: f as unknown as typeof fetch, minIntervalMs: 0 })
    const found = await otm.food({ lat: 50.087, lon: 14.4208 }, 800, 'fast')
    expect(found).toEqual([{ id: 'otm:N1', name: 'KFC', category: 'food', rating: 1, distance: 201, lat: 50.0868, lon: 14.4221 }])
    const url = new URL(String((f.mock.calls[0] as unknown[])[0]))
    expect(url.searchParams.get('kinds')).toBe('fast_food')
    await otm.food({ lat: 50.087, lon: 14.4208 }, 800, 'cafe')
    expect(new URL(String((f.mock.calls[1] as unknown[])[0])).searchParams.get('kinds')).toBe('cafes')
  })

  it('answers GET /api/food and refuses a bad point or kind', async () => {
    const app = createApp({ food: { near: async () => ({ places: prague.slice(0, 2), cached: false }) } })
    const ok = await app.request('/api/food?lat=50.087&lon=14.4208&kind=fast')
    expect(ok.status).toBe(200)
    expect((await ok.json()).places.map((p: Place) => p.name)).toEqual(['Trdelnik', 'Kebab Gyros Pizza'])
    expect((await app.request('/api/food?lat=&lon=14.42&kind=fast')).status).toBe(400)
    expect((await app.request('/api/food?lat=50&lon=14&kind=pizza')).status).toBe(400)
  })
})
