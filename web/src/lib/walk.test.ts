import { describe, expect, it } from 'vitest'
import { metresBetween, walkBetween, walkOrder } from './walk'

// Praha: the main station, then places of the old town and the castle (real coordinates, rounded)
const station = { lat: 50.0833, lon: 14.4353 }
const p = (id: string, lat: number, lon: number) => ({ id, lat, lon })
const powderTower = p('powder', 50.0874, 14.4275)
const orloj = p('orloj', 50.087, 14.4207)
const bridge = p('bridge', 50.0865, 14.4114)
const castle = p('castle', 50.09, 14.4)

describe('a day on foot (D14f)', () => {
  it('measures a walk: a bit longer than the straight line, at a walking pace', () => {
    expect(Math.round(metresBetween(orloj, bridge))).toBeGreaterThan(640)
    expect(Math.round(metresBetween(orloj, bridge))).toBeLessThan(680)
    expect(walkBetween(orloj, bridge)).toEqual({ metres: 850, minutes: 11 })
    expect(walkBetween(orloj, orloj)).toEqual({ metres: 0, minutes: 1 })
  })

  it('orders the places as one walk from the start, never back and forth', () => {
    expect(walkOrder(station, [castle, orloj, bridge, powderTower]).map((x) => x.id)).toEqual(['powder', 'orloj', 'bridge', 'castle'])
    expect(walkOrder(station, [])).toEqual([])
  })

  it('untangles what the nearest-next rule gets wrong', () => {
    // from (0,0): A is nearest, then B on the other side, then all the way to C - 2-opt starts with B instead
    const start = { lat: 0, lon: 0 }
    const route = walkOrder(start, [p('A', 0, 0.001), p('B', 0, -0.0015), p('C', 0, 0.004)])
    expect(route.map((x) => x.id)).toEqual(['B', 'A', 'C'])
  })
})
