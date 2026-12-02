import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { UpstreamError } from '../transit/types.js'
import { createStayProvider } from './index.js'
import { bookingLinks } from './links.js'
import { Photon } from './photon.js'

// A real Photon answer (02.12.2026): hostels, hotels and guest houses within 3 km of Praha's centre, trimmed.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/photon-stays-praha.json', import.meta.url), 'utf-8'))
const praha = { lat: 50.0875, lon: 14.4214 }

function photon(answer: unknown, status = 200) {
  const f = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(answer), { status }))
  return { provider: new Photon({ userAgent: 'Test/1.0', fetch: f as typeof fetch }), f }
}

describe('Photon stays', () => {
  it('asks for hostels, hotels and guest houses around the centre and maps them, nearest first', async () => {
    const { provider, f } = photon(fixture)
    const stays = await provider.near({ center: praha, radiusKm: 3, limit: 30 })
    const url = new URL(String(f.mock.calls[0][0]))
    expect(url.searchParams.getAll('osm_tag')).toEqual(['tourism:hostel', 'tourism:hotel', 'tourism:guest_house'])
    expect(url.searchParams.get('radius')).toBe('3')
    expect(stays.length).toBeGreaterThan(5)
    expect(stays[0]).toMatchObject({ id: 'osm:N3620539878', name: 'Černý slon', kind: 'hotel', address: 'Týnská 1' })
    expect(stays.every((s, i) => i === 0 || stays[i - 1].distanceKm <= s.distanceKm)).toBe(true)
    expect(stays.every((s) => s.pricePerNight === undefined)).toBe(true) // OpenStreetMap has no prices
  })

  it('drops repeats, places without a name and anything that is not a place to sleep', async () => {
    const feature = (id: number, value: string, name?: string) => ({
      geometry: { coordinates: [14.42, 50.087] },
      properties: { osm_type: 'N', osm_id: id, osm_key: 'tourism', osm_value: value, name },
    })
    const { provider } = photon({ features: [feature(1, 'hostel', 'A'), feature(1, 'hostel', 'A'), feature(2, 'hotel'), feature(3, 'museum', 'M')] })
    expect((await provider.near({ center: praha, radiusKm: 3, limit: 30 })).map((s) => s.id)).toEqual(['osm:N1'])
  })

  it('turns an HTTP error into an UpstreamError', async () => {
    const { provider } = photon({}, 503)
    await expect(provider.near({ center: praha, radiusKm: 3, limit: 30 })).rejects.toBeInstanceOf(UpstreamError)
  })

  it('stops at start on an unknown source name', () => {
    expect(() => createStayProvider('booking')).toThrow(/STAYS_PROVIDER=booking is unknown/)
  })
})

describe('bookingLinks', () => {
  it('fills in the city and the dates on Booking and Airbnb', () => {
    const links = bookingLinks({ city: 'Ústí nad Labem', country: 'CZ', checkIn: '2026-12-12', checkOut: '2026-12-14', guests: 1 })
    const booking = new URL(links.find((l) => l.site === 'booking')?.url ?? '')
    expect(booking.searchParams.get('ss')).toBe('Ústí nad Labem, Czechia')
    expect(booking.searchParams.get('checkin')).toBe('2026-12-12')
    expect(booking.searchParams.get('checkout')).toBe('2026-12-14')
    const airbnb = new URL(links.find((l) => l.site === 'airbnb')?.url ?? '')
    expect(decodeURIComponent(airbnb.pathname)).toBe('/s/Ústí-nad-Labem--CZ/homes')
    expect(airbnb.searchParams.get('adults')).toBe('1')
  })
})
