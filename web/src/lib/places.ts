import type { Place } from '../api/types'

/** Best place first: more famous (D14e), then the source's higher rating, then nearer the centre. */
export const bestFirst = (a: Place, b: Place): number =>
  (b.fame ?? 0) - (a.fame ?? 0) || b.rating - a.rating || a.distance - b.distance
