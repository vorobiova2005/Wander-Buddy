import { USER_AGENT } from '../transit/index.js'
import { Photon } from './photon.js'
import type { StayProvider } from './types.js'

export * from './types.js'
export * from './links.js'

/**
 * The registry of sources of places to sleep. To add one (a source with live prices): implement StayProvider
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
