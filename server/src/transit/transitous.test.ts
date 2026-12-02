import { describe, expect, it, vi } from 'vitest'
import { municipalityOf, Transitous } from './transitous.js'
import { UpstreamError } from './types.js'

// Shapes taken from real Transitous answers (17.11.2026), trimmed to the fields used.
const fullda = {
  id: 'de-DELFI_de:06631:11049',
  name: 'Fulda',
  type: 'STOP',
  lat: 50.554905,
  lon: 9.684169,
  areas: [
    { name: 'Landkreis Fulda', adminLevel: 6 },
    { name: 'Fulda', adminLevel: 8 },
    { name: 'Nordend', adminLevel: 10 },
  ],
}

function fakeFetch(routes: Record<string, unknown>) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = new URL(String(input))
    const body = routes[url.pathname]
    if (body === undefined) return new Response('{}', { status: 404 })
    return new Response(JSON.stringify(typeof body === 'function' ? body(url) : body), { status: 200 })
  })
}

const client = (f: ReturnType<typeof fakeFetch>) => new Transitous({ userAgent: 'Test/1.0', fetch: f as typeof fetch })

describe('Transitous', () => {
  it('sends the User-Agent the usage policy asks for', async () => {
    const f = fakeFetch({ '/api/v1/geocode': [fullda] })
    await client(f).findStations('Fulda', 1)
    const init = f.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>)['User-Agent']).toBe('Test/1.0')
  })

  it('maps geocode matches to stations with their municipality', async () => {
    const stations = await client(fakeFetch({ '/api/v1/geocode': [fullda] })).findStations('Fulda', 1)
    expect(stations).toEqual([{ id: fullda.id, name: 'Fulda', lat: 50.554905, lon: 9.684169, area: 'Fulda' }])
  })

  it('asks one-to-all for regional modes only and maps the answer', async () => {
    const f = fakeFetch({
      '/api/v6/one-to-all': {
        one: {},
        all: [
          {
            place: { name: 'Kassel Hbf', stopId: 'k', lat: 51.3, lon: 9.4, arrival: '2026-11-21T09:52:00Z', modes: ['REGIONAL_RAIL', 'BUS'] },
            duration: 112,
            k: 1,
          },
          { place: { name: 'Marktplatz', lat: 50.1, lon: 9.1, modes: ['BUS'] }, duration: 30, k: 2 },
        ],
      },
    })
    const stops = await client(f).reachableStops({
      origin: { lat: 50.55, lon: 9.68 },
      departure: new Date('2026-11-21T08:00:00Z'),
      maxMinutes: 120,
    })
    const url = new URL(String(f.mock.calls[0][0]))
    expect(url.searchParams.get('transitModes')).not.toMatch(/HIGHSPEED_RAIL|LONG_DISTANCE/)
    expect(url.searchParams.get('time')).toBe('2026-11-21T08:00:00.000Z')
    expect(stops.map((s) => [s.name, s.minutes, s.vehicles, s.rail])).toEqual([
      ['Kassel Hbf', 112, 1, true],
      ['Marktplatz', 30, 2, false],
    ])
  })

  it('puts the railway station before a coach stop of the same name (Rīga, 02.12.2026)', async () => {
    const f = fakeFetch({
      '/api/v1/geocode': [
        { id: 'lt-kautra_19703', name: 'Riga', type: 'STOP', lat: 56.94, lon: 24.11, country: 'LV', modes: ['COACH'] },
        { id: 'lv-pieturas_mgd-648', name: 'Rīga', type: 'STOP', lat: 56.947, lon: 24.121, country: 'LV', modes: ['REGIONAL_RAIL'] },
        { id: 'x', name: 'Arēna Rīga', type: 'STOP', lat: 56.97, lon: 24.16, country: 'LV', modes: ['BUS'] },
      ],
    })
    const stations = await client(f).findStations('Rīga', 5)
    expect(stations.map((s) => s.id)).toEqual(['lv-pieturas_mgd-648', 'lt-kautra_19703', 'x'])
  })

  it('asks one-to-all with every mode when told so (D12: outside Germany)', async () => {
    const f = fakeFetch({ '/api/v6/one-to-all': { one: {}, all: [] } })
    await client(f).reachableStops({ origin: { lat: 48.18, lon: 16.37 }, departure: new Date('2026-12-05T08:00:00Z'), maxMinutes: 120, allModes: true })
    expect(new URL(String(f.mock.calls[0][0])).searchParams.has('transitModes')).toBe(false)
  })

  it('tells a town from a village through the OSM place category', async () => {
    const station = { ...fullda, areas: [{ name: 'Main-Kinzig-Kreis', adminLevel: 6 }, { name: 'Schlüchtern', adminLevel: 8 }] }
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [station],
      '/api/v1/geocode': [
        { name: 'Schlüchtern', category: 'town', areas: [{ name: 'Schlüchtern', adminLevel: 8 }] },
      ],
    })
    expect(await client(f).localityAt({ lat: 50.34, lon: 9.51 })).toEqual({ name: 'Schlüchtern', kind: 'town' })
  })

  it('does not take a same-named place elsewhere for the town (Gießen vs Giesen)', async () => {
    const station = { ...fullda, areas: [{ name: 'Gießen', adminLevel: 8 }] }
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [station],
      '/api/v1/geocode': [
        { name: 'Giesen', category: 'town', areas: [{ name: 'Giesen', adminLevel: 8 }] },
        { name: 'Gießen', category: 'municipality', areas: [{ name: 'Gießen', adminLevel: 8 }] },
      ],
    })
    expect(await client(f).localityAt({ lat: 50.58, lon: 8.66 })).toEqual({ name: 'Gießen', kind: 'village' })
  })

  it('treats a city that is its own district as a city and finds its centre', async () => {
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [{ ...fullda, areas: [{ name: 'Kassel', adminLevel: 6 }] }],
      '/api/v1/geocode': [{ name: 'Kassel', category: 'place_6', lat: 51.3157, lon: 9.498, areas: [{ name: 'Kassel', adminLevel: 6 }] }],
    })
    expect(await client(f).localityAt({ lat: 51.3, lon: 9.4 })).toEqual({
      name: 'Kassel',
      kind: 'city',
      center: { lat: 51.3157, lon: 9.498 },
    })
  })

  it('still knows a city that is its own district when the centre lookup fails', async () => {
    const f = vi.fn(async (input: string | URL | Request) =>
      new URL(String(input)).pathname === '/api/v1/reverse-geocode'
        ? new Response(JSON.stringify([{ ...fullda, areas: [{ name: 'Kassel', adminLevel: 6 }] }]))
        : new Response('busy', { status: 503 }),
    )
    expect(await client(f as unknown as ReturnType<typeof fakeFetch>).localityAt({ lat: 51.3, lon: 9.4 })).toEqual({
      name: 'Kassel',
      kind: 'city',
    })
  })

  it('gives the town centre, not the station, so a suburban station still leads to the old town', async () => {
    // Eisenach: the fastest station is in the suburb Hörschel; the town's place node is the centre.
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [{ ...fullda, areas: [{ name: 'Wartburgkreis', adminLevel: 6 }, { name: 'Eisenach', adminLevel: 8 }] }],
      '/api/v1/geocode': [
        { name: 'Eisenach', category: 'municipality', lat: 50.97, lon: 10.3, areas: [{ name: 'Eisenach', adminLevel: 8 }] },
        { name: 'Eisenach', category: 'town', lat: 50.9747, lon: 10.3194, areas: [{ name: 'Eisenach', adminLevel: 8 }] },
      ],
    })
    const town = await client(f).localityAt({ lat: 50.986, lon: 10.193 })
    expect(town).toEqual({ name: 'Eisenach', kind: 'town', center: { lat: 50.9747, lon: 10.3194 } })
  })

  it('a big city named "place_N" on level 8 is a town, not a village (Gent, real answer 02.12.2026)', async () => {
    const areas = [
      { name: 'Oost-Vlaanderen', adminLevel: 6 },
      { name: 'Gent', adminLevel: 7 },
      { name: 'Gent', adminLevel: 8 },
      { name: 'Gent', adminLevel: 9 },
    ]
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [{ ...fullda, name: 'Gent-Sint-Pieters', areas }],
      '/api/v1/geocode': [{ name: 'Gent', category: 'place_6', lat: 51.0538, lon: 3.7251, areas }],
    })
    expect(await client(f).localityAt({ lat: 51.0359, lon: 3.7107 })).toEqual({ name: 'Gent', kind: 'town', center: { lat: 51.0538, lon: 3.7251 } })
  })

  it('a village node next to its "place_N" boundary stays a village', async () => {
    const areas = [{ name: 'Neuhof', adminLevel: 8 }]
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [{ ...fullda, areas }],
      '/api/v1/geocode': [
        { name: 'Neuhof', category: 'place_8', lat: 50.45, lon: 9.61, areas },
        { name: 'Neuhof', category: 'village', lat: 50.4547, lon: 9.6161, areas },
      ],
    })
    expect((await client(f).localityAt({ lat: 50.45, lon: 9.61 }))?.kind).toBe('village')
  })

  it('Brussels gets its fixed centre, not a station', async () => {
    const f = fakeFetch({
      '/api/v1/reverse-geocode': [
        { ...fullda, areas: [{ name: 'Région de Bruxelles-Capitale - Brussels Hoofdstedelijk Gewest', adminLevel: 4 }, { name: 'Ixelles - Elsene', adminLevel: 8 }] },
      ],
    })
    expect(await client(f).localityAt({ lat: 50.83, lon: 4.37 })).toEqual({ name: 'Bruxelles - Brussel', kind: 'city', center: { lat: 50.8467, lon: 4.3525 } })
  })

  it('turns an HTTP error into an UpstreamError', async () => {
    await expect(client(fakeFetch({})).findStations('x', 1)).rejects.toBeInstanceOf(UpstreamError)
  })
})

