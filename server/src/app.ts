import { LUNCH_KINDS, type FoodService } from './food.js'
import type { LunchKind } from './enrichment/types.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { AccountError, type AccountService } from './accounts.js'
import { summarize, type AiStatsLog } from './ai-stats.js'
import { ACCOUNT_STATUS, accountRoutes } from './auth-routes.js'
import type { GoogleConfig } from './google.js'
import type { DestinationService } from './destinations.js'
import type { ReachabilityQuery, ReachabilityService } from './reachability.js'
import { parseLang, type VerdictService } from './verdict.js'
import { BusyError } from './cache.js'
import { ALL_STEP_IDS, settlingPlan, type SettlingProfile } from './settling.js'
import type { SettlingWeekService } from './settling-week.js'
import { addDays, isValidDateTime, todayIn, zonedTimeToUtc, zoneOf } from './time.js'
import { UpstreamError } from './transit/types.js'
import { SUGGEST_COUNTRIES, SuggestRequestSchema } from './suggest/index.js'
import { requestProblem, TripRequestSchema, type TripService } from './trip.js'
import { APP_VERSION } from './version.js'

/**
 * Every API response is JSON.
 * Success: `{ "ok": true, ...payload }`.
 * Failure: `{ "ok": false, "error": { "code": "<machine_code>", "message": "<for logs>" } }`.
 */
export type ApiError = { ok: false; error: { code: string; message: string } }

const apiError = (code: string, message: string): ApiError => ({ ok: false, error: { code, message } })

/** Compares two secrets in constant time (hashes first, so the lengths do not leak either). */
const sameSecret = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

/** Production site and the web dev server (Next.js on :5173). Override with CORS_ORIGINS (comma-separated). */
export const DEFAULT_CORS_ORIGINS = ['https://wander-buddy.zebaro.dev', 'http://localhost:5173']

export const MAX_MINUTES = { min: 15, max: 180, default: 120 }

/** A trip day from yesterday (a search sent just before midnight) to 60 days ahead - as the date field offers. */
export const DATE_RANGE = { back: 1, ahead: 60 }

/** Longest station query: a name, not a text. */
export const MAX_QUERY_LENGTH = 100

