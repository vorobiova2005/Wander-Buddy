import { expect, test, type Page } from '@playwright/test'
import { fakeApi } from '../src/test/fixtures'

/**
 * The step-07 criterion: choose a town → results → complete a quest → the experience grows.
 * Runs on a phone (bottom bar) and on a desktop (top bar).
 */

async function answerApiFromFixtures(page: Page) {
  const api = fakeApi()
  // Only the server's /api/... - not the app's own modules under /src/api/.
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const url = new URL(route.request().url())
    const res = await api(url.pathname + url.search)
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
  })
  // No map tiles from openstreetmap.org in tests: polite to OSM and independent of the network.
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
}

test.beforeEach(async ({ page }) => {
  await answerApiFromFixtures(page)
})

test('choose a town, open its quest, complete steps - XP and the visited town are saved', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/Привіт, я Вандер!/)).toBeVisible()

  // Where from: type, pick the suggested station.
  await page.getByRole('combobox').fill('Ful')
  await page.getByRole('option', { name: 'Fulda' }).click()
  await expect(page.getByRole('combobox')).toHaveValue('Fulda')
  await page.getByRole('button', { name: 'Знайти поїздки' }).click()

  // Results: the AI's top 3 and the map with its pins.
  await expect(page).toHaveURL(/\/results\?from=Fulda/)
  await expect(page.getByText('Готові до пригод? Ходімо!')).toBeVisible()
  const map = page.getByRole('region', { name: 'Мапа досяжних міст' })
  await expect(map).toBeVisible()
  // The start, the top 3 and the 4th town - the other towns stay off the map until their list is open.
  await expect(map.locator('.wb-pin--top')).toHaveCount(3)
  await expect(map.locator('.wb-pin--origin')).toHaveCount(1)
  await expect(map.locator('.wb-pin--dot')).toHaveCount(0)
  await page.getByRole('button', { name: /^Місце 1: Hünfeld/ }).click()

  // The quest.
  await expect(page.getByRole('heading', { name: 'Квест: День у Hünfeld' })).toBeVisible()
  await expect(page.getByText('0 / 3 · +0 XP')).toBeVisible()
  // the day on foot (D14f): the way from each step to the next place
  await expect(page.getByText(/хв пішки до наступного місця/).first()).toBeVisible()
  const next = page.getByRole('button', { name: 'Позначити крок виконаним' })
  await next.click()
  await next.click()
  await expect(page.getByText('2 / 3 · +30 XP')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Вандер тримає величезний брецель' })).toBeVisible()
  await next.click()
  await expect(page.getByText('Квест пройдено! 🎉')).toBeVisible()
  await expect(next).toHaveCount(0)

  // Progress, through the navigation of this screen size.
  await page.getByRole('button', { name: 'Прогрес', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Прогрес' })).toBeVisible()
  await expect(page.getByText('45 / 50 XP')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Мапа відвіданих міст' }).locator('.wb-pin--top')).toHaveCount(1)

  // A reload keeps it: the progress lives in this browser.
  await page.reload()
  await expect(page.getByText('45 / 50 XP')).toBeVisible()
})

test('the layout fits the screen: no sideways scrolling, the right navigation', async ({ page }, info) => {
  const screens = [
    '/',
    '/results?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120',
    '/quest/hunfeld?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120',
    '/progress',
  ]
  // The phone project also tries the narrowest common Android width.
  const widths = info.project.name === 'phone' ? [page.viewportSize()!.width, 360] : [page.viewportSize()!.width]
  for (const width of widths) {
    await page.setViewportSize({ width, height: page.viewportSize()!.height })
    for (const url of screens) {
      await page.goto(url)
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, `sideways scroll on ${url} at ${width} px`).toBeLessThanOrEqual(0)
    }
  }
  // Phone: the bottom bar, no top bar. Desktop: the top bar, no bottom bar.
  const phone = info.project.name === 'phone'
  const navs = page.getByRole('navigation', { name: 'Розділи' })
  await expect(navs).toHaveCount(1) // the other one is hidden for this screen size
  const box = (await navs.boundingBox())!
  const viewport = page.viewportSize()!
  if (phone) expect(box.y + box.height).toBeGreaterThan(viewport.height - 2)
  else expect(box.y).toBeLessThan(80)
})

test('a quest can be changed before the first tick: a place off, a spare one in - kept after a reload (D14g)', async ({ page }) => {
  await page.goto('/quest/hunfeld?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120')
  await expect(page.getByRole('heading', { name: 'Квест: День у Hünfeld' })).toBeVisible()
  await page.getByRole('button', { name: 'Прибрати: Hünfeld Museum' }).click()
  await expect(page.getByRole('button', { name: 'Прибрати: Hünfeld Museum' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Додати: Hünfeld Kirche' }).click()
  await expect(page.getByRole('button', { name: 'Прибрати: Hünfeld Kirche' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Прибрати: Hünfeld Kirche' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Прибрати: Hünfeld Museum' })).toHaveCount(0)
  // back to the plan as it was
  await page.getByRole('button', { name: 'Як було спочатку' }).click()
  await expect(page.getByRole('button', { name: 'Прибрати: Hünfeld Museum' })).toBeVisible()
})

test('lunch on the way: fast and cheap, a nice café, or none (D14h)', async ({ page }) => {
  await page.goto('/quest/hunfeld?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120')
  await expect(page.getByRole('heading', { name: 'Квест: День у Hünfeld' })).toBeVisible()
  await page.getByRole('button', { name: 'Швидко й дешево' }).click()
  await expect(page.getByRole('button', { name: /Burger King/ }).first()).toBeVisible()
  // the chosen place stays after the first tick and a reload: its step, its map link
  await page.getByRole('button', { name: 'Позначити крок виконаним' }).click()
  await expect(page.getByRole('link', { name: 'Burger King на Google Maps' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Burger King на Google Maps' })).toBeVisible()
  // undo the tick: before the first tick the choice can change again
  await page.getByRole('button', { name: /Позначити крок невиконаним|^\d\d:\d\d / }).first().click()
  await page.getByRole('button', { name: 'Гарне кафе' }).click()
  await expect(page.getByRole('button', { name: /Café Lumen/ }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Не треба' }).click()
  await expect(page.getByRole('button', { name: /Café Lumen|Burger King|Кава/ })).toHaveCount(0)
  // the choice is kept: the same after a reload
  await page.reload()
  await expect(page.getByRole('button', { name: 'Не треба' })).toHaveAttribute('aria-pressed', 'true')
})

test('clean URLs: a deep link opens its screen, an old #/ link moves to the clean one, back works', async ({ page }) => {
  await page.goto('/quest/hunfeld?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120')
  await expect(page.getByRole('heading', { name: 'Квест: День у Hünfeld' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Квест: День у Hünfeld' })).toBeVisible()

  await page.goto('/#/progress')
  await expect(page).toHaveURL(/\/progress$/)
  await expect(page.getByRole('heading', { name: 'Прогрес' })).toBeVisible()

  await page.goto('/results?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120')
  await page.getByRole('button', { name: /^Місце 1: Hünfeld/ }).click()
  await expect(page).toHaveURL(/\/quest\/hunfeld\?/)
  await page.goBack()
  await expect(page).toHaveURL(/\/results\?/)
  await expect(page.getByRole('heading', { name: 'Топ-3 від Вандера' })).toBeVisible()
})

test('the server: a missing file is a real 404, every screen path answers, the version is plain text', async ({ request }) => {
  for (const path of ['/_next/static/chunks/gone.js', '/assets/index-old.js', '/robots.txt']) {
    expect((await request.get(path)).status(), path).toBe(404)
  }
  for (const path of ['/', '/results?from=Fulda', '/quest/hunfeld', '/progress']) {
    expect((await request.get(path)).status(), path).toBe(200)
  }
  const version = await request.get('/VERSION')
  expect(version.headers()['content-type']).toContain('text/plain')
  expect((await version.text()).trim()).toMatch(/^\d+\.\d+\.\d+$/)
})

test('each screen has its own page: the server names it (title, description, link preview)', async ({ request }) => {
  const html = async (path: string) => (await request.get(path)).text()
  expect(await html('/')).toContain('<title>Куди поїхати · Wander Buddy</title>')
  expect(await html('/progress')).toContain('<title>Мій прогрес · Wander Buddy</title>')
  const results = await html('/results?from=Fulda&date=2026-11-28&time=09:00&maxMinutes=90')
  expect(results).toContain('<title>Поїздки · Wander Buddy</title>')
  expect(results).toContain('content="Куди поїхати з Fulda · сб 28.11 · 09:00 · до 1 год 30 хв: міста, погода і топ-3 від Вандера."')
  const quest = await html('/quest/bad-hersfeld?from=Fulda&date=2026-11-28&time=09:00&maxMinutes=90')
  expect(quest).toContain('<title>Квест: Bad Hersfeld · Wander Buddy</title>')
  expect(quest).toContain('property="og:title" content="Квест: Bad Hersfeld · Wander Buddy"')
  // Not a screen → the search; a broken search in a link → named as the search form it shows.
  const other = await request.get('/somewhere/else', { maxRedirects: 0 })
  expect(other.status()).toBe(307)
  expect(other.headers().location).toBe('/')
  expect(await html('/results?from=Fulda')).toContain('<title>Куди поїхати · Wander Buddy</title>')
})

test('a missing file opened in the browser is a plain 404, not the app', async ({ page }) => {
  const res = await page.goto('/robots.txt')
  expect(res?.status()).toBe(404)
  await expect(page.getByRole('button', { name: 'Знайти поїздки' })).toHaveCount(0)
})

test('the progress screen shows the gadgets of the level and the badges earned (D08)', async ({ page }) => {
  // 160 XP = level 3; the registration ticked in "the first 30 days".
  await page.addInitScript(() => {
    if (localStorage.getItem('wb.progress.v1')) return
    const quest = { key: 'q', cityId: 'x', cityName: 'Hünfeld', center: { lat: 50.67, lon: 9.77 }, date: '2026-11-21', steps: 2, rainy: false, early: false }
    localStorage.setItem(
      'wb.progress.v1',
      JSON.stringify({
        v: 1,
        since: '2026-11-21',
        quests: { q: { ...quest, done: { 0: { xp: 80, at: '2026-11-21T10:00:00Z', category: 'nature' }, 1: { xp: 80, at: '2026-11-21T12:00:00Z' } } } },
        settling: { steps: { registration: { done: true, at: '2026-11-20T10:00:00Z' } } },
        best: 3,
      }),
    )
  })
  await page.goto('/progress')
  await expect(page.getByText('Рівень 3 · Мандрівник')).toBeVisible()
  await expect(page.locator('svg[data-mood="happy"]').first()).toHaveAttribute('data-gadgets', 'compass hatScreen')
  const gadgets = page.getByRole('region', { name: 'Гаджети Вандера' })
  await expect(gadgets.getByRole('listitem')).toHaveCount(5)
  await expect(gadgets.getByText('Реактивні черевики')).toBeVisible()
  await expect(gadgets.getByText('з рівня 4')).toBeVisible()
  await expect(gadgets.getByText('з рівня 2')).toHaveCount(0)
  const badges = page.getByRole('region', { name: 'Значки' })
  await expect(badges.getByText('На природі')).toContainText('отримано')
  await expect(badges.getByText('Прописка є')).toContainText('отримано')
  await expect(badges.getByText('Три вихідні поспіль')).toContainText('ще ні')
})

test('the hours in the town and "+ Ще місце / − Менше місць" change the quest until its first tick (D14d)', async ({ page }) => {
  // 8 hours in the town: the AI's quest (one museum) gets the town's other place to see
  await page.goto('/quest/hunfeld?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120&hours=8')
  const steps = page.getByRole('list').filter({ has: page.getByRole('button', { name: /Музей/ }) })
  await expect(steps.getByRole('button', { name: /^\d\d:\d\d Hünfeld Kirche/ })).toBeVisible()
  await expect(page.getByRole('button', { name: '+ Ще місце' })).toBeDisabled() // the town has no more
  await page.getByRole('button', { name: '− Менше місць' }).click()
  await expect(steps.getByRole('button', { name: /^\d\d:\d\d Hünfeld Kirche/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '− Менше місць' })).toBeDisabled() // one place at least
  // after the first tick the plan is fixed: no buttons
  await page.getByRole('button', { name: 'Позначити крок виконаним' }).click()
  await expect(page.getByRole('button', { name: '+ Ще місце' })).toHaveCount(0)
})
