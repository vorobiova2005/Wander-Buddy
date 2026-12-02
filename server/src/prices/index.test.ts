import { describe, expect, it, vi } from 'vitest'
import { createFareSearch, FareSearch } from './index.js'
import type { Fare, FareProvider, FareQuery, TravelMode } from './types.js'

const query: FareQuery = {
  from: { name: 'Praha', country: 'CZ', lat: 50.08, lon: 14.43 },
  to: { name: 'Wien', country: 'AT', lat: 48.2, lon: 16.37 },
  date: '2026-12-05',
}

const fare = (source: string, mode: TravelMode, amount: number): Fare => ({
  source,
  mode,
  price: { amount, currency: 'EUR' },
  departure: '2026-12-05T08:00:00+01:00',
  arrival: '2026-12-05T12:00:00+01:00',
  transfers: 0,
  carriers: [source],
  url: `https://${source}.example`,
})

function provider(name: string, modes: TravelMode[], answer: () => Promise<Fare[]>, covers = true): FareProvider & { fares: ReturnType<typeof vi.fn> } {
  return { name, modes, covers: () => covers, fares: vi.fn(answer) }
}

const none: FareProvider[] = []

describe('FareSearch', () => {
  it('stops at the first source that found something, cheapest first', async () => {
    const first = provider('first', ['train'], async () => [fare('first', 'train', 50), fare('first', 'train', 30)])
    const second = provider('second', ['train'], async () => [fare('second', 'train', 10)])
    const result = await new FareSearch({ flight: none, train: [first, second], bus: none }).search(query)
    expect(result.fares.map((f) => f.price.amount)).toEqual([30, 50])
    expect(second.fares).not.toHaveBeenCalled()
    expect(result.attempts).toEqual([{ mode: 'train', source: 'first', outcome: 'found' }])
  })

  it('falls back when a source fails, finds nothing or does not cover the route', async () => {
    const broken = provider('broken', ['train'], async () => {
      throw new Error('HTTP 503')
    })
    const national = provider('national', ['train'], async () => [], false)
    const empty = provider('empty', ['train'], async () => [])
    const last = provider('last', ['train'], async () => [fare('last', 'train', 40)])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await new FareSearch({ flight: none, train: [broken, national, empty, last], bus: none }).search(query)
    expect(result.fares.map((f) => f.source)).toEqual(['last'])
    expect(result.attempts.map((a) => a.outcome)).toEqual(['failed', 'not-covered', 'none', 'found'])
    expect(result.attempts[0].message).toBe('HTTP 503')
    expect(national.fares).not.toHaveBeenCalled()
  })

  it('asks a source that sits in two lists once, and gives each mode its own fares', async () => {
    const both = provider('both', ['train', 'bus'], async () => [fare('both', 'train', 33), fare('both', 'bus', 20)])
    const result = await new FareSearch({ flight: none, train: [both], bus: [both] }).search(query)
    expect(both.fares).toHaveBeenCalledTimes(1)
    expect(result.fares.map((f) => `${f.mode}:${f.price.amount}`).sort()).toEqual(['bus:20', 'train:33'])
  })

  it('does not remember a failure: the next search asks again', async () => {
    let calls = 0
    const flaky = provider('flaky', ['bus'], async () => {
      calls += 1
      if (calls === 1) throw new Error('timeout')
      return [fare('flaky', 'bus', 15)]
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const search = new FareSearch({ flight: none, train: none, bus: [flaky] })
    expect((await search.search(query)).fares).toEqual([])
    expect((await search.search(query)).fares).toHaveLength(1)
  })
})

describe('FareSearch time limit', () => {
  it('a hanging source does not hold the chain past the mode deadline', async () => {
    const hanging = provider('hanging', ['train'], () => new Promise<Fare[]>(() => {}))
    const next = provider('next', ['train'], async () => [fare('next', 'train', 25)])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const started = Date.now()
    const result = await new FareSearch({ flight: none, train: [hanging, next], bus: none }, 60_000, 50).search(query)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(result.attempts).toEqual([
      { mode: 'train', source: 'hanging', outcome: 'failed', message: 'out of time' },
      { mode: 'train', source: 'next', outcome: 'failed', message: 'out of time' },
    ])
  })

  it('keeps apart two towns with one name in the answers cache', async () => {
    const towns = provider('towns', ['bus'], async () => [fare('towns', 'bus', 10)])
    const search = new FareSearch({ flight: none, train: none, bus: [towns] })
    await search.search(query)
    await search.search({ ...query, from: { ...query.from, lat: 49.0, lon: 17.0 } })
    expect(towns.fares).toHaveBeenCalledTimes(2)
  })
})

describe('createFareSearch', () => {
  it('builds the chains from FARES_* - reorder or drop a source without code', async () => {
    const http = { userAgent: 'Test/1.0', fetch: vi.fn(async () => new Response('[]')) as unknown as typeof fetch }
    const search = createFareSearch({ FARES_FLIGHT: '', FARES_TRAIN: 'regiojet', FARES_BUS: 'flixbus' }, http)
    const result = await search.search(query)
    expect(result.attempts.map((a) => `${a.mode}:${a.source}`)).toEqual(['train:regiojet', 'bus:flixbus'])
  })

  it('stops at start on an unknown source name', () => {
    expect(() => createFareSearch({ FARES_TRAIN: 'trainline' })).toThrow(/FARES_TRAIN: trainline is unknown/)
  })
})
