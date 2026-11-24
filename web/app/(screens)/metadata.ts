import type { Metadata } from 'next'
import { serverT } from '../../src/i18n/server'
import { parseRoute, type Route } from '../../src/lib/route'
import { screenDescription, screenTitle } from '../../src/lib/titles'

/** What a page's search params are in Next.js. */
export type SearchParams = Promise<Record<string, string | string[] | undefined>>

/** The title and description of a screen, also for link previews (Open Graph) - rendered by the server into the HTML. */
export function metadataFor(route: Route): Metadata {
  const title = screenTitle(route, serverT)
  const description = screenDescription(route, serverT)
  return {
    title,
    description,
    openGraph: { title, description, siteName: serverT('app.title'), locale: 'uk_UA', type: 'website' },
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
