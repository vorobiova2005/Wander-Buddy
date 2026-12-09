import { describe, expect, it } from 'vitest'
import { europeTrip } from '../test/fixtures'
import { NO_CHOICES } from './budget'
import { addPlace, dayPlaces, daysFor, fewerPlaces, morePlaces, nextPlace, removePlace, replacePlace, sparePlaces } from './days'

// Praha: Karlův most and Pražský orloj in the plan, Vyšehrad left; Wien: Stephansdom only.
describe('more and fewer places a day (D14d)', () => {
  it('adds the best place of the city not on any day, then none is left', () => {
    expect(dayPlaces(europeTrip, NO_CHOICES, '2026-12-13')).toEqual(['otm:p1'])
    const more = morePlaces(europeTrip, NO_CHOICES, '2026-12-13')
    expect(dayPlaces(europeTrip, more, '2026-12-13')).toEqual(['otm:p1', 'otm:p3'])
    expect(nextPlace(europeTrip, more, '2026-12-12')).toBeUndefined() // Praha has nothing left for its other day
    expect(morePlaces(europeTrip, more, '2026-12-12')).toBe(more)
    // other days stay the plan's
    expect(dayPlaces(europeTrip, more, '2026-12-14')).toEqual(['otm:w1'])
  })

  it('takes the last place off, and it is free for another day again', () => {
    const fewer = fewerPlaces(europeTrip, NO_CHOICES, '2026-12-12')
    expect(dayPlaces(europeTrip, fewer, '2026-12-12')).toEqual([])
    expect(nextPlace(europeTrip, fewer, '2026-12-13')?.id).toBe('otm:p2') // the orloj: before Vyšehrad in the server's order
    expect(fewerPlaces(europeTrip, fewer, '2026-12-12')).toBe(fewer)
  })

  it('offers the places in the server\'s order - best first for this traveller (D14e)', () => {
    const fewer = fewerPlaces(europeTrip, NO_CHOICES, '2026-12-12')
    // the server put Vyšehrad (famous, or of a liked kind) before the orloj
    const trip = { ...europeTrip, stops: europeTrip.stops.map((s) => ({ ...s, places: [...s.places].reverse() })) }
    expect(nextPlace(trip, fewer, '2026-12-13')?.id).toBe('otm:p3')
  })

  it('keeps only the changed days that fit this trip', () => {
    expect(daysFor(europeTrip, { '2026-12-13': ['otm:p1', 'otm:p3'], '2026-12-14': ['otm:p1'], '2027-01-01': [] })).toEqual({
      '2026-12-13': ['otm:p1', 'otm:p3'],
    })
  })
})

// Praha: day 1 - the orloj (p2), day 2 - Karlův most (p1); Vyšehrad (p3) spare
describe('editing the places of a day (D14g)', () => {
  it('takes a place off: the day gets shorter, the place is spare again', () => {
    const fewer = removePlace(europeTrip, NO_CHOICES, '2026-12-13', 'otm:p1')
    expect(dayPlaces(europeTrip, fewer, '2026-12-13')).toEqual([])
    expect(sparePlaces(europeTrip, fewer, '2026-12-13').map((p) => p.id)).toEqual(['otm:p1', 'otm:p3'])
    expect(removePlace(europeTrip, fewer, '2026-12-13', 'otm:p1')).toBe(fewer)
  })

  it('puts the best spare place in its spot', () => {
    const other = replacePlace(europeTrip, NO_CHOICES, '2026-12-13', 'otm:p1')
    expect(dayPlaces(europeTrip, other, '2026-12-13')).toEqual(['otm:p3'])
    // no spare left in Praha (Vyšehrad is on day 2 too): nothing changes
    const full = morePlaces(europeTrip, NO_CHOICES, '2026-12-13')
    expect(replacePlace(europeTrip, full, '2026-12-12', 'otm:p2')).toBe(full)
    expect(sparePlaces(europeTrip, other, '2026-12-13').map((p) => p.id)).toEqual(['otm:p1'])
  })

  it('adds a chosen spare place, only one of the day\'s city', () => {
    const more = addPlace(europeTrip, NO_CHOICES, '2026-12-12', 'otm:p3')
    expect(dayPlaces(europeTrip, more, '2026-12-12')).toEqual(['otm:p2', 'otm:p3'])
    expect(addPlace(europeTrip, NO_CHOICES, '2026-12-12', 'otm:w1')).toBe(NO_CHOICES) // Wien's
    expect(sparePlaces(europeTrip, more, '2026-12-13')).toEqual([])
  })
})