export function createApp(
  options: {
    corsOrigins?: string[]
    reachability?: ReachabilityService
    destinations?: DestinationService
    verdicts?: VerdictService
    /** Today in Europe/Berlin (injectable for tests). */
    today?: () => string
    /** The AI research log and the token that guards it (ADMIN_TOKEN); both needed for /api/admin/ai-stats. */
    aiStats?: Pick<AiStatsLog, 'read'>
    adminToken?: string
    /** The AI's week plan of "the first 30 days". */
    settlingWeek?: SettlingWeekService
    /** Accounts (a database is configured): /api/auth/* and /api/progress; Google only with its client. */
    accounts?: AccountService
    google?: GoogleConfig
    /** The site's own origin (PUBLIC_URL), for changing requests to accounts; the CORS origins are allowed too. */
    publicOrigin?: string
    /** "Travel Europe": /api/cities and /api/trip. */
    trips?: Pick<TripService, 'findCities' | 'plan' | 'suggest'>
    /** Lunch on the way (D14h): /api/food. */
    food?: Pick<FoodService, 'near'>
  } = {},
) {
  const app = new Hono()

  // The site normally reaches the API through its own origin (Next.js passes /api on), so CORS only
  // matters for direct calls to the API from an allowed origin.
  app.use('/api/*', cors({ origin: options.corsOrigins ?? DEFAULT_CORS_ORIGINS, exposeHeaders: ['x-cache'] }))

  const api = new Hono()
  api.get('/health', (c) => c.json({ ok: true, version: APP_VERSION }))

  // "The first 30 days": the settling-in steps for a profile, in order, with due dates (docs/settling.md).
  // GET /api/settling/plan?arrival=YYYY-MM-DD&semesterStart=YYYY-MM-DD&citizenship=eu|non_eu&erasmus=true[&visaEnd=]
  const settlingProfile = (q: Record<string, string>): SettlingProfile | ApiError => {
    const isDate = (d: string | undefined) => d !== undefined && isValidDateTime(d, '12:00')
    if (!isDate(q.arrival) || !isDate(q.semesterStart) || (q.visaEnd !== undefined && !isDate(q.visaEnd))) {
      return apiError('bad_request', 'arrival, semesterStart (and visaEnd) must be real YYYY-MM-DD dates')
    }
    if (q.citizenship !== 'eu' && q.citizenship !== 'non_eu') return apiError('bad_request', 'citizenship must be eu or non_eu')
    return {
      arrival: q.arrival,
      semesterStart: q.semesterStart,
      citizenship: q.citizenship,
      erasmus: q.erasmus === 'true',
      ...(q.citizenship === 'non_eu' && q.visaEnd ? { visaEnd: q.visaEnd } : {}),
      // D12: the steps of Austria, Latvia or Belgium; anything else (or nothing) - Germany, as before
      ...(q.country === 'AT' || q.country === 'LV' || q.country === 'BE' ? { country: q.country } : {}),
      // only Latvia's and Belgium's steps depend on it - elsewhere it would split the week plan's cache for nothing
      ...((q.country === 'LV' || q.country === 'BE') && isDate(q.studyEnd) ? { studyEnd: q.studyEnd } : {}),
    }
  }
  api.get('/settling/plan', (c) => {
    const profile = settlingProfile(c.req.query())
    if ('ok' in profile) return c.json(profile, 400)
    return c.json({ ok: true, steps: settlingPlan(profile) })
  })

  // The next seven days laid out by the AI, checked against the graph (or by the rules): GET /api/settling/week?<profile>&done=id,id
  const week = options.settlingWeek
  if (week) {
    const known = ALL_STEP_IDS
    api.get('/settling/week', async (c) => {
      const profile = settlingProfile(c.req.query())
      if ('ok' in profile) return c.json(profile, 400)
      const done = new Set((c.req.query('done') ?? '').split(',').filter((id) => known.has(id)))
      return c.json({ ok: true, ...(await week.week(profile, done, parseLang(c.req.query('lang')))) })
    })
  }

  const today = options.today ?? (() => todayIn())

  // "Travel Europe" (docs/trip.md): cities by name, then the whole trip - journeys, prices, places to sleep and see,
  // the AI's day plan checked by ids (or ours).
  const trips = options.trips
  if (trips) {
    // GET /api/cities?q=Praha - cities and towns anywhere, for the trip's stops
    api.get('/cities', async (c) => {
      const q = (c.req.query('q') ?? '').trim()
      if (q.length < 2 || q.length > MAX_QUERY_LENGTH) {
        return c.json(apiError('bad_request', `q must have 2-${MAX_QUERY_LENGTH} characters`), 400)
      }
      return c.json({ ok: true, cities: await trips.findCities(q) })
    })

    // POST /api/trip/suggest, body: { home, days, countries: [ISO], countryCount, stops: [{city | null, nights}] } -
    // the rest of the route by our rules (docs/trip.md "Suggest a route"); no external source but the city names.
    api.post('/trip/suggest', async (c) => {
      const parsed = SuggestRequestSchema.safeParse(await c.req.json().catch(() => undefined))
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return c.json(apiError('bad_request', `${issue.path.join('.') || 'body'}: ${issue.message}`), 400)
      }
      return c.json({ ok: true, ...(await trips.suggest(parsed.data)), available: SUGGEST_COUNTRIES })
    })
    // GET /api/trip/countries - where a route can be suggested
    api.get('/trip/countries', (c) => c.json({ ok: true, countries: SUGGEST_COUNTRIES }))

    // POST /api/trip?lang=uk|en, body: { home, stops: [{city, nights}], start, returnHome, guests }
    api.post('/trip', async (c) => {
      const parsed = TripRequestSchema.safeParse(await c.req.json().catch(() => undefined))
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return c.json(apiError('bad_request', `${issue.path.join('.') || 'body'}: ${issue.message}`), 400)
      }
      const req = parsed.data
      if (!isValidDateTime(req.start, '12:00')) return c.json(apiError('bad_request', 'start must be a real YYYY-MM-DD date'), 400)
      const problem = requestProblem(req, today())
      if (problem) return c.json(apiError('bad_trip', problem), 400)
      return c.json({ ok: true, ...(await trips.plan(req, parseLang(c.req.query('lang')))) })
    })
  }

  // Lunch on the way (D14h): GET /api/food?lat=..&lon=..&kind=fast|cafe - the places to eat nearest to that point
  // of the walk, best first. Asked only when the traveller chooses a kind of lunch.
  const food = options.food
  if (food) {
    api.get('/food', async (c) => {
      const lat = Number(c.req.query('lat') || NaN)
      const lon = Number(c.req.query('lon') || NaN)
      const kind = c.req.query('kind') as LunchKind
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return c.json(apiError('bad_request', 'lat and lon must be valid coordinates'), 400)
      }
      if (!(LUNCH_KINDS as readonly string[]).includes(kind)) return c.json(apiError('bad_request', 'kind must be fast or cafe'), 400)
      const { places, cached } = await food.near({ lat, lon }, kind)
      c.header('x-cache', cached ? 'HIT' : 'MISS')
      return c.json({ ok: true, places })
    })
  }

  const reach = options.reachability
  if (reach) {
    // The real name of a town a search has found: GET /api/towns/hunfeld → { name: "Hünfeld" }; unknown → 404. For the
    // quest page's title and link preview (web/app/(screens)/quest/[city]/page.tsx).
    api.get('/towns/:id', (c) => {
      const name = reach.townName(c.req.param('id').slice(0, 120))
      return name ? c.json({ ok: true, name }) : c.json(apiError('not_found', 'No such town'), 404)
    })

    // Station search for the origin field: GET /api/stations?q=Fulda
    api.get('/stations', async (c) => {
      const q = (c.req.query('q') ?? '').trim()
      if (q.length < 2 || q.length > MAX_QUERY_LENGTH) {
        return c.json(apiError('bad_request', `q must have 2-${MAX_QUERY_LENGTH} characters`), 400)
      }
      return c.json({ ok: true, stations: await reach.findStations(q, 5) })
    })

    /**
     * The search both endpoints share:
     * from=Fulda | lat=..&lon=..  [&date=YYYY-MM-DD&time=HH:MM (the start's clock - zoneOf, default today 09:00)]
     * [&maxMinutes=15..180, default 120] [&villages=true]
     */
    const parseSearch = async (
      q: Record<string, string>,
    ): Promise<{ query: ReachabilityQuery; villages: boolean } | { error: ApiError; status: 400 | 404 }> => {
      const bad = (message: string, code = 'bad_request') => ({ error: apiError(code, message), status: 400 as const })
      const maxMinutes = q.maxMinutes === undefined ? MAX_MINUTES.default : Number(q.maxMinutes)
      if (!Number.isInteger(maxMinutes) || maxMinutes < MAX_MINUTES.min || maxMinutes > MAX_MINUTES.max) {
        return bad(`maxMinutes must be an integer ${MAX_MINUTES.min}-${MAX_MINUTES.max}`)
      }
      const now = today()
      const date = q.date ?? now
      const time = q.time ?? '09:00'
      if (!isValidDateTime(date, time)) return bad('date must be a real YYYY-MM-DD and time HH:MM')
      // ISO dates compare correctly as text.
      if (date < addDays(now, -DATE_RANGE.back) || date > addDays(now, DATE_RANGE.ahead)) {
        return bad(`date must be from yesterday to ${DATE_RANGE.ahead} days ahead`, 'date_out_of_range')
      }

      let origin
      if (q.lat !== undefined || q.lon !== undefined) {
        // Number('') is 0: an empty value must not become the point 0,0.
        const lat = q.lat?.trim() ? Number(q.lat) : NaN
        const lon = q.lon?.trim() ? Number(q.lon) : NaN
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
          return bad('lat and lon must be valid coordinates')
        }
        // the country decides the transport (D12); a point near a border - the student's profile country, if sent
        const country = reach.countryOfPoint({ lat, lon }, q.country)
        if (!country) return bad('The point is outside the supported countries', 'origin_outside')
        origin = { id: `${lat},${lon}`, name: '', lat, lon, country }
      } else if (q.from?.trim()) {
        origin = await reach.findOrigin(q.from)
        if (!origin) return { error: apiError('origin_not_found', `No station matches "${q.from}"`), status: 404 }
        // a station the geocoder gave no country (it happens): its country from the boxes - "Wien Hbf" must not
        // become a German regional search (D12)
        if (!origin.country) origin = { ...origin, country: reach.countryOfPoint(origin, q.country) ?? undefined }
      } else {
        return bad('Give from=<place> or lat and lon')
      }
      // the time is the clock at the start: 09:00 in Riga is 08:00 in Berlin
      return { query: { origin, departure: zonedTimeToUtc(date, time, zoneOf(origin.country)), maxMinutes }, villages: q.villages === 'true' }
    }

    // Towns reachable within the time (regional transport from Germany, every train and coach elsewhere): GET /api/reachable?<search>
    api.get('/reachable', async (c) => {
      const parsed = await parseSearch(c.req.query())
      if ('error' in parsed) return c.json(parsed.error, parsed.status)
      const { result, cached } = await reach.reachable(parsed.query)
      c.header('x-cache', cached ? 'HIT' : 'MISS')
      const cities = parsed.villages ? result.cities : result.cities.filter((city) => city.kind !== 'village')
      return c.json({ ok: true, provider: reach.providerName, ...result, cities })
    })

    // The same towns with the weather on the day and places to see: GET /api/destinations?<search>
    const dest = options.destinations
    if (dest) {
      api.get('/destinations', async (c) => {
        const parsed = await parseSearch(c.req.query())
        if ('error' in parsed) return c.json(parsed.error, parsed.status)
        const { result, cached } = await dest.destinations(parsed.query, { villages: parsed.villages })
        c.header('x-cache', cached ? 'HIT' : 'MISS')
        return c.json({ ok: true, provider: reach.providerName, ...result })
      })
    }

    // The AI verdict over the best towns: GET /api/verdict?<search>. Never fails because of the AI:
    // without it (no key, down, invalid answer) `verdict` is null and `fallback` is the formula's ranking.
    const verdicts = options.verdicts
    if (verdicts) {
      api.get('/verdict', async (c) => {
        const parsed = await parseSearch(c.req.query())
        if ('error' in parsed) return c.json(parsed.error, parsed.status)
        const { result, cached } = await verdicts.verdict(parsed.query, parseLang(c.req.query('lang')))
        c.header('x-cache', cached ? 'HIT' : 'MISS')
        return c.json({ ok: true, ...result })
      })
    }
  }

  // The AI research log for the owner: GET /api/admin/ai-stats?days=7, `Authorization: Bearer <ADMIN_TOKEN>`.
  // Without a token configured the route does not exist.
  const { aiStats, adminToken } = options
  if (aiStats && adminToken) {
    api.get('/admin/ai-stats', (c) => {
      if (!sameSecret(c.req.header('authorization') ?? '', `Bearer ${adminToken}`)) {
        return c.json(apiError('unauthorized', 'A valid admin token is required'), 401)
      }
      const days = c.req.query('days') === undefined ? 7 : Number(c.req.query('days'))
      if (!Number.isInteger(days) || days < 1 || days > 365) return c.json(apiError('bad_request', 'days must be an integer 1-365'), 400)
      const from = new Date(Date.now() - days * 86_400_000).toISOString()
      // The trip verdicts (the research question) by default; ?kind=week - the week plans of "the first 30 days";
      // ?kind=trip - the day plans of "Travel Europe".
      const asked = c.req.query('kind')
      const kind = asked === 'week' || asked === 'trip' ? asked : 'verdict'
      // One language at a time (Ukrainian by default - the series from before English stays comparable).
      const lang = parseLang(c.req.query('lang'))
      const entries = aiStats.read(from).filter((e) => (e.kind ?? 'verdict') === kind && (e.lang ?? 'uk') === lang)
      return c.json({ ok: true, kind, lang, ...summarize(entries, from) })
    })
  }

  if (options.accounts) {
    const origins = [...(options.corsOrigins ?? DEFAULT_CORS_ORIGINS), ...(options.publicOrigin ? [options.publicOrigin] : [])]
    api.route('/', accountRoutes({ accounts: options.accounts, origins, google: options.google }))
  }

  api.all('*', (c) => c.json(apiError('not_found', `No route ${c.req.method} ${c.req.path}`), 404))
  app.route('/api', api)

  app.notFound((c) => c.json(apiError('not_found', `No route ${c.req.method} ${c.req.path}`), 404))
  app.onError((err, c) => {
    if (err instanceof BusyError) {
      return c.json(apiError('busy', 'Too many new searches right now, try again in a minute'), 429)
    }
    if (err instanceof AccountError) return c.json(apiError(err.code, err.message), ACCOUNT_STATUS[err.code])
    if (err instanceof UpstreamError) {
      console.warn(err.message)
      return c.json(apiError('upstream_unavailable', 'A data source did not answer'), 502)
    }
    console.error(err)
    return c.json(apiError('internal', 'Internal server error'), 500)
  })

  return app
}
