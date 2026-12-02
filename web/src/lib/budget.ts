import type { Fare, TripAnswer, TripLeg } from '../api/types'

/**
 * The trip's budget - rules of our own, pure functions (tests in budget.test.ts). Tickets: the fare the traveller
 * chose on each leg (the cheapest one until they choose), times the travellers. Sleep: the price per night they typed
 * after looking at Booking or Airbnb (for the whole room or beds, as the site shows it), times the nights. Spending:
 * an amount a day per traveller, if they want one. Euro only - the price sources answer in euro.
 */
export type BudgetChoices = {
  /** Leg index → the chosen fare's key (fareKey); no entry = the cheapest. */
  fares: Record<number, string>
  /** City id → price per night, €. */
  nightly: Record<string, number>
  /** € a day per traveller (food, local transport, tickets to sights); 0 = not counted. */
  daily: number
}

export type Budget = {
  tickets: number
  sleep: number
  spending: number
  total: number
  /** Legs with no price at all (no source knows them): the total is without them. */
  legsWithoutPrice: number[]
  /** Cities whose price per night is not typed in yet. */
  citiesWithoutPrice: string[]
}

export const NO_CHOICES: BudgetChoices = { fares: {}, nightly: {}, daily: 0 }

/** A fare's identity across renders: the same source, mode, time and price. */
export const fareKey = (f: Fare) => `${f.source}|${f.mode}|${f.departure}|${f.price.amount}`

const inEuro = (f: Fare) => f.price.currency === 'EUR'

/** The fare a leg counts with: the chosen one if it is still offered, otherwise the cheapest in euro. */
export function chosenFare(leg: TripLeg, key?: string): Fare | undefined {
  const euro = leg.fares.filter(inEuro)
  return euro.find((f) => fareKey(f) === key) ?? euro.reduce<Fare | undefined>((min, f) => (!min || f.price.amount < min.price.amount ? f : min), undefined)
}

/** Days of the trip: from the first journey to the last day, both counted. */
export function tripDayCount(trip: TripAnswer): number {
  return trip.plan.days.length
}

const cents = (n: number) => Math.round(n * 100) / 100

export function tripBudget(trip: TripAnswer, choices: BudgetChoices, guests: number): Budget {
  const legsWithoutPrice: number[] = []
  let tickets = 0
  trip.legs.forEach((leg, i) => {
    const fare = chosenFare(leg, choices.fares[i])
    if (fare) tickets += fare.price.amount * guests
    else legsWithoutPrice.push(i)
  })
  const citiesWithoutPrice: string[] = []
  let sleep = 0
  for (const stop of trip.stops) {
    const night = choices.nightly[stop.city.id]
    // a city the trip comes back to has one price per night (and is named once when it has none)
    if (night !== undefined && Number.isFinite(night) && night >= 0) sleep += night * stop.nights
    else if (!citiesWithoutPrice.includes(stop.city.id)) citiesWithoutPrice.push(stop.city.id)
  }
  const spending = Math.max(0, choices.daily) * tripDayCount(trip) * guests
  return {
    tickets: cents(tickets),
    sleep: cents(sleep),
    spending: cents(spending),
    total: cents(tickets + sleep + spending),
    legsWithoutPrice,
    citiesWithoutPrice,
  }
}
