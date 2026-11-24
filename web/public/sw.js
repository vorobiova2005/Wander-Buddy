/**
 * Wander Buddy's service worker: the app opens without a network.
 * - pages: from the network, the last copy when offline (any page has the app: it draws the screen itself);
 * - /_next/static: hashed files, kept for good once fetched;
 * - /api: always the network - live trips, the account - except the "first 30 days" plan (pure data, last copy offline).
 * One cache per app version (`?v=` of the registration); older ones are dropped when a new version takes over.
 */
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev'
const CACHE = `wb-${VERSION}`

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('wb-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE)
  try {
    const response = await fetch(request)
    if (response.ok) await cache.put(request, response.clone())
    return response
  } catch (err) {
    const cached = (await cache.match(request)) || (fallbackUrl && (await cache.match(fallbackUrl)))
    if (cached) return cached
    throw err
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE)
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
  if (request.mode === 'navigate') return event.respondWith(networkFirst(request, '/'))
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) return event.respondWith(cacheFirst(request))
  if (url.pathname === '/api/settling/plan') return event.respondWith(networkFirst(request))
})
