import { TtlCache } from '../cache.js'
import { USER_AGENT } from '../transit/index.js'
import { FlixBus } from './flixbus.js'
import { cityKey, type HttpOptions } from './http.js'
import { Kiwi } from './kiwi.js'
import { RegioJet } from './regiojet.js'
import { Trenitalia } from './trenitalia.js'
import type { Fare, FareProvider, FareQuery, TravelMode } from './types.js'

export * from './types.js'

/**
 * The registry of price sources. To add one: implement FareProvider in its own file and add a line here.
 * To change which sources are asked, or their order: FARES_FLIGHT / FARES_TRAIN / FARES_BUS (comma-separated),
 * no code change. A source in a list is asked only when the ones before it found nothing or failed.
 */
const registry: Record<string, (http: HttpOptions) => FareProvider> = {
  kiwi: (http) => new Kiwi(http),
  flixbus: (http) => new FlixBus(http),
  regiojet: (http) => new RegioJet(http),
  trenitalia: (http) => new Trenitalia(http),
}

export const DEFAULT_CHAINS: Record<TravelMode, string[]> = {
  flight: ['kiwi'],
  // national railways first (the only ones that know their own trains), then what crosses borders
  train: ['trenitalia', 'regiojet', 'flixbus'],
  bus: ['flixbus', 'regiojet'],
}

const MODES: TravelMode[] = ['flight', 'train', 'bus']
const VARIABLES: Record<TravelMode, string> = { flight: 'FARES_FLIGHT', train: 'FARES_TRAIN', bus: 'FARES_BUS' }

/** What happened with one source for one query - for the logs, the journal and "prices from ..." in the app. */
export type FareAttempt = {
  mode: TravelMode
  source: string
  outcome: 'found' | 'none' | 'not-covered' | 'failed'
  message?: string
}

export type FareResult = {
  /** Cheapest first within each mode. */
  fares: Fare[]
  attempts: FareAttempt[]
}

/** Asks the sources of each mode in their order, the modes side by side. */
export class FareSearch {
  /** One answer per source and query: a source in two lists (RegioJet: trains and coaches) is asked once. */
  private readonly answers: TtlCache<Promise<Fare[]>>

  /**
   * @param modeDeadlineMs the time one mode's whole chain may take: a hanging source would otherwise cost
   *   its own timeout per request (city lookup + search) before the next source is even asked.
   */
  constructor(
    private readonly chains: Record<TravelMode, FareProvider[]>,
    ttlMs = 30 * 60_000,
    private readonly modeDeadlineMs = 20_000,
  ) {
    this.answers = new TtlCache(ttlMs, 2000)
  }

  async search(query: FareQuery): Promise<FareResult> {
    const perMode = await Promise.all(MODES.map((mode) => this.searchMode(mode, query)))
    return { fares: perMode.flatMap((m) => m.fares), attempts: perMode.flatMap((m) => m.attempts) }
  }

  private async searchMode(mode: TravelMode, query: FareQuery): Promise<FareResult> {
    const attempts: FareAttempt[] = []
    const deadline = Date.now() + this.modeDeadlineMs
    for (const provider of this.chains[mode]) {
      if (!provider.covers(query)) {
        attempts.push({ mode, source: provider.name, outcome: 'not-covered' })
        continue
      }
      const left = deadline - Date.now()
      if (left <= 0) {
        attempts.push({ mode, source: provider.name, outcome: 'failed', message: 'out of time' })
        continue
      }
      try {
        const fares = (await withTimeout(this.ask(provider, query), left)).filter((f) => f.mode === mode)
        if (fares.length > 0) {
          attempts.push({ mode, source: provider.name, outcome: 'found' })
          return { fares: fares.sort((a, b) => a.price.amount - b.price.amount), attempts }
        }
        attempts.push({ mode, source: provider.name, outcome: 'none' })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`fares: ${provider.name} failed for ${query.from.name} → ${query.to.name}: ${message}`)
        attempts.push({ mode, source: provider.name, outcome: 'failed', message })
      }
    }
    return { fares: [], attempts }
  }

  private ask(provider: FareProvider, q: FareQuery): Promise<Fare[]> {
    const key = [provider.name, cityKey(q.from), cityKey(q.to), q.date].join('|')
    const cached = this.answers.get(key)
    if (cached) return cached
    const answer = provider.fares(q)
    this.answers.set(key, answer)
    answer.catch(() => this.answers.set(key, answer, 0)) // a failure is not remembered: the next search asks again
    return answer
  }
}

/** The answer, or an "out of time" failure; the source's own request still ends on its own timeout. */
function withTimeout<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('out of time')), ms)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}

/** The chain for each mode from FARES_* (or the defaults); an unknown name stops the server at start. */
export function createFareSearch(env: Record<string, string | undefined> = process.env, http?: HttpOptions): FareSearch {
  const options = http ?? { userAgent: USER_AGENT }
  const made = new Map<string, FareProvider>()
  const chains = {} as Record<TravelMode, FareProvider[]>
  for (const mode of MODES) {
    const listed = env[VARIABLES[mode]]
    const names = listed === undefined ? DEFAULT_CHAINS[mode] : listed.split(',').map((n) => n.trim()).filter(Boolean)
    chains[mode] = names.map((name) => {
      const make = registry[name]
      if (!make) throw new Error(`${VARIABLES[mode]}: ${name} is unknown; known: ${Object.keys(registry).join(', ')}`)
      if (!made.has(name)) made.set(name, make(options))
      return made.get(name) as FareProvider
    })
  }
  return new FareSearch(chains)
}
