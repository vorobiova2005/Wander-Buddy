import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { Transitous } from './transitous.js'

// Real Transitous answers (02.12.2026), trimmed to the fields used: Fulda → Praha on 12.12.2026, "Praha" places.
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8'))

function client(answer: unknown) {
  const f = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(answer), { status: 200 }))
  return { transitous: new Transitous({ userAgent: 'Test/1.0', fetch: f as typeof fetch }), f }
}

describe('Transitous journeys', () => {
  it('asks /api/v5/plan with every mode and maps vehicles, leaving the walks out', async () => {
    const { transitous, f } = client(fixture('transitous-plan-fulda-praha.json'))
    const journeys = await transitous.journeys({
      from: { lat: 50.5545, lon: 9.6839 },
      to: { lat: 50.0833, lon: 14.4353 },
      departure: new Date('2026-12-12T06:00:00Z'),
      count: 3,
    })
    const url = new URL(String(f.mock.calls[0][0]))
    expect(url.pathname).toBe('/api/v5/plan')
    expect(url.searchParams.get('transitModes')).toBeNull() // all modes: ICE and coaches too
    expect(url.searchParams.get('time')).toBe('2026-12-12T06:00:00.000Z')
    expect(journeys).toHaveLength(3)
    const first = journeys[0]
    expect(first).toMatchObject({ departure: '2026-12-12T06:10:00Z', arrival: '2026-12-12T12:19:00Z', minutes: 369, transfers: 3 })
    expect(first.legs.map((l) => l.mode)).toEqual(['HIGHSPEED_RAIL', 'LONG_DISTANCE', 'COACH', 'SUBWAY'])
    expect(first.legs[0]).toMatchObject({ line: 'ICE 696', operator: 'DB Fernverkehr AG', from: 'Fulda Bahnhof', to: 'Leipzig Hbf' })
    expect(first.legs[2].operator).toBe('FlixBus-eu')
  })

  it('gives [] when there is no connection', async () => {
    const { transitous } = client({ itineraries: [] })
    const none = await transitous.journeys({ from: { lat: 0, lon: 0 }, to: { lat: 1, lon: 1 }, departure: new Date(), count: 3 })
    expect(none).toEqual([])
  })
})

describe('Transitous findCities', () => {
  it('keeps settlements with a country and drops restaurants of the same name', async () => {
    const { transitous, f } = client(fixture('transitous-geocode-praha.json'))
    const cities = await transitous.findCities('Praha', 5)
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get('type')).toBe('PLACE')
    expect(cities[0]).toMatchObject({ name: 'Praha', country: 'CZ', id: 'node/1601837931' })
    expect(cities[0].lat).toBeCloseTo(50.087, 2)
    expect(cities.map((c) => c.name)).not.toContain('Praha restaurant')
    // the restaurant "Praha" in Jihomoravský kraj is category restaurant_14 - not a city
    expect(cities.filter((c) => c.name === 'Praha').map((c) => c.country)).toEqual(['CZ', 'SK'])
  })

  it('names the region, so two towns with one name can be told apart', async () => {
    const { transitous } = client(fixture('transitous-geocode-praha.json'))
    const slovak = (await transitous.findCities('Praha', 5)).find((c) => c.country === 'SK')
    expect(slovak?.region).toBe('Banskobystrický kraj')
  })
})
