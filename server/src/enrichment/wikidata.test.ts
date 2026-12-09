import { describe, expect, it, vi } from 'vitest'
import { UpstreamError } from '../transit/types.js'
import type { FameProvider, Place, PlacesProvider } from './types.js'
import { FamousFirst, withFame } from './famous-first.js'
import { categoryOfTypes, Wikidata } from './wikidata.js'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const wd = (id: string) => ({ value: `http://www.wikidata.org/entity/${id}` })
// Shape of a real answer (09.12.2026, Prague, radius 3 km).
const row = (id: string, label: string, links: number, lon: number, lat: number, types: string[]) => ({
  item: wd(id),
  itemLabel: { value: label },
  links: { value: String(links) },
  at: { value: `Point(${lon} ${lat})` },
  types: { value: types.map((t) => `http://www.wikidata.org/entity/${t}`).join(' ') },
})
const prague = { lat: 50.087, lon: 14.4208 }

describe('Wikidata.famous', () => {
  it('asks one query around the point and keeps the famous order', async () => {
    const f = vi.fn(async () =>
      json({
        results: {
          bindings: [
            row('Q193369', 'Prague Castle', 66, 14.4, 50.09, ['Q23413', 'Q744099']),
            row('Q204871', 'Charles Bridge', 62, 14.4114, 50.0865, ['Q12280']),
            row('Q729370', 'Prague Astronomical Clock', 47, 14.4207, 50.087, []),
          ],
        },
      }),
    )
    const found = await new Wikidata({ userAgent: 'T', fetch: f as unknown as typeof fetch, minIntervalMs: 0 }).famous(prague, 3000)

    expect(f).toHaveBeenCalledTimes(1)
    const query = new URL(String((f.mock.calls[0] as unknown[])[0])).searchParams.get('query') ?? ''
    expect(query).toContain('Point(14.42080 50.08700)')
    expect(query).toContain('wikibase:radius "3.00"')
    expect(query).toContain('wdt:P1435') // only listed monuments
    expect(query).toContain('LIMIT 40') // the most famous few first, then their types and names
    expect(found.map((p) => [p.name, p.links, p.category])).toEqual([
      ['Prague Castle', 66, 'historic'],
      ['Charles Bridge', 62, 'architecture'],
      ['Prague Astronomical Clock', 47, 'historic'], // a monument of a type not in the table
    ])
    expect(found[1]).toMatchObject({ wikidata: 'Q204871', lat: 50.0865, lon: 14.4114 })
  })

  it('drops the town itself, its stations and objects without a name', async () => {
    const f = async () =>
      json({
        results: {
          bindings: [
            row('Q3963', 'Fulda', 84, 9.68, 50.55, ['Q1549591', 'Q42744322']),
            row('Q314517', 'Fulda Cathedral', 16, 9.67, 50.55, ['Q2977']),
            row('Q463931', 'Fulda railway station', 8, 9.68, 50.55, ['Q55490', 'Q27996466']), // a through station
            row('Q751174', 'Praha hlavní nádraží', 31, 14.43, 50.08, ['Q55488']),
            row('Q99', 'Q99', 5, 9.68, 50.55, []), // no label in any language
            row('Q314517', 'Fulda Cathedral', 16, 9.671, 50.551, ['Q2977']), // a second point of the same object
          ],
        },
      })
    const found = await new Wikidata({ userAgent: 'T', fetch: f as unknown as typeof fetch, minIntervalMs: 0 }).famous(prague, 2000)
    expect(found.map((p) => p.name)).toEqual(['Fulda Cathedral'])
  })

  it('asks at most two towns at a time and leaves the service alone for its Retry-After after a 429', async () => {
    let running = 0
    let most = 0
    const f = vi.fn(async () => {
      running++
      most = Math.max(most, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return f.mock.calls.length === 2 ? new Response('slow down', { status: 429, headers: { 'Retry-After': '120' } }) : json({ results: { bindings: [] } })
    })
    const w = new Wikidata({ userAgent: 'T', fetch: f as unknown as typeof fetch, minIntervalMs: 0, lanes: 1 })
    const answers = await Promise.allSettled([w.famous(prague, 3000), w.famous(prague, 3000), w.famous(prague, 3000)])
    expect(most).toBe(1) // one lane: one at a time
    expect(answers.map((a) => a.status)).toEqual(['fulfilled', 'rejected', 'rejected'])
    expect(f).toHaveBeenCalledTimes(2) // the third waited for its turn and found the source paused

    // two lanes (the default): never more than two at once
    running = 0
    most = 0
    const two = new Wikidata({ userAgent: 'T', fetch: (async () => { running++; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 5)); running--; return json({ results: { bindings: [] } }) }) as unknown as typeof fetch, minIntervalMs: 0 })
    await Promise.all([1, 2, 3, 4, 5].map(() => two.famous(prague, 3000)))
    expect(most).toBe(2)
  })

  it('turns HTTP errors and broken answers into UpstreamError', async () => {
    const answers = [new Response('slow down', { status: 429 }), new Response('not json'), json({ head: {} })]
    for (const answer of answers) {
      const w = new Wikidata({ userAgent: 'T', fetch: (async () => answer) as unknown as typeof fetch, minIntervalMs: 0 })
      await expect(w.famous(prague, 3000)).rejects.toBeInstanceOf(UpstreamError)
    }
  })
})

