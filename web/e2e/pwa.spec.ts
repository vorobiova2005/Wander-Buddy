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
