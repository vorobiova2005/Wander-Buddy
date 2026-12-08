import type { Fare, Stay, TripAnswer, TripLeg, TripStop } from '../api/types'

/**
 * The trip's budget - rules of our own, pure functions (tests in budget.test.ts). Tickets: the fare the traveller
 * chose on each leg (the cheapest one until they choose), times the travellers. Sleep: the price per night of the
 * offer they picked or typed (the whole party: a room or beds), else the cheapest live offer, times the nights. Spending:
 * an amount a day per traveller, if they want one. Euro only - the price sources answer in euro.
 */
export type BudgetChoices = {
  /** Leg index → the chosen fare's key (fareKey); no entry = the cheapest. */
  fares: Record<number, string>
  /** City id → the price per night the traveller typed, €. Wins over an offer. */
  nightly: Record<string, number>
  /** City id → the id of the live offer picked ("Обрати"); its price comes from the trip's current offers. */
  stays: Record<string, string>
  /** Date → the day's place ids, when the traveller changed the day ("Більше / Менше місць", lib/days.ts). */
  days?: Record<string, string[]>
  /** € a day per traveller (food, local transport, tickets to sights); 0 = not counted. */
  daily: number
}

export type Budget = {
  tickets: number
  sleep: number
  spending: number
  total: number
  /** The total split evenly between the travellers (the room and beds shared). */
  perPerson: number
  /** Legs with no price at all (no source knows them): the total is without them. */
  legsWithoutPrice: number[]
  /** Cities whose price per night is not typed in yet. */
  citiesWithoutPrice: string[]
}

export const NO_CHOICES: BudgetChoices = { fares: {}, nightly: {}, stays: {}, daily: 0 }

/** A fare's identity across renders: the same source, mode, time and price. */
export const fareKey = (f: Fare) => `${f.source}|${f.mode}|${f.departure}|${f.price.amount}`

const inEuro = (f: Fare) => f.price.currency === 'EUR'

/** The fare a leg counts with: the chosen one if it is still offered, otherwise the cheapest in euro. */
export function chosenFare(leg: TripLeg, key?: string): Fare | undefined {
  const euro = leg.fares.filter(inEuro)
  return euro.find((f) => fareKey(f) === key) ?? euro.reduce<Fare | undefined>((min, f) => (!min || f.price.amount < min.price.amount ? f : min), undefined)
}

/** The cheapest live offer in euro for a city's nights (Hostelworld, LiteAPI), if any source had one. */
export function cheapestOffer(stop: TripStop): Stay | undefined {
  return (stop.offers ?? []).reduce<Stay | undefined>(
    (min, s) => (s.pricePerNight?.currency === 'EUR' && (!min || s.pricePerNight.amount < (min.pricePerNight?.amount ?? Infinity)) ? s : min),
    undefined,
  )
}

/**
 * The price per night a city counts with: the one the traveller typed; else the offer they picked, at its price in
 * this trip's offers (a new party or new dates re-price it; a picked offer that is gone falls back); else the cheapest
 * live offer (like the cheapest fare of a leg). `offer` - the offer counted, for "У бюджеті". None - "without a price".
 */
export function nightlyPrice(stop: TripStop, choices: BudgetChoices): { amount: number; typed: boolean; offer?: Stay } | undefined {
  const typed = choices.nightly[stop.city.id]
  if (typed !== undefined && Number.isFinite(typed) && typed >= 0) return { amount: typed, typed: true }
  const picked = choices.stays[stop.city.id]
  const euro = (s: Stay) => s.pricePerNight?.currency === 'EUR'
  const offer = (stop.offers ?? []).find((s) => s.id === picked && euro(s)) ?? cheapestOffer(stop)
  return offer?.pricePerNight ? { amount: offer.pricePerNight.amount, typed: false, offer } : undefined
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
    const night = nightlyPrice(stop, choices)
    // a city the trip comes back to has one price per night (and is named once when it has none)
    if (night !== undefined) sleep += night.amount * stop.nights
    else if (!citiesWithoutPrice.includes(stop.city.id)) citiesWithoutPrice.push(stop.city.id)
  }
  const spending = Math.max(0, choices.daily) * tripDayCount(trip) * guests
  return {
    tickets: cents(tickets),
    sleep: cents(sleep),
    spending: cents(spending),
    total: cents(tickets + sleep + spending),
    // the room is shared: the whole trip split evenly between the travellers
    perPerson: cents((tickets + sleep + spending) / Math.max(1, guests)),
    legsWithoutPrice,
    citiesWithoutPrice,
  }
}
