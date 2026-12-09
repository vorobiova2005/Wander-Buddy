import type { Place, PlaceCategory } from '../api/types'
import { bestFirst } from './places'

/**
 * What the traveller likes (D14e): the places of these kinds come first - the most famous of them first. None chosen
 * - every kind, the most famous first. Pure functions; the choice travels in the search link and the trip request.
 */
export const INTERESTS = ['architecture', 'museum', 'historic', 'nature', 'culture'] as const satisfies readonly PlaceCategory[]
export type Interest = (typeof INTERESTS)[number]

/** "museum,nature" (a link, a stored choice) → the known interests, in the app's order; anything else is dropped. */
export function readInterests(raw: unknown): Interest[] {
  const given = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : []
  return INTERESTS.filter((i) => given.includes(i))
}

export const likes = (p: Place, interests: readonly Interest[]): boolean =>
  interests.length === 0 || (interests as readonly string[]).includes(p.category)

/** Places to see (no cafés), the liked kinds first, each part best first (famous, rating, near). */
export function sightsByInterest(places: Place[], interests: readonly Interest[]): Place[] {
  const sights = places.filter((p) => p.category !== 'food').sort(bestFirst)
  return [...sights.filter((p) => likes(p, interests)), ...sights.filter((p) => !likes(p, interests))]
}

/** One interest on or off. */
export function toggleInterest(interests: readonly Interest[], i: Interest): Interest[] {
  return interests.includes(i) ? interests.filter((x) => x !== i) : INTERESTS.filter((x) => x === i || interests.includes(x))
}
