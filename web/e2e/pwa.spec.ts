import { expect, test } from '@playwright/test'

/** D07: the site installs as an app (manifest, icons, a service worker) and opens without a network. */

test.use({ serviceWorkers: 'allow' })

test('installable: the manifest and its icons are served and linked', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest')
  const manifest = await (await request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ name: 'Wander Buddy', start_url: '/', display: 'standalone' })
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes)
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']))
  expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
  for (const icon of manifest.icons) {
    const res = await request.get(icon.src)
    expect(res.status(), icon.src).toBe(200)
    expect(res.headers()['content-type']).toBe('image/png')
  }
})

test('opens without a network once visited', async ({ page, context }) => {
  await page.goto('/progress')
  await page.evaluate(() => navigator.serviceWorker.ready)
  // The first visit is not yet controlled: one more load puts the page under the worker and fills its cache.
  await page.reload()
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Прогрес' })).toBeVisible()
  await page.getByRole('button', { name: 'Пошук', exact: true }).click()
  await expect(page.getByText(/Привіт, я Вандер!/)).toBeVisible()
  await context.setOffline(false)
})

test('a new version keeps the app working offline (its files are not dropped with the old cache)', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  // A deploy: the page registers the worker of the next version, which takes over and drops the old page cache.
  await page.evaluate(async () => {
    const changed = new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }))
    await navigator.serviceWorker.register('/sw.js?v=next-version')
    await changed
  })
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).sort())).toEqual(['wb-next-version', 'wb-static'])
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText(/Привіт, я Вандер!/)).toBeVisible()
  await context.setOffline(false)
})

test('never stores an API answer, even one opened in the tab', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.goto('/api/health').catch(() => undefined)
  await page.goto('/')
  const stored = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname)
    return urls
  })
  expect(stored.filter((p) => p.startsWith('/api/'))).toEqual([])
})
