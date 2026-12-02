import { describe, expect, it } from 'vitest'
import type { Fare, TripAnswer } from '../api/types'
import { chosenFare, fareKey, NO_CHOICES, tripBudget } from './budget'

const fare = (source: string, mode: Fare['mode'], amount: number, currency = 'EUR'): Fare => ({
  source,
  mode,
  price: { amount, currency },
  departure: '2026-12-12T08:00:00+01:00',
  arrival: '2026-12-12T12:00:00+01:00',
  transfers: 0,
  carriers: [source],
  url: 'https://example.org',
})

const city = (id: string) => ({ id, name: id, country: 'CZ', lat: 0, lon: 0 })
const day = (date: string, c: string) => ({ date, city: c, places: [], tip: '' })

// Fulda → Praha (2 nights) → Wien (1) → Fulda: 3 legs, 4 days
const trip: TripAnswer = {
  legs: [
    { from: city('fulda'), to: city('praha'), date: '2026-12-12', journeys: [], fares: [fare('flixbus', 'bus', 35.87), fare('kiwi', 'flight', 120)] },
    { from: city('praha'), to: city('wien'), date: '2026-12-14', journeys: [], fares: [fare('regiojet', 'train', 12.9), fare('flixbus', 'bus', 15.88)] },
    { from: city('wien'), to: city('fulda'), date: '2026-12-15', journeys: [], fares: [] },
  ],
  stops: [
    { city: city('praha'), arrive: '2026-12-12', leave: '2026-12-14', nights: 2, stays: [], links: [], places: [] },
    { city: city('wien'), arrive: '2026-12-14', leave: '2026-12-15', nights: 1, stays: [], links: [], places: [] },
  ],
  plan: { days: [day('2026-12-12', 'praha'), day('2026-12-13', 'praha'), day('2026-12-14', 'wien'), day('2026-12-15', 'wien')], line: '' },
  by: 'rules',
  ai: { status: 'disabled', problems: [] },
}

describe('tripBudget', () => {
  it('counts the cheapest fare of each leg until one is chosen, and says what has no price', () => {
    const b = tripBudget(trip, NO_CHOICES, 1)
    expect(b.tickets).toBe(48.77) // 35.87 + 12.90
    expect(b.legsWithoutPrice).toEqual([2])
    expect(b.citiesWithoutPrice).toEqual(['praha', 'wien'])
    expect(b.total).toBe(48.77)
  })

  it('adds the chosen fares for every traveller, the nights and the spending a day', () => {
    const b = tripBudget(trip, { fares: { 0: fareKey(trip.legs[0].fares[1]) }, nightly: { praha: 25, wien: 30.5 }, daily: 20 }, 2)
    expect(b.tickets).toBe((120 + 12.9) * 2)
    expect(b.sleep).toBe(25 * 2 + 30.5)
    expect(b.spending).toBe(20 * 4 * 2)
    expect(b.total).toBe(265.8 + 80.5 + 160)
    expect(b.citiesWithoutPrice).toEqual([])
  })

  it('ignores a price that is not a number, and a fare that is gone', () => {
    const b = tripBudget(trip, { fares: { 1: 'gone|train|x|1' }, nightly: { praha: Number.NaN, wien: -5 }, daily: -10 }, 1)
    expect(b.tickets).toBe(48.77)
    expect(b.citiesWithoutPrice).toEqual(['praha', 'wien'])
    expect(b.spending).toBe(0)
  })
})

describe('chosenFare', () => {
  it('never counts a price in another currency', () => {
    const leg = { ...trip.legs[0], fares: [fare('kiwi', 'flight', 10, 'PLN'), fare('flixbus', 'bus', 35.87)] }
    expect(chosenFare(leg)?.source).toBe('flixbus')
  })
})
