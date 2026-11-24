import { expect, test } from '@playwright/test'
import { fakeApi } from '../src/test/fixtures'

/** The D06 screen: a profile → the steps in order with deadlines → ticks that unlock the next steps and stay. */

test.beforeEach(async ({ page }) => {
  const api = fakeApi()
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const url = new URL(route.request().url())
    const res = await api(url.pathname + url.search)
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
  })
})

test('the first 30 days: a plan in order, ticks unlock the next step and are kept', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '30 днів', exact: true }).click()
  await expect(page).toHaveURL(/\/start$/)
  await expect(page).toHaveTitle('Перші 30 днів · Wander Buddy')

  await page.getByLabel('Не ЄС - потрібен дозвіл на проживання').check()
  await page.getByRole('button', { name: 'Скласти план' }).click()

  const steps = page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) })
  await expect(steps.getByRole('heading', { level: 3 })).toHaveText([
    'Підтвердження від орендодавця',
    'Реєстрація адреси (Anmeldung)',
    'Банківський рахунок',
  ])
  const registration = steps.nth(1)
  await expect(registration.getByText('Закон', { exact: true })).toBeVisible()
  await expect(registration.getByText('до пт 04.10')).toBeVisible()
  await expect(registration.getByText('Спершу: Підтвердження від орендодавця')).toBeVisible()
  await expect(page.getByText('Зроблено 0 з 3')).toBeVisible()

  await page.getByRole('button', { name: 'Позначити виконаним: Підтвердження від орендодавця' }).click()
  await expect(page.getByText('Зроблено 1 з 3')).toBeVisible()
  await expect(registration.getByText(/^Спершу/)).toHaveCount(0)
  await expect(page.getByText('Далі: Реєстрація адреси (Anmeldung)')).toBeVisible()

  // The week: asked on a tap, laid out by days.
  await page.getByRole('button', { name: 'Скласти план' }).click()
  const week = page.getByRole('region', { name: 'План на тиждень' })
  await expect(week.getByText('Цей тиждень - для паперів, наступний - для пригод!')).toBeVisible()
  await expect(week.getByRole('heading', { level: 3 })).toHaveText(['пн 23.09', 'вт 24.09'])
  await expect(week.getByText('Підтвердження від орендодавця')).toHaveClass(/line-through/)

  await page.reload()
  await expect(page.getByText('Зроблено 1 з 3')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Зняти позначку: Підтвердження від орендодавця' })).toHaveAttribute('aria-pressed', 'true')
})
