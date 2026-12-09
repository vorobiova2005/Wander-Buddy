import type { Place, TripAnswer } from '../api/types'
import type { BudgetChoices } from './budget'

/**
 * The places of a trip's day as the traveller wants them (D14d, "Більше / Менше місць"): the plan's places until
 * the traveller changes the day; then their list, kept with the other choices in the browser. Pure functions.
 */

const placesOfCity = (trip: TripAnswer, cityId: string): Place[] => trip.stops.find((s) => s.city.id === cityId)?.places ?? []

/** The day's place ids: the traveller's list if they changed the day, else the plan's. */
export function dayPlaces(trip: TripAnswer, choices: BudgetChoices, date: string): string[] {
  return choices.days?.[date] ?? trip.plan.days.find((d) => d.date === date)?.places ?? []
}

/**
 * The next place to add: the first of the day's city not on any day yet - the server gives them best first for this
 * traveller (the most famous, the liked kinds first, D14e); cafés are not places to see.
 */
export function nextPlace(trip: TripAnswer, choices: BudgetChoices, date: string): Place | undefined {
  const day = trip.plan.days.find((d) => d.date === date)
  if (!day) return undefined
  const used = new Set(trip.plan.days.flatMap((d) => dayPlaces(trip, choices, d.date)))
  return placesOfCity(trip, day.city).find((p) => p.category !== 'food' && !used.has(p.id))
}

/** One more place on the day (the best one left); the same choices when none is left. */
export function morePlaces(trip: TripAnswer, choices: BudgetChoices, date: string): BudgetChoices {
  const next = nextPlace(trip, choices, date)
  if (!next) return choices
  return { ...choices, days: { ...choices.days, [date]: [...dayPlaces(trip, choices, date), next.id] } }
}

/** One place fewer: the one added last - the least famous of the day - goes (it is free for another day again). */
export function fewerPlaces(trip: TripAnswer, choices: BudgetChoices, date: string): BudgetChoices {
  const places = dayPlaces(trip, choices, date)
  if (places.length === 0) return choices
  return { ...choices, days: { ...choices.days, [date]: places.slice(0, -1) } }
}

const setDay = (choices: BudgetChoices, date: string, ids: string[]): BudgetChoices => ({ ...choices, days: { ...choices.days, [date]: ids } })

/** The places of the day's city on no day yet, best first: what can be added or put instead (D14g). */
export function sparePlaces(trip: TripAnswer, choices: BudgetChoices, date: string): Place[] {
  const day = trip.plan.days.find((d) => d.date === date)
  if (!day) return []
  const used = new Set(trip.plan.days.flatMap((d) => dayPlaces(trip, choices, d.date)))
  return placesOfCity(trip, day.city).filter((p) => p.category !== 'food' && !used.has(p.id))
}

/** This place off the day: the day gets shorter (the place is free for another day again). */
export function removePlace(trip: TripAnswer, choices: BudgetChoices, date: string, id: string): BudgetChoices {
  const ids = dayPlaces(trip, choices, date)
  return ids.includes(id) ? setDay(choices, date, ids.filter((x) => x !== id)) : choices
}

/** Another place instead of this one, in its spot: the best one left; the same choices when none is left. */
export function replacePlace(trip: TripAnswer, choices: BudgetChoices, date: string, id: string): BudgetChoices {
  const ids = dayPlaces(trip, choices, date)
  const other = sparePlaces(trip, choices, date)[0]
  if (!ids.includes(id) || !other) return choices
  return setDay(choices, date, ids.map((x) => (x === id ? other.id : x)))
}

/** A place of the spare ones on the day. */
export function addPlace(trip: TripAnswer, choices: BudgetChoices, date: string, id: string): BudgetChoices {
  if (!sparePlaces(trip, choices, date).some((p) => p.id === id)) return choices
  return setDay(choices, date, [...dayPlaces(trip, choices, date), id])
}

/** The changed days that still fit this trip: its dates, its cities' places - a day of another trip is dropped. */
export function daysFor(trip: TripAnswer, days: Record<string, string[]> | undefined): Record<string, string[]> {
  const kept: Record<string, string[]> = {}
  for (const [date, ids] of Object.entries(days ?? {})) {
    const day = trip.plan.days.find((d) => d.date === date)
    if (!day) continue
    const own = new Set(placesOfCity(trip, day.city).map((p) => p.id))
    if (ids.every((id) => own.has(id))) kept[date] = ids
  }
  return kept
}
