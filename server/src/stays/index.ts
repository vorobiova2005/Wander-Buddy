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
  liteapi: (env) => (env.LITEAPI_KEY?.trim() ? new LiteApi(env.LITEAPI_KEY.trim(), { userAgent: USER_AGENT }) : null),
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
