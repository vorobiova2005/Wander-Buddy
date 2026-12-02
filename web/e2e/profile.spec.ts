import { expect, test } from '@playwright/test'
import { fakeApi } from '../src/test/fixtures'

/** D12: the profile is optional - the hint says the app can be set up; filled, the search starts from the study city. */

test.beforeEach(async ({ page }) => {
  const api = fakeApi()
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const url = new URL(route.request().url())
    const res = await api(url.pathname + url.search)
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
  })
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
})

test('the profile: a hint without it, the study city and country with it, kept after a reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Застосунок налаштовано для Німеччини. Хочеш під свою країну й місто?')).toBeVisible()
  await page.getByRole('button', { name: 'Заповнити профіль' }).click()
  await expect(page).toHaveURL(/\/progress$/)

  const profile = page.getByRole('region', { name: 'Мій профіль', exact: true })
  await profile.getByLabel('Місто навчання', { exact: true }).fill('Wi')
  await profile.getByRole('button', { name: /^Wien, AT/ }).click()
  // a city of Austria sets the country too
  await expect(profile.getByLabel('Країна')).toHaveValue('AT')
  await profile.getByLabel('Навчання з').fill('2027-03-01')
  await profile.getByRole('button', { name: 'Зберегти профіль' }).click()
  await expect(profile.getByText('Австрія')).toBeVisible()
  await expect(profile.getByText('Wien')).toBeVisible()

  await page.reload()
  await page.goto('/')
  await expect(page.getByText(/Хочеш під свою країну й місто/)).toHaveCount(0)
  await expect(page.getByLabel('Звідки', { exact: true })).toHaveValue('Wien')
  // in Austria: every train and coach
  await expect(page.getByText('Усі потяги й автобуси: Railjet, IC, REX, S-Bahn, міжміські автобуси.')).toBeVisible()
})

test('with Austria in the profile, "the first 30 days" are the Austrian steps', async ({ page }) => {
  await page.goto('/progress')
  const profile = page.getByRole('region', { name: 'Мій профіль', exact: true })
  await profile.getByLabel('Країна').selectOption('AT')
  await profile.getByRole('button', { name: 'Зберегти профіль' }).click()

  await page.goto('/start')
  await expect(page.getByText(/Хочеш під свою країну й місто/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Скласти план' }).click()
  const steps = page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) })
  await expect(steps.getByRole('heading', { level: 3 })).toHaveText([
    'Підпис орендодавця на Meldezettel',
    'Реєстрація адреси (Meldezettel)',
    'ORF-Beitrag',
  ])
  await expect(page.getByText('Anmeldung')).toHaveCount(0)
})
