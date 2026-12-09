import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { createApp } from './app.js'
import { PersistentMap, RateLimiter } from './cache.js'
import { DestinationService, PLACES_TTL_MS, type StoredPlaces } from './destinations.js'
import { createFoodProvider, createPlacesProvider, createWeatherProvider } from './enrichment/index.js'
import { FoodService } from './food.js'
import { createAiProvider } from './ai/index.js'
import { AccountService } from './accounts.js'
import { AiStatsLog } from './ai-stats.js'
import { createPgDb, migrate } from './db.js'
import { SettlingWeekService } from './settling-week.js'
import { todayIn } from './time.js'
import { COUNTRY_BOXES, ReachabilityService } from './reachability.js'
import { VerdictService } from './verdict.js'
import { createJourneyPlanner, createLocalityResolver, createTransitProvider, type Locality } from './transit/index.js'
import { createFareSearch } from './prices/index.js'
import { createStayPriceProviders, createStayProvider } from './stays/index.js'
import { TripService } from './trip.js'
import { APP_VERSION } from './version.js'

const port = Number(process.env.PORT ?? 8080)
const corsOrigins = process.env.CORS_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean)
// Facts that survive restarts (station → town). A Docker volume in production.
const stateDir = process.env.STATE_DIR ?? 'state'

const transit = createTransitProvider()
const locality = createLocalityResolver()
// One file per resolver: switching LOCALITY_RESOLVER never serves the old resolver's answers.
// v2: entries carry the town centre; v1 files (without it) are left alone and no longer read.
// A city district kept as a town before the fix of 02.12.2026 ("okres Bratislava IV") is dropped on start and
// looked up again; so is every town or village around Belgium kept before the D12e fixes of the same day (Gent was
// a "village", Schaerbeek a town of its own) - once: a marker file says it is done; every other entry stays.
const AROUND_BELGIUM = COUNTRY_BOXES.BE
const belgiumMarker = join(stateDir, `localities.${locality.name}.belgium-fix-2026-12-02`)
const belgiumFix = !existsSync(belgiumMarker)
const localityStore = new PersistentMap<Locality>(
  join(stateDir, `localities.${locality.name}.v2.json`),
  (l) =>
    /^(okres|obvod|so|powiat)\s/i.test(l.name) ||
    (belgiumFix &&
      l.kind !== 'city' &&
      l.center !== undefined &&
      l.center.lat >= AROUND_BELGIUM[0] &&
      l.center.lat <= AROUND_BELGIUM[2] &&
      l.center.lon >= AROUND_BELGIUM[1] &&
      l.center.lon <= AROUND_BELGIUM[3]),
)
if (belgiumFix) {
  try {
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(belgiumMarker, `${new Date().toISOString()}\n`)
  } catch (err) {
    console.warn(`Could not write ${belgiumMarker}: ${(err as Error).message}`) // the cleanup runs again next start
  }
}
// Where an origin may be (ISO codes, comma-separated). Germany for the coursework.
// D12 (02.12.2026): Austria, Latvia and Belgium too - every train and coach there, regional transport in Germany (reachability.ts)
const countries = (process.env.ORIGIN_COUNTRIES ?? 'DE,AT,LV,BE').split(',').map((c) => c.trim()).filter(Boolean)
const reachability = new ReachabilityService({ transit, locality, localityStore, countries })

const weather = createWeatherProvider()
const places = createPlacesProvider()
// Found places survive restarts and deploys (a month), one file per places provider.
// v2: entries also carry sightsTotal; v1 files (without it) are left alone and no longer read.
// Lists older than the places' month are dropped on start, so the file does not grow for ever.
const placesStore = new PersistentMap<StoredPlaces>(
  join(stateDir, `places.${places.name}.v2.json`),
  (stored) => Date.now() - stored.at > PLACES_TTL_MS,
)
const destinations = new DestinationService({ reachability, weather, places, placesStore, placesTtlMs: PLACES_TTL_MS })

const ai = createAiProvider()
// Every verdict asked of the AI - tries, problems, outcome (the diploma's research log); read via /api/admin/ai-stats.
const aiStats = new AiStatsLog(join(stateDir, 'ai-stats.v1.jsonl'))
const verdicts = new VerdictService({ destinations, ai, stats: aiStats })
const settlingWeek = new SettlingWeekService({ ai, stats: aiStats, today: () => todayIn() })
// "Travel Europe": journeys, ticket prices, places to sleep and to see, the AI's day plan (docs/trip.md).
const trips = new TripService({
  planner: createJourneyPlanner(),
  fares: createFareSearch(),
  stays: createStayProvider(),
  stayPrices: createStayPriceProviders(),
  places,
  ai,
  stats: aiStats,
})
// Unset or empty: no admin routes at all.
const adminToken = process.env.ADMIN_TOKEN?.trim() || undefined

// Accounts need the database (DATABASE_URL); without it the app runs as before, progress only in the browser.
const databaseUrl = process.env.DATABASE_URL?.trim() || undefined
const db = databaseUrl ? createPgDb(databaseUrl) : undefined
if (db) console.log(`database: ${await migrate(db)} migration(s) applied`)
const accounts = db ? new AccountService(db) : undefined
if (accounts) {
  await accounts.dropExpiredSessions()
  setInterval(() => void accounts.dropExpiredSessions().catch((err: Error) => console.warn(`sessions: ${err.message}`)), 86_400_000).unref()
}
// The site's address as users see it: Google sends them back there (PUBLIC_URL, default the production site).
const publicUrl = (process.env.PUBLIC_URL?.trim() || 'https://wander-buddy.zebaro.dev').replace(/\/$/, '')
if (!URL.canParse(publicUrl)) throw new Error(`PUBLIC_URL must be a full address like https://example.org, got "${publicUrl}"`)
const googleId = process.env.GOOGLE_CLIENT_ID?.trim()
const googleSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
const google =
  googleId && googleSecret
    ? { clientId: googleId, clientSecret: googleSecret, redirectUri: `${publicUrl}/api/auth/google/callback` }
    : undefined

// Lunch on the way (D14h): at most 60 new lookups a minute and 1 500 a day for the whole server - OpenTripMap gives
// 5 000 a day, and the places to see need the rest.
const foodProvider = createFoodProvider()
const food = foodProvider
  ? new FoodService({ food: foodProvider, limiter: new RateLimiter(60, 60_000), daily: new RateLimiter(1500, 24 * 3600_000) })
  : undefined

const app = createApp({
  corsOrigins,
  reachability,
  destinations,
  verdicts,
  aiStats,
  adminToken,
  settlingWeek,
  trips,
  food,
  accounts,
  google,
  publicOrigin: new URL(publicUrl).origin,
})
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    `Wander Buddy server v${APP_VERSION} on :${info.port} · transit=${transit.name} locality=${locality.name} ` +
      `weather=${weather.name} places=${places.name} ai=${ai ? `${ai.name}:${ai.model}` : 'none'} · accounts=${accounts ? (google ? 'password+google' : 'password') : 'off'} · ` +
      `${localityStore.size} known station localities`,
  )
})

// `docker stop` and a deploy send SIGTERM: finish the open requests and leave, instead of being killed after 10 s.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    console.log(`${signal}: closing`)
    server.close(() => void (db?.end() ?? Promise.resolve()).finally(() => process.exit(0)))
    // The web container's proxy keeps idle keep-alive connections open; they would hold close() until the fallback below.
    ;(server as { closeIdleConnections?: () => void }).closeIdleConnections?.()
    // Docker kills after 10 s: a long verdict still running is cut off, its search simply asks again.
    setTimeout(() => process.exit(0), 8_000).unref()
  })
}
