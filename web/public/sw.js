/**
 * Wander Buddy's service worker: the app opens without a network.
 * - pages: from the network, the last copy when offline (any page has the app: it draws the screen itself);
 *   the last 30 pages are kept;
 * - /_next/static and icons: their names carry a content hash, so they are kept for good in one cache shared by all
 *   versions - a new version's worker never drops the files its own page has just loaded;
 * - /api: always the network - live trips, the account, never stored - except the "first 30 days" plan (pure data,
 *   last copy offline).
 * Pages and the plan live in a cache per app version (`?v=` of the registration); older ones go when a new one takes over.
 */
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev'
const PAGES = `wb-${VERSION}`
const STATIC = 'wb-static'
const MAX_PAGES = 30

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(PAGES).then((c) => c.add('/')).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('wb-') && k !== PAGES && k !== STATIC).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

/** Keeps a cache to its last `max` entries ("/" - the offline fallback - always stays). */
async function trim(cache, max) {
  const keys = (await cache.keys()).filter((r) => new URL(r.url).pathname !== '/')
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((r) => cache.delete(r)))
}

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(PAGES)
  try {
    const response = await fetch(request)
    if (response.ok) {
      await cache.put(request, response.clone())
      await trim(cache, MAX_PAGES)
    }
    return response
  } catch (err) {
    const cached = (await cache.match(request)) || (fallbackUrl && (await cache.match(fallbackUrl)))
    if (cached) return cached
    throw err
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname === '/api/settling/plan') return event.respondWith(networkFirst(request))
  // Nothing else of the API is ever stored - not even an /api address opened in the tab (the account's answers).
  if (url.pathname.startsWith('/api/')) return
  if (request.mode === 'navigate') return event.respondWith(networkFirst(request, '/'))
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) return event.respondWith(cacheFirst(request))
})