describe('categoryOfTypes', () => {
  it('takes the most telling type and leaves unknown monuments historic', () => {
    expect(categoryOfTypes(['Q16560', 'Q33506'])).toBe('museum') // a palace that is a museum
    expect(categoryOfTypes(['Q22698'])).toBe('nature')
    expect(categoryOfTypes(['Q3397526', 'Q158438', 'Q79007'])).toBe('architecture') // Charles Bridge: a stone arch bridge
    expect(categoryOfTypes(['Q153562'])).toBe('culture')
    expect(categoryOfTypes([])).toBe('historic')
  })
})

const place = (id: string, name: string, extra: Partial<Place> = {}): Place => ({
  id,
  name,
  category: 'architecture',
  rating: 3,
  distance: 100,
  lat: 50.087,
  lon: 14.42,
  ...extra,
})

describe('withFame', () => {
  const famous = [
    { wikidata: 'Q193369', name: 'Prague Castle', links: 66, lat: 50.09, lon: 14.4, category: 'historic' as const },
    { wikidata: 'Q204871', name: 'Charles Bridge', links: 62, lat: 50.0865, lon: 14.4114, category: 'architecture' as const },
  ]

  it('puts the famous first: marks the ones the source has, adds the ones it missed', () => {
    const places = [
      place('otm:1', 'Dům U Červené lišky'),
      place('otm:2', 'Karlův most', { wikidata: 'Q204871' }),
      place('otm:3', 'Café Louvre', { category: 'food' }),
    ]
    const out = withFame(places, famous, prague)
    expect(out.map((p) => [p.id, p.fame])).toEqual([
      ['wd:Q193369', 66], // added: the radius search never reached it
      ['otm:2', 62], // the source's own entry, marked by its Wikidata id
      ['otm:1', undefined], // the rest keep the source's order
      ['otm:3', undefined],
    ])
    expect(out[0]).toMatchObject({ name: 'Prague Castle', category: 'historic', rating: 3, wikidata: 'Q193369' })
    expect(out[0].distance).toBeGreaterThan(1000)
    expect(out[0].distance).toBeLessThan(2000)
  })

  it('matches by name when the source has no Wikidata id, but never marks a café', () => {
    const out = withFame([place('otm:5', 'charles bridge'), place('otm:6', 'Prague Castle', { category: 'food' })], famous, prague)
    expect(out.find((p) => p.id === 'otm:5')?.fame).toBe(62)
    // a listed café stays one café: not moved among the sights, not added a second time
    expect(out.find((p) => p.id === 'otm:6')?.fame).toBeUndefined()
    expect(out.some((p) => p.id === 'wd:Q193369')).toBe(false)
  })
})

describe('FamousFirst', () => {
  const inner: PlacesProvider = {
    name: 'opentripmap',
    near: async () => ({ places: [place('otm:1', 'Old house'), place('otm:2', 'Charles Bridge')], sightsTotal: 42 }),
  }

  it('reorders the places and keeps the total', async () => {
    const fame: FameProvider = {
      name: 'wikidata',
      famous: async () => [{ wikidata: 'Q204871', name: 'Charles Bridge', links: 62, lat: 50.0865, lon: 14.4114, category: 'architecture' }],
    }
    const p = new FamousFirst(inner, fame)
    expect(p.name).toBe('opentripmap+wikidata')
    const found = await p.near(prague, 3000)
    expect(found.sightsTotal).toBe(42)
    expect(found.partial).toBeUndefined()
    expect(found.places.map((x) => x.id)).toEqual(['otm:2', 'otm:1'])
  })

  it('never holds the places up: a late fame comes as partial, then is known at once for the next ask', async () => {
    const famous = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 60))
      return [{ wikidata: 'Q204871', name: 'Charles Bridge', links: 62, lat: 50.0865, lon: 14.4114, category: 'architecture' as const }]
    })
    const p = new FamousFirst(inner, { name: 'wikidata', famous }, { waitMs: 5 })
    const first = await p.near(prague, 3000)
    expect(first.partial).toBe(true)
    expect(first.places.map((x) => x.id)).toEqual(['otm:1', 'otm:2'])
    await new Promise((r) => setTimeout(r, 100)) // the late answer arrives and is kept
    const second = await p.near(prague, 3000)
    expect(second.partial).toBeUndefined()
    expect(second.places.map((x) => x.id)).toEqual(['otm:2', 'otm:1'])
    expect(famous).toHaveBeenCalledTimes(1)
  })

  it('gives the places as they are when the fame source fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fame: FameProvider = {
      name: 'wikidata',
      famous: async () => {
        throw new UpstreamError('wikidata', 'query answered HTTP 429')
      },
    }
    const found = await new FamousFirst(inner, fame).near(prague, 3000)
    expect(found.places.map((x) => x.id)).toEqual(['otm:1', 'otm:2'])
    expect(found.partial).toBe(true) // not kept for a month
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
