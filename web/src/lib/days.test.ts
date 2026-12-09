import { describe, expect, it } from 'vitest'
import { europeTrip } from '../test/fixtures'
import { NO_CHOICES } from './budget'
import { dayPlaces, daysFor, fewerPlaces, morePlaces, nextPlace } from './days'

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
    expect(nextPlace(europeTrip, fewer, '2026-12-13')?.id).toBe('otm:p2') // the orloj (rating 3) before Vyšehrad
    expect(fewerPlaces(europeTrip, fewer, '2026-12-12')).toBe(fewer)
  })

  it('offers the more famous place first, even with a lower rating and farther (D14e)', () => {
    const fewer = fewerPlaces(europeTrip, NO_CHOICES, '2026-12-12')
    const trip = {
      ...europeTrip,
      stops: europeTrip.stops.map((s) => ({ ...s, places: s.places.map((p) => (p.id === 'otm:p3' ? { ...p, fame: 40 } : p)) })),
    }
    expect(nextPlace(trip, fewer, '2026-12-13')?.id).toBe('otm:p3') // Vyšehrad (40 articles) before the orloj
  })

  it('keeps only the changed days that fit this trip', () => {
    expect(daysFor(europeTrip, { '2026-12-13': ['otm:p1', 'otm:p3'], '2026-12-14': ['otm:p1'], '2027-01-01': [] })).toEqual({
      '2026-12-13': ['otm:p1', 'otm:p3'],
    })
  })
})
