import { expect, test, type Page } from '@playwright/test'
import { fakeApi, verdict } from '../src/test/fixtures'

/**
 * D07: the language switch - every screen in English with not one Ukrainian word left. The AI is off here
 * (its texts are its own and come in the language asked of it); the quest is then Wander's own, from the texts.
 */

const SEARCH = 'from=Fulda&date=2030-11-21&time=09%3A00&maxMinutes=120'

test.beforeEach(async ({ page }) => {
  const api = fakeApi({ verdict: { ...verdict, verdict: null, ai: { ...verdict.ai, status: 'unavailable' } } })
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const url = new URL(route.request().url())
    const res = await api(url.pathname + url.search)
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
  })
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
})

/** Cyrillic on the page, apart from the switch's own "Українська". */
async function ukrainianLeft(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      // The framework's own data (scripts, styles) is not text anyone reads.
      if (node.parentElement?.closest('script, style, noscript')) continue
      if (/[А-Яа-яЄєІіЇїҐґ]/.test(text) && !node.parentElement?.closest('[lang="uk"]')) found.push(text.trim())
    }
    // Labels read by screen readers count too.
    for (const el of document.querySelectorAll('[aria-label], [alt], [title], [placeholder]')) {
      for (const attr of ['aria-label', 'alt', 'title', 'placeholder']) {
        const v = el.getAttribute(attr)
        if (v && /[А-Яа-яЄєІіЇїҐґ]/.test(v) && !el.closest('[lang="uk"]')) found.push(`${attr}=${v}`)
      }
    }
    return found
  })
}

test('the switch turns every screen English, and the choice is kept', async ({ page }) => {
  // Every screen with reloads: past the default 30 s on a busy laptop (08.12.2026) - three times the time, same checks.
  test.slow()
  await page.goto('/')
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByText(/Hi, I'm Wander!/)).toBeVisible()

  // The AI is asked in English too.
  const asked = page.waitForRequest((r) => r.url().includes('/api/verdict'))
  await page.goto(`/results?${SEARCH}`)
  expect((await asked).url()).toContain('lang=en')

  const screens: [string, RegExp][] = [
    ['/', /Where to go this weekend\?/],
    [`/results?${SEARCH}`, /Top 3 by points/],
    [`/quest/hunfeld?${SEARCH}`, /A day in Hünfeld/],
    ['/progress', /Wander and you/],
    ['/start', /Tell us about yourself/],
    ['/account', /Accounts are not available right now/],
  ]
  for (const [url, marker] of screens) {
    await page.goto(url)
    await expect(page.getByText(marker).first()).toBeVisible()
    expect(await ukrainianLeft(page), url).toEqual([])
  }

  // The first 30 days with a plan, and a quest step done: more texts appear.
  await page.goto('/start')
  await page.getByRole('button', { name: 'Make the plan' }).click()
  await expect(page.getByText('0 of 3 done')).toBeVisible()
  expect(await ukrainianLeft(page), '/start with a plan').toEqual([])

  // Kept after a reload; back to Ukrainian with one tap.
  await page.reload()
  await expect(page.getByText('0 of 3 done')).toBeVisible()
  await page.getByRole('button', { name: 'Українська' }).click()
  await expect(page.getByText('Зроблено 0 з 3')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk')
})
