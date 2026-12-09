import type { Metadata } from 'next'
import { serverT } from '../../src/i18n/server'
import { parseRoute, type Route } from '../../src/lib/route'
import { screenDescription, screenTitle } from '../../src/lib/titles'

/** What a page's search params are in Next.js. */
export type SearchParams = Promise<Record<string, string | string[] | undefined>>

/** The title and description of a screen, also for link previews (Open Graph) - rendered by the server into the HTML. */
export function metadataFor(route: Route, town?: string | null): Metadata {
  const title = screenTitle(route, serverT, town)
  const description = screenDescription(route, serverT, town)
  return {
    title,
    description,
    openGraph: { title, description, siteName: serverT('app.title'), locale: 'uk_UA', type: 'website' },
  }
}

/**
 * The real name of a quest's town from the API (`/api/towns/:id`): a name; null - no search ever found such a town;
 * undefined - the API did not answer in time (the name is then read from the id, as before).
 */
export async function townName(id: string): Promise<string | null | undefined> {
  try {
    const res = await fetch(`${process.env.API_URL ?? 'http://localhost:8080'}/api/towns/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(1500),
    })
    if (res.status === 404) return null
    const body = (await res.json()) as { name?: unknown }
    return res.ok && typeof body.name === 'string' ? body.name : undefined
  } catch {
    return undefined
  }
}

/**
 * The screen the app will show for this URL - by the app's own rules (`parseRoute`), so the server never names a
 * screen the browser does not show: a broken search in a link is the search form for both. A repeated key counts
 * by its first value, as `URLSearchParams.get` in the browser.
 */
export async function routeOf(path: string, searchParams: SearchParams): Promise<Route> {
  const query = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) {
    const first = Array.isArray(v) ? v[0] : v
    if (first !== undefined) query.set(k, first)
  }
  return parseRoute(`${path}?${query}`)
}
