import { describe, expect, it } from 'vitest'
import { cities, europeTrip } from '../test/fixtures'
import { choicesFor, maxNights, parseSaved, toRequest } from './europe'

const today = '2026-12-02'

describe('parseSaved', () => {
  it('gives a fresh form for nothing, garbage or another shape - never a crash', () => {
    for (const raw of [null, '', 'not json', '[]', '{"draft":{}}', '{"draft":{"stops":[{"nights":9}]}}', '{"draft":{"stops":"x"}}']) {
      const { draft, choices } = parseSaved(raw, today)
      expect(draft.stops).toHaveLength(1)
      expect(draft.start).toBe('2026-12-09')
      expect(choices).toEqual({ fares: {}, nightly: {}, daily: 0 })
    }
  })

  it('keeps a good draft, gives old stops an id, moves a past start, drops broken prices', () => {
    const raw = JSON.stringify({
      draft: { home: cities.fulda, stops: [{ city: cities.praha, nights: 2 }, { city: { name: 'x' }, nights: 1 }], start: '2026-11-01', returnHome: false, guests: 2 },
      choices: { fares: { 0: 'flixbus|bus|t|35.87' }, nightly: { praha: 25, wien: 'a lot', x: -1 }, daily: 'many' },
    })
    const { draft, choices } = parseSaved(raw, today)
    expect(draft.home?.name).toBe('Fulda')
    expect(draft.stops.map((s) => s.city?.name ?? null)).toEqual(['Praha', null])
    expect(draft.stops.every((s) => s.id.length > 0)).toBe(true)
    expect(draft.start).toBe('2026-12-09')
    expect(draft).toMatchObject({ returnHome: false, guests: 2 })
    expect(choices).toEqual({ fares: { 0: 'flixbus|bus|t|35.87' }, nightly: { praha: 25 }, daily: 0 })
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
  })

  it('keeps only the choices of the trip on screen', () => {
    const c = { fares: { 0: 'a', 7: 'b' }, nightly: { [cities.praha.id]: 25, 'node/elsewhere': 40 }, daily: 15 }
    expect(choicesFor(europeTrip, c)).toEqual({ fares: { 0: 'a' }, nightly: { [cities.praha.id]: 25 }, daily: 15 })
  })
})
