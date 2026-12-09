import { useEffect, useState, useSyncExternalStore } from 'react'
import { api } from '../api/client'
import type { Coordinates, Destination, Place, Quest } from '../api/types'
import { isFoodStep } from './quest'

/**
 * Lunch on the way (D14h): "швидко й дешево" (fast food, the big chains first), "гарне кафе", or "не треба"; null -
 * the plan's own lunch. One choice for the weekend quests and Travel Europe, kept in this browser.
 */
export type Lunch = 'fast' | 'cafe' | 'none'
export const LUNCHES: Lunch[] = ['fast', 'cafe', 'none']
const KEY = 'wb.lunch'

export function readLunch(): Lunch | null {
  try {
    const v = localStorage.getItem(KEY)
    return LUNCHES.includes(v as Lunch) ? (v as Lunch) : null
  } catch {
    return null
  }
}

const subscribe = (changed: () => void) => {
  window.addEventListener('wb-lunch', changed)
  window.addEventListener('storage', changed) // another tab
  return () => {
    window.removeEventListener('wb-lunch', changed)
    window.removeEventListener('storage', changed)
  }
}

/** The choice and its setter; null clears it (the plan's lunch again). Every screen with it sees a change. */
export function useLunch(): [Lunch | null, (l: Lunch | null) => void] {
  // the server renders without localStorage: no choice there
  const lunch = useSyncExternalStore(subscribe, readLunch, () => null)
  const set = (l: Lunch | null) => {
    try {
      if (l) localStorage.setItem(KEY, l)
      else localStorage.removeItem(KEY)
    } catch {
      // not kept - nothing changes
    }
    window.dispatchEvent(new Event('wb-lunch'))
  }
  return [lunch, set]
}

const found = new Map<string, Promise<Place[] | null>>()

/**
 * The places to eat nearest to a point, best first (the server's ranking); asked once per point and kind a visit.
 * `failed` - the server was busy or the source did not answer: not "nothing nearby", so no note about the town.
 */
export function useFoodNear(point: Coordinates | null, kind: Lunch | null): { places: Place[]; loading: boolean; failed: boolean } {
  const want = point && (kind === 'fast' || kind === 'cafe') ? `${point.lat.toFixed(3)},${point.lon.toFixed(3)}|${kind}` : null
  const [state, setState] = useState<{ key: string | null; places: Place[] | null }>({ key: null, places: [] })
  useEffect(() => {
    if (!want || !point) return
    let live = true
    if (!found.has(want)) {
      const asked = api.food(point, kind as 'fast' | 'cafe').catch(() => null)
      found.set(want, asked)
      asked.then((p) => (p === null || p.length === 0) && found.delete(want)) // nothing, or a failure: asked again next time
    }
    found.get(want)!.then((places) => live && setState({ key: want, places }))
    return () => {
      live = false
    }
    // `want` describes the point and the kind
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want])
  if (!want) return { places: [], loading: false, failed: false }
  if (state.key !== want) return { places: [], loading: true, failed: false }
  return { places: state.places ?? [], loading: false, failed: state.places === null }
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/** The lunch step: of the steps with food (a morning coffee, a lunch) the one nearest to 13:00; -1 - none. */
export function lunchIndex(quest: Quest, places: Place[]): number {
  let best = -1
  quest.steps.forEach((s, i) => {
    if (!isFoodStep(s, places)) return
    if (best < 0 || Math.abs(minutesOf(s.time) - 780) < Math.abs(minutesOf(quest.steps[best].time) - 780)) best = i
  })
  return best
}

/** Where the walk is at lunch: between the place before the lunch step and the one after it (the station at first). */
export function lunchPoint(quest: Quest, city: Destination): Coordinates | null {
  const i = lunchIndex(quest, city.places)
  if (i < 0) return null
  const placeAt = (j: number) => {
    const id = quest.steps[j]?.placeId
    return id ? city.places.find((p) => p.id === id && p.category !== 'food') : undefined
  }
  let before: Coordinates | undefined
  for (let j = i - 1; j >= 0 && !before; j--) before = placeAt(j)
  let after: Coordinates | undefined
  for (let j = i + 1; j < quest.steps.length && !after; j++) after = placeAt(j)
  const a = before ?? city.station
  const b = after ?? a
  return { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 }
}

/**
 * The quest with the lunch the traveller chose, in its one lunch step (a morning coffee stays): "не треба" - no
 * lunch step; a place found - it in the lunch step, with its own words and its position; nothing found yet - as it is.
 */
export function withLunch<Q extends Quest>(quest: Q, city: Destination, lunch: Lunch | null, place: Place | undefined, text: string): Q {
  const i = lunchIndex(quest, city.places)
  if (i < 0 || !lunch) return quest
  if (lunch === 'none') return { ...quest, steps: quest.steps.filter((_, j) => j !== i) }
  if (!place) return quest
  const steps = [...quest.steps]
  steps[i] = { ...steps[i], title: place.name, placeId: place.id, description: text, food: { lat: place.lat, lon: place.lon } }
  return { ...quest, steps }
}
