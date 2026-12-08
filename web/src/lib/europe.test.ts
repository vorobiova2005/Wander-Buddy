import { describe, expect, it } from 'vitest'
import { cities, europeTrip } from '../test/fixtures'
import { choicesFor, daysOf, maxNights, parseSaved, toRequest, toSuggest, withSuggestion } from './europe'

const today = '2026-12-02'

describe('parseSaved', () => {
  it('gives a fresh form for nothing, garbage or another shape - never a crash', () => {
    for (const raw of [null, '', 'not json', '[]', '{"draft":{}}', '{"draft":{"stops":[{"nights":9}]}}', '{"draft":{"stops":"x"}}']) {
      const { draft, choices } = parseSaved(raw, today)
      expect(draft.stops).toHaveLength(1)
      expect(draft.start).toBe('2026-12-09')
      expect(choices).toEqual({ fares: {}, nightly: {}, stays: {}, daily: 0 })
    }
  })

  it('keeps a good draft, gives old stops an id, moves a past start, drops broken prices', () => {
    const raw = JSON.stringify({
      draft: { home: cities.fulda, stops: [{ city: cities.praha, nights: 2 }, { city: { name: 'x' }, nights: 1 }], start: '2026-11-01', returnHome: false, guests: 2 },
      choices: { fares: { 0: 'flixbus|bus|t|35.87' }, nightly: { praha: 25, wien: 'a lot', x: -1 }, stays: { wien: 'hostelworld:1', praha: 7 }, daily: 'many' },
    })
    const { draft, choices } = parseSaved(raw, today)
    expect(draft.home?.name).toBe('Fulda')
    expect(draft.stops.map((s) => s.city?.name ?? null)).toEqual(['Praha', null])
    expect(draft.stops.every((s) => s.id.length > 0)).toBe(true)
    expect(draft.start).toBe('2026-12-09')
    expect(draft).toMatchObject({ returnHome: false, guests: 2 })
    expect(choices).toEqual({ fares: { 0: 'flixbus|bus|t|35.87' }, nightly: { praha: 25 }, stays: { wien: 'hostelworld:1' }, daily: 0 })
  })
})

describe('suggest a route', () => {
  it('starts from the default: 2 days, 1 country, one empty stop of 1 night', () => {
    const { draft } = parseSaved(null, today)
    expect(draft).toMatchObject({ days: 2, countries: [], countryCount: 1 })
    expect(draft.stops.map((s) => s.nights)).toEqual([1])
    expect(toSuggest(draft)).toBeNull() // no start yet
  })

  it('sends the stops as they are and puts the suggestion into the form', () => {
    const { draft } = parseSaved(null, today)
    const d = { ...draft, home: cities.fulda, days: 5, countries: ['CZ'], stops: [{ id: 'a', city: cities.wien, nights: 2 }, { id: 'b', city: null, nights: 1 }] }
    expect(toSuggest(d)?.stops).toEqual([{ city: cities.wien, nights: 2 }, { city: null, nights: 1 }])
    const next = withSuggestion(d, { stops: [{ city: cities.praha, nights: 2, kept: false }, { city: cities.wien, nights: 2, kept: true }], days: 5, countries: ['CZ', 'AT'], tooFar: [], dropped: [], shortened: false, available: [] })
    expect(next.stops.map((s) => `${s.city?.name}:${s.nights}`)).toEqual(['Praha:2', 'Wien:2'])
    expect(new Set(next.stops.map((s) => s.id)).size).toBe(2)
    // nothing in reach: the form stays as it was
    expect(withSuggestion(d, { stops: [], days: 5, countries: [], tooFar: ['PT'], dropped: [], shortened: false, available: [] })).toBe(d)
  })

  it('the days follow the nights set by hand', () => {
    expect(daysOf([{ id: 'a', city: null, nights: 2 }, { id: 'b', city: null, nights: 3 }])).toBe(6)
  })

  it('reads the wishes back from the browser, broken ones as the default', () => {
    const raw = JSON.stringify({ draft: { stops: [{ nights: 1 }], days: 99, countries: ['CZ', 'x', 7], countryCount: 2 } })
    expect(parseSaved(raw, today).draft).toMatchObject({ days: 2, countries: ['CZ'], countryCount: 2 })
    // a draft from before the days field: its nights tell the days
    const old = JSON.stringify({ draft: { stops: [{ nights: 2 }, { nights: 3 }] } })
    expect(parseSaved(old, today).draft.days).toBe(6)
  })
})

describe('the form rules', () => {
  it('lets no stop push the trip past 14 nights', () => {
    const { draft } = parseSaved(null, today)
    const d = { ...draft, stops: [{ ...draft.stops[0], nights: 7 }, { id: 'b', city: null, nights: 5 }, { id: 'c', city: null, nights: 1 }] }
    expect(maxNights(d, 2)).toBe(2)
    expect(maxNights(d, 0)).toBe(7)
  })

  it('sends a request only with every city chosen', () => {
    const { draft } = parseSaved(null, today)
    expect(toRequest(draft)).toBeNull()
    expect(toRequest({ ...draft, home: cities.fulda, stops: [{ id: 'a', city: cities.praha, nights: 2 }] })?.stops[0].city.name).toBe('Praha')
    // the hours to walk go along (6 by default); a saved draft from before them gets the default
    expect(toRequest({ ...draft, hours: 8, home: cities.fulda, stops: [{ id: 'a', city: cities.praha, nights: 2 }] })?.hours).toBe(8)
    expect(parseSaved(JSON.stringify({ draft: { ...draft, hours: undefined } }), '2026-12-02').draft.hours).toBe(6)
  })

  it('keeps only the choices of the trip on screen', () => {
    const c = { fares: { 0: 'a', 7: 'b' }, nightly: { [cities.praha.id]: 25, 'node/elsewhere': 40 }, stays: { [cities.wien.id]: 'x', 'node/elsewhere': 'y' }, daily: 15 }
    expect(choicesFor(europeTrip, c)).toEqual({ fares: { 0: 'a' }, nightly: { [cities.praha.id]: 25 }, stays: { [cities.wien.id]: 'x' }, daily: 15 })
  })
})
