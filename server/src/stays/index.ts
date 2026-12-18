import { RateLimiter } from '../cache.js'
import { USER_AGENT } from '../transit/index.js'
import { Hostelworld } from './hostelworld.js'
import { LiteApi } from './liteapi.js'
import { Photon } from './photon.js'
import type { StayPriceProvider, StayProvider } from './types.js'

export * from './types.js'
export * from './links.js'

/**
 * The registry of sources of places to sleep (with no prices: OpenStreetMap). To add one: implement StayProvider
 * in its own file, add a line here, set STAYS_PROVIDER.
 */
const registry: Record<string, () => StayProvider> = {
  photon: () => new Photon({ userAgent: USER_AGENT }),
}

export function createStayProvider(name = process.env.STAYS_PROVIDER ?? 'photon'): StayProvider {
  const make = registry[name]
  if (!make) throw new Error(`STAYS_PROVIDER=${name} is unknown; known: ${Object.keys(registry).join(', ')}`)
  return make()
}

/**
 * The registry of sources of live prices of places to sleep. To add one: implement StayPriceProvider in its own
 * file, add a line here; STAY_PRICES lists the ones in use (default: all). A source that needs a key and has none
 * is left out, with a line in the log - the trip still runs, the traveller types the price.
 */
const priceRegistry: Record<string, (env: NodeJS.ProcessEnv) => StayPriceProvider | null> = {
  hostelworld: () => new Hostelworld({ userAgent: USER_AGENT }),
  liteapi: (env) => {
    const key = env.LITEAPI_KEY?.trim()
    if (!key) return null
    const perDay = liteApiDailyLimit(env)
    // the server log only, never the site: which key is in use and how far it may go
    console.log(`stays: liteapi on - ${key.startsWith('sand_') ? 'SANDBOX key' : 'production key'}, at most ${perDay} searches a day`)
    return new LiteApi(key, { userAgent: USER_AGENT }, new RateLimiter(perDay, 24 * 3600_000))
  },
}

/** LITEAPI_DAILY_LIMIT: searches in 24 hours (default 100; the cache keeps a city and its dates for 3 hours). */
export function liteApiDailyLimit(env: NodeJS.ProcessEnv): number {
  const n = Number(env.LITEAPI_DAILY_LIMIT)
  return Number.isInteger(n) && n > 0 ? n : 100
}

export function createStayPriceProviders(env: NodeJS.ProcessEnv = process.env): StayPriceProvider[] {
  const names = (env.STAY_PRICES ?? Object.keys(priceRegistry).join(','))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return names.flatMap((name) => {
    const make = priceRegistry[name]
    if (!make) throw new Error(`STAY_PRICES has "${name}"; known: ${Object.keys(priceRegistry).join(', ')}`)
    const provider = make(env)
    if (!provider) console.warn(`stays: ${name} is off - no key (LITEAPI_KEY)`)
    return provider ? [provider] : []
  })
}
