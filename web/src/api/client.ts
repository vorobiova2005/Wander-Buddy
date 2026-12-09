import type { Interest } from '../lib/interests'
import { QUEST_HOURS } from '../lib/quest'
import type { SettlingProfile } from '../lib/progress'
import type { AccountUser, City, Destinations, Place, PlannedStep, Station, SuggestRequest, Suggestion, TripAnswer, TripRequest, VerdictAnswer, WeekAnswer } from './types'

/** What the user searched for; it is also the URL of the results (lib/router.ts), so a search can be shared. */
export type Search = {
  /** A station or town name, or empty when the origin is a point (lat/lon). */
  from: string
  lat?: number
  lon?: number
  /** YYYY-MM-DD, Europe/Berlin. */
  date: string
  /** HH:MM, Europe/Berlin. */
  time: string
  maxMinutes: number
  /** For "my place" near a border (Salzburg, Passau): the student's country - it decides the transport (D12). */
  country?: string
  /** Hours to spend in the town (2-10, D14d): the quest gets as many places; none - 6. Only the app reads it. */
  hours?: number
  /** Kinds of places liked (D14e): they come first in the quest; none - every kind. Only the app reads it. */
  interests?: Interest[]
}

/** A failed call: `code` is the server's error code, or `network` / `bad_answer`. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** The whole answer of a failed call (a 409 carries the newer progress). */
    readonly body?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export function searchParams(s: Search): URLSearchParams {
  const p = new URLSearchParams()
  if (s.lat !== undefined && s.lon !== undefined) {
    p.set('lat', s.lat.toFixed(4))
    p.set('lon', s.lon.toFixed(4))
  } else {
    p.set('from', s.from)
  }
  p.set('date', s.date)
  p.set('time', s.time)
  p.set('maxMinutes', String(s.maxMinutes))
  if (s.country && s.lat !== undefined) p.set('country', s.country)
  // the default is left out: the links of before stay the same
  if (s.hours !== undefined && s.hours !== QUEST_HOURS.default) p.set('hours', String(s.hours))
  if (s.interests?.length) p.set('interests', s.interests.join(','))
  return p
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  return call<T>('GET', path, undefined, signal)
}

async function call<T>(method: string, path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      signal,
      headers: { Accept: 'application/json', ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError('network', 'The server did not answer')
  }
  let body: { ok?: boolean; error?: { code: string; message: string } } & T
  try {
    body = await res.json()
  } catch {
    throw new ApiError('bad_answer', `HTTP ${res.status}`)
  }
  if (!res.ok || body.ok === false) {
    throw new ApiError(body.error?.code ?? 'bad_answer', body.error?.message ?? `HTTP ${res.status}`, body)
  }
  return body
}

export const api = {
  stations: (q: string, signal?: AbortSignal) =>
    get<{ stations: Station[] }>(`/api/stations?q=${encodeURIComponent(q)}`, signal).then((b) => b.stations),
  destinations: (s: Search, signal?: AbortSignal) =>
    get<Destinations>(`/api/destinations?${searchParams(s)}`, signal),
  /** `lang` - the app's language: the AI writes its texts in it. */
  verdict: (s: Search, lang: string, signal?: AbortSignal) => get<VerdictAnswer>(`/api/verdict?${searchParams(s)}&lang=${lang}`, signal),
  /** `where` - from the student's profile (D12): the country's steps; Latvia's registration depends on the study end. */
  settlingPlan: (p: SettlingProfile, where: SettlingWhere, signal?: AbortSignal) =>
    get<{ steps: PlannedStep[] }>(`/api/settling/plan?${profileParams(p, where)}`, signal).then((b) => b.steps),
  settlingWeek: (p: SettlingProfile, where: SettlingWhere, done: string[], lang: string, signal?: AbortSignal) =>
    get<WeekAnswer>(`/api/settling/week?${profileParams(p, where)}&done=${encodeURIComponent(done.join(','))}&lang=${lang}`, signal),
  /** "Travel Europe": cities and towns anywhere, for the trip's stops. */
  cities: (q: string, signal?: AbortSignal) =>
    get<{ cities: City[] }>(`/api/cities?q=${encodeURIComponent(q)}`, signal).then((b) => b.cities),
  /** The whole trip: journeys, prices, places to sleep and see, the day plan (the AI's or ours). */
  trip: (req: TripRequest, lang: string, signal?: AbortSignal) => call<TripAnswer>('POST', `/api/trip?lang=${lang}`, req, signal),
  /** The rest of the route from the days, the countries and the stops already put in. */
  suggestTrip: (req: SuggestRequest) => call<Suggestion>('POST', '/api/trip/suggest', req),
  /** Where a route can be suggested (ISO codes). */
  tripCountries: () => get<{ countries: string[] }>('/api/trip/countries').then((b) => b.countries),
  /** Lunch on the way (D14h): the places to eat nearest to a point of the walk, best first. */
  food: (p: { lat: number; lon: number }, kind: 'fast' | 'cafe', signal?: AbortSignal) =>
    get<{ places: Place[] }>(`/api/food?lat=${p.lat.toFixed(5)}&lon=${p.lon.toFixed(5)}&kind=${kind}`, signal).then((b) => b.places),
}

/** Where the student is, from the profile (D12): the country and the last day of studies. */
export type SettlingWhere = { country: string; studyEnd?: string }

function profileParams(p: SettlingProfile, { country, studyEnd }: SettlingWhere): URLSearchParams {
  const q = new URLSearchParams({ arrival: p.arrival, semesterStart: p.semesterStart, citizenship: p.citizenship, erasmus: String(p.erasmus) })
  if (p.citizenship === 'non_eu' && p.visaEnd) q.set('visaEnd', p.visaEnd)
  // the steps of the profile's country (D12); Germany - nothing sent, as before
  if (country !== 'DE') q.set('country', country)
  if (studyEnd) q.set('studyEnd', studyEnd)
  return q
}

type SignedIn = { user: AccountUser }
type WithCode = SignedIn & { recoveryCode: string }

/** Accounts (docs/accounts.md): the session is an HttpOnly cookie the browser sends by itself. */
export const accountApi = {
  me: () => get<{ user: AccountUser | null; methods: { password: boolean; google: boolean } }>('/api/auth/me'),
  register: (b: { email: string; password: string; name?: string }) => call<WithCode>('POST', '/api/auth/register', b),
  login: (b: { email: string; password: string }) => call<SignedIn>('POST', '/api/auth/login', b),
  recover: (b: { email: string; recoveryCode: string; newPassword: string }) => call<WithCode>('POST', '/api/auth/recover', b),
  logout: (everywhere = false) => call<object>('POST', '/api/auth/logout', { everywhere }),
  password: (b: { current?: string; next: string }) => call<{ recoveryCode?: string }>('POST', '/api/auth/password', b),
  recoveryCode: (password?: string) => call<{ recoveryCode: string }>('POST', '/api/auth/recovery-code', { password }),
  remove: (password?: string) => call<object>('DELETE', '/api/auth/account', { password }),
  progress: () => get<{ data: unknown; revision: number }>('/api/progress'),
  saveProgress: (data: unknown, revision: number) => call<{ revision: number }>('PUT', '/api/progress', { data, revision }),
}