describe('municipalityOf', () => {
  it('Latvia: a town on level 7, a state city on level 5, never a "novads" (real areas, 02.12.2026)', () => {
    const lv = { name: 'Latvija', adminLevel: 2 }
    expect(municipalityOf([lv, { name: 'Siguldas novads', adminLevel: 5 }, { name: 'Sigulda', adminLevel: 7 }])?.name).toBe('Sigulda')
    expect(municipalityOf([lv, { name: 'Rīga', adminLevel: 5 }, { name: 'Centra apkaime', adminLevel: 9 }])?.name).toBe('Rīga')
    expect(municipalityOf([lv, { name: 'Ropažu novads', adminLevel: 5 }, { name: 'Zaķumuiža', adminLevel: 9 }])).toBeNull()
    // a rural parish on level 7 is not a town either
    expect(municipalityOf([lv, { name: 'Ropažu novads', adminLevel: 5 }, { name: 'Ropažu pagasts', adminLevel: 7 }, { name: 'Zaķumuiža', adminLevel: 9 }])).toBeNull()
  })

  it('Brussels: its 19 communes are one city (real areas, 02.12.2026)', () => {
    const schaerbeek = [
      { name: 'België / Belgique / Belgien', adminLevel: 2 },
      { name: 'Région de Bruxelles-Capitale - Brussels Hoofdstedelijk Gewest', adminLevel: 4 },
      { name: 'Brussel-Hoofdstad - Bruxelles-Capitale', adminLevel: 7 },
      { name: 'Schaerbeek - Schaarbeek', adminLevel: 8 },
    ]
    expect(municipalityOf(schaerbeek)?.name).toBe('Bruxelles - Brussel')
    // a town of Flanders next to it stays itself
    expect(municipalityOf([schaerbeek[0], { name: 'Vlaanderen', adminLevel: 4 }, { name: 'Vilvoorde', adminLevel: 8 }])?.name).toBe('Vilvoorde')
  })

  it('Czechia, Slovakia: the city above its districts, never "okres …" (real areas, 02.12.2026)', () => {
    const bratislava = [
      { name: 'Slovensko', adminLevel: 2 },
      { name: 'Bratislavský kraj', adminLevel: 4 },
      { name: 'Bratislava', adminLevel: 5 },
      { name: 'okres Bratislava I', adminLevel: 6 },
      { name: 'Bratislava-Staré Mesto', adminLevel: 9 },
    ]
    expect(municipalityOf(bratislava)?.name).toBe('Bratislava')
    const praha = [
      { name: 'Česko', adminLevel: 2 },
      { name: 'Praha', adminLevel: 4 },
      { name: 'obvod Praha 2', adminLevel: 5 },
      { name: 'SO Praha 2', adminLevel: 6 },
      { name: 'Praha 2', adminLevel: 9 },
    ]
    expect(municipalityOf(praha)?.name).toBe('Praha')
  })

  it('prefers admin level 8, accepts level 6 only for a city that is its own district', () => {
    expect(municipalityOf(fullda.areas)?.name).toBe('Fulda')
    expect(municipalityOf([{ name: 'Kassel', adminLevel: 6 }])?.name).toBe('Kassel')
    expect(municipalityOf([{ name: 'Landkreis Fulda', adminLevel: 6 }])).toBeNull()
    expect(municipalityOf([{ name: 'Main-Kinzig-Kreis', adminLevel: 6 }])).toBeNull()
    expect(municipalityOf(undefined)).toBeNull()
  })
})

describe('Transitous broken answers', () => {
  it('turns a body that is not JSON into an UpstreamError (502, not 500)', async () => {
    const f = vi.fn(async () => new Response('<html>busy</html>', { status: 200 }))
    await expect(
      new Transitous({ userAgent: 'T', fetch: f as unknown as typeof fetch }).findStations('x', 1),
    ).rejects.toBeInstanceOf(UpstreamError)
  })
})
