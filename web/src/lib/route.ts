import { readInterests } from './interests'
import { QUEST_HOURS } from './quest'
import type { Search } from '../api/client'
import { searchParams } from '../api/client'

/**
 * The screens and their URLs - pure functions, no browser and no React: the Next.js pages read them on the server
 * (titles, link previews), the app in the browser (router.ts).
 */
export type Route =
  | { name: 'search' }
  | { name: 'results'; search: Search }
  | { name: 'quest'; search: Search; cityId: string }
  | { name: 'progress' }
  | { name: 'account' }
  | { name: 'settle' }
  | { name: 'europe' }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * A link's search, or null when it is malformed. A day long gone is still a search: the server answers
 * "date_out_of_range" and the results screen says why - better than silently dropping the user on the search form.
 */
export function readSearch(p: URLSearchParams): Search | null {
  const date = p.get('date') ?? ''
  const time = p.get('time') ?? ''
  const maxMinutes = Number(p.get('maxMinutes'))
  if (!DATE.test(date) || !TIME.test(time) || !Number.isInteger(maxMinutes) || maxMinutes < 15 || maxMinutes > 180) return null
  const h = Number(p.get('hours'))
  const liked = readInterests(p.get('interests'))
  const extras = {
    ...(Number.isInteger(h) && h >= QUEST_HOURS.min && h <= QUEST_HOURS.max ? { hours: h } : {}),
    ...(liked.length ? { interests: liked } : {}),
  }
  const lat = p.get('lat'), lon = p.get('lon')
  if (lat !== null && lon !== null) {
    const la = lat.trim() ? Number(lat) : NaN, lo = lon.trim() ? Number(lon) : NaN
    if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return null
    const country = p.get('country') ?? ''
    return { from: '', lat: la, lon: lo, date, time, maxMinutes, ...(/^[A-Z]{2}$/.test(country) ? { country } : {}), ...extras }
  }
  const from = (p.get('from') ?? '').trim()
  return from ? { from, date, time, maxMinutes, ...extras } : null
}

/** "/results?from=…" (a path with its query) → the screen. Anything unknown → the search. */
export function parseRoute(url: string): Route {
  const [rawPath, query = ''] = url.replace(/^#/, '').split('?')
  const path = rawPath.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(query)
  if (path === '/progress') return { name: 'progress' }
  if (path === '/account') return { name: 'account' }
  if (path === '/start') return { name: 'settle' }
  if (path === '/europe') return { name: 'europe' }
  const search = readSearch(params)
  if (path === '/results' && search) return { name: 'results', search }
  const quest = /^\/quest\/([^/]+)$/.exec(path)
  if (quest && search) {
    const cityId = decodeOrNull(quest[1])
    if (cityId) return { name: 'quest', search, cityId }
  }
  return { name: 'search' }
}

/** A link cut off in a messenger ("%E0") must not crash the app. */
function decodeOrNull(s: string): string | null {
  try {
    return decodeURIComponent(s)
  } catch {
    return null
  }
}

export function routeUrl(route: Route): string {
  switch (route.name) {
    case 'search':
      return '/'
    case 'progress':
      return '/progress'
    case 'account':
      return '/account'
    case 'settle':
      return '/start'
    case 'europe':
      return '/europe'
    case 'results':
      return `/results?${searchParams(route.search)}`
    case 'quest':
      return `/quest/${encodeURIComponent(route.cityId)}?${searchParams(route.search)}`
  }
}
