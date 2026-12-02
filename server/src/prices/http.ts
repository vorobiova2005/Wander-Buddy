import { UpstreamError } from '../transit/types.js'

export type HttpOptions = {
  userAgent: string
  timeoutMs?: number
  fetch?: typeof fetch
}

/** One JSON request to a price source; any failure becomes an UpstreamError named after the source. */
export async function requestJson<T>(
  source: string,
  options: HttpOptions,
  url: string,
  init: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const doFetch = options.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(url, {
      method: init.method ?? 'GET',
      headers: {
        'User-Agent': options.userAgent,
        Accept: 'application/json',
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    })
  } catch (error) {
    throw new UpstreamError(source, error instanceof Error ? error.message : 'request failed')
  }
  if (!response.ok) throw new UpstreamError(source, `HTTP ${response.status}`)
  try {
    return (await response.json()) as T
  } catch {
    throw new UpstreamError(source, 'the answer is not JSON')
  }
}

/** Straight-line distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/** Case- and accent-insensitive comparison of place names ("Wien" / "wien", "Praha" / "PRAHA"). */
export function sameName(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
  return norm(a) === norm(b)
}

/**
 * A cache key for a city: name, country and position rounded to ~10 km, so two towns with one name
 * (Neustadt, Halle) never share a source's id or its answer.
 */
export function cityKey(city: { name: string; country: string; lat: number; lon: number }): string {
  return `${city.name}|${city.country}|${city.lat.toFixed(1)}|${city.lon.toFixed(1)}`
}
