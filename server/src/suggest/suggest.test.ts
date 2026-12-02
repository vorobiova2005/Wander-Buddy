import { describe, expect, it } from 'vitest'
import { distanceKm } from '../prices/http.js'
import type { City } from '../transit/types.js'
import { BIG_CITIES, reachKm, suggestTrip, SUGGEST_COUNTRIES, type SuggestRequest } from './index.js'

const fulda: City = { id: 'node/1', name: 'Fulda', country: 'DE', lat: 50.5528, lon: 9.6775 }
const ask = (over: Partial<SuggestRequest> = {}): SuggestRequest => ({ home: fulda, days: 2, countries: [], countryCount: 1, stops: [], ...over })
const names = (s: ReturnType<typeof suggestTrip>) => s.stops.map((x) => x.city.name)
const big = (name: string, country: string) => {
  const c = BIG_CITIES.find((x) => x.name === name && x.country === country)
  if (!c) throw new Error(`${name} is not in cities.json`)
  return c
}

describe('the cities list (Wikidata)', () => {
  it('holds the big cities of Europe, the Netherlands too, with population and position', () => {
    expect(BIG_CITIES.length).toBeGreaterThan(400)
    expect(big('Amsterdam', 'NL').population).toBeGreaterThan(800_000)
    expect(big('Prague', 'CZ').lat).toBeCloseTo(50.09, 1)
    // administrative areas typed as cities are left out
    expect(BIG_CITIES.some((c) => /metropolis|urban area/i.test(c.name))).toBe(false)
    expect(SUGGEST_COUNTRIES).toEqual(expect.arrayContaining(['AT', 'CZ', 'FR', 'IT', 'NL', 'PL']))
  })
})

describe('suggestTrip', () => {
  it('nothing chosen: 2 days, 1 country - the biggest city of the nearest country abroad, 1 night', () => {
    const s = suggestTrip(ask())
    expect(s.days).toBe(2)
    expect(s.stops).toHaveLength(1)
    expect(s.stops[0]).toMatchObject({ nights: 1, kept: false })
    expect(s.stops[0].city.country).not.toBe('DE')
    expect(distanceKm(fulda, s.stops[0].city)).toBeLessThanOrEqual(reachKm(1))
  })

  it('the countries asked for: their biggest cities in reach, the nights shared, the nearest first', () => {
    const s = suggestTrip(ask({ days: 5, countries: ['CZ', 'AT'] }))
    expect(names(s)).toEqual(['Prague', 'Vienna'])
    expect(s.stops.map((x) => x.nights)).toEqual([2, 2])
    expect(s.days).toBe(5)
  })

  it('how many countries, not which: the nearest ones abroad', () => {
    const s = suggestTrip(ask({ days: 6, countryCount: 3 }))
    expect(new Set(s.countries).size).toBe(3)
    expect(s.countries).not.toContain('DE')
  })

  it('keeps what the traveller put in and fills the empty stops around it', () => {
    const praha: City = { id: 'node/2', name: 'Praha', country: 'CZ', lat: 50.0875, lon: 14.4214 }
    const s = suggestTrip(ask({ days: 5, countries: ['CZ'], countryCount: 2, stops: [{ city: praha, nights: 2 }, { city: null, nights: 1 }] }))
    expect(s.stops.find((x) => x.city === praha)).toMatchObject({ nights: 2, kept: true })
    // never a second city next to a kept one (Prague from the list is the same place as Praha)
    expect(names(s)).not.toContain('Prague')
    expect(s.stops.reduce((n, x) => n + x.nights, 0)).toBe(4)
    expect(s.countries).toHaveLength(2)
  })

  it('fills the empty rows of the form instead of dropping them', () => {
    const praha: City = { id: 'node/2', name: 'Praha', country: 'CZ', lat: 50.0875, lon: 14.4214 }
    const kept = suggestTrip(ask({ days: 3, stops: [{ city: praha, nights: 1 }, { city: null, nights: 1 }] }))
    expect(kept.stops).toHaveLength(2)
    expect(kept.stops.find((x) => x.city === praha)).toMatchObject({ nights: 1, kept: true })
    expect(kept.days).toBe(3)
    expect(suggestTrip(ask({ days: 3, stops: [{ city: null, nights: 1 }, { city: null, nights: 1 }] })).stops).toHaveLength(2)
  })

  it('never more than 7 nights in a city: a long trip gets more cities, and says when it still had to be shorter', () => {
    const long = suggestTrip(ask({ days: 15, countries: ['FR'] }))
    expect(long.stops.every((x) => x.nights <= 7)).toBe(true)
    expect(long.days).toBe(15)
    expect(long.shortened).toBe(false)
    // Luxembourg has one big city: 7 nights, and the answer says the trip is shorter than asked
    const lu = suggestTrip(ask({ days: 15, countries: ['LU'] }))
    expect(lu).toMatchObject({ days: 8, shortened: true })
  })

  it('names the countries that do not fit into 4, never drops one silently', () => {
    const paris: City = { id: 'node/3', name: 'Paris', country: 'FR', lat: 48.8566, lon: 2.3522 }
    const s = suggestTrip(ask({ days: 15, countries: ['CZ', 'PL', 'AT', 'HU'], stops: [{ city: paris, nights: 2 }] }))
    expect(s.countries).toHaveLength(4)
    expect(s.countries).toContain('FR') // the kept city's country comes first
    expect(s.dropped).toEqual(['HU'])
  })

  it('says which country is out of reach for so short a trip', () => {
    const s = suggestTrip(ask({ days: 3, countries: ['ES'] }))
    expect(s).toMatchObject({ stops: [], days: 3, tooFar: ['ES'], shortened: false })
  })

  it('more kept cities than nights: the trip grows to give each one a night', () => {
    const at = (id: string, lat: number, lon: number): City => ({ id, name: id, country: 'CZ', lat, lon })
    const s = suggestTrip(ask({ days: 2, stops: [{ city: at('a', 50.08, 14.42), nights: 1 }, { city: at('b', 49.2, 16.6), nights: 1 }] }))
    expect(s.days).toBe(3)
    expect(s.stops.every((x) => x.nights === 1)).toBe(true)
  })
})
