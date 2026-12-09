import type { Coordinates } from '../api/types'

/**
 * A day on foot (D14f): the places in the order of a walk, and how far it is from one to the next. Pure functions.
 * Distances are straight lines made longer by DETOUR - streets are never straight; the minutes are at WALK_KMH.
 */
const DETOUR = 1.3
const WALK_KMH = 4.5

/** Straight-line metres between two points (haversine). */
export function metresBetween(a: Coordinates, b: Coordinates): number {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

/** About how far on foot (metres, rounded to 50) and how long (minutes, at least 1). */
export function walkBetween(a: Coordinates, b: Coordinates): { metres: number; minutes: number } {
  const metres = Math.round((metresBetween(a, b) * DETOUR) / 50) * 50
  return { metres, minutes: Math.max(1, Math.round(metres / ((WALK_KMH * 1000) / 60))) }
}

const length = (start: Coordinates, route: Coordinates[]) =>
  route.reduce((sum, p, i) => sum + metresBetween(i === 0 ? start : route[i - 1], p), 0)

/**
 * The places in the order of a short walk from `start` (the station, the town centre): the nearest next each time,
 * then any two legs that cross are untangled (2-opt) - a handful of places, so this is instant and near the best.
 */
export function walkOrder<P extends Coordinates>(start: Coordinates, places: readonly P[]): P[] {
  const left = [...places]
  const route: P[] = []
  let at = start
  while (left.length > 0) {
    let best = 0
    left.forEach((p, i) => {
      if (metresBetween(at, p) < metresBetween(at, left[best])) best = i
    })
    at = left.splice(best, 1)[0]
    route.push(at as P)
  }
  for (let improved = true; improved; ) {
    improved = false
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const turned = [...route.slice(0, i), ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)]
        if (length(start, turned) + 0.5 < length(start, route)) {
          route.splice(0, route.length, ...turned)
          improved = true
        }
      }
    }
  }
  return route
}
