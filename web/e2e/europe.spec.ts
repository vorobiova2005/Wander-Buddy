import { expect, test } from '@playwright/test'
import { fakeApi } from '../src/test/fixtures'

/** D09 "Travel Europe": cities picked by name → the trip day by day → a budget from the chosen fares and typed prices. */

test.beforeEach(async ({ page }) => {
  const api = fakeApi()
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const url = new URL(route.request().url())
    const res = await api(url.pathname + url.search)
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
  })
})

test('a narrow phone (360 px) shows all five tabs of the bottom bar, each one tappable', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the bottom bar is for phones')
  await page.setViewportSize({ width: 360, height: 760 })
  await page.goto('/results?from=Fulda&date=2026-11-21&time=09:00&maxMinutes=120')
  const bar = page.getByRole('navigation', { name: 'Розділи' }).last()
  const tabs = bar.getByRole('button')
  await expect(tabs).toHaveCount(5)
  for (const tab of await tabs.all()) {
    const box = await tab.boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true)
  }
  await bar.getByRole('button', { name: 'Прогрес' }).click()
  await expect(page).toHaveURL(/\/progress$/)
})

test('travel Europe: pick cities, get the days, the budget follows the choices and is kept', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Європа', exact: true }).click()
  await expect(page).toHaveURL(/\/europe$/)
  await expect(page).toHaveTitle('Подорож Європою · Wander Buddy')

  const pick = async (field: string, typed: string, choice: RegExp) => {
    await page.getByLabel(field, { exact: true }).fill(typed)
    await page.getByRole('button', { name: choice }).click()
  }
  await pick('Звідки', 'Ful', /^Fulda, DE/)
  await pick('Місто 1', 'Pra', /^Praha, CZ/)
  await page.getByRole('button', { name: 'Додати місто' }).click()
  await pick('Місто 2', 'Wi', /^Wien, AT/)
  await page.getByRole('button', { name: 'Спланувати поїздку' }).click()

  await expect(page.getByText('Три країни за чотири дні - вперед!')).toBeVisible()
  const days = page.getByRole('region', { name: 'План по днях' })
  await expect(days.getByRole('heading', { level: 3 })).toHaveCount(4)
  await expect(days.getByText('Fulda → Praha')).toBeVisible()
  await expect(days.getByText(/ICE 696 → FlixBus 082/)).toBeVisible()
  await expect(days.getByText('Розклади зараз недоступні - спробуй трохи згодом.')).toBeVisible()
  await expect(days.getByText('Karlův most')).toBeVisible()
  await expect(days.getByRole('link', { name: 'Karlův most на Google Maps' })).toHaveAttribute('href', /google\.com\/maps\/search\/\?api=1&query=/)
  await expect(days.getByRole('link', { name: 'Praha на Google Maps' }).first()).toBeVisible()
  // more places on day 2 (Vyšehrad - the one Praha has left), then fewer again
  const day2 = days.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^День 2/ }) })
  await day2.getByRole('button', { name: '+ Ще місце' }).click()
  await expect(day2.getByText('Vyšehrad', { exact: true })).toBeVisible()
  await expect(day2.getByRole('button', { name: '+ Ще місце' })).toBeDisabled()
  // the day on foot (D14f): the way to the next place, and the day's map with the places numbered
  await expect(day2.getByText(/хв пішки до наступного місця/)).toBeVisible()
  await day2.getByRole('button', { name: 'Мапа дня' }).click()
  await expect(day2.getByRole('region', { name: /^Мапа дня 2/ })).toBeVisible()
  await day2.getByRole('button', { name: 'Сховати мапу' }).click()
  // editing the day (D14g): off - the day gets shorter; a spare one back in; instead - another in its spot
  await day2.getByRole('button', { name: 'Прибрати: Vyšehrad' }).click()
  await expect(day2.getByText('Vyšehrad', { exact: true })).toHaveCount(0)
  await day2.getByRole('button', { name: 'Додати: Vyšehrad' }).click()
  await expect(day2.getByText('Vyšehrad', { exact: true })).toBeVisible()
  await day2.getByRole('button', { name: 'Прибрати: Vyšehrad' }).click()
  await day2.getByRole('button', { name: 'Замінити: Karlův most' }).click()
  await expect(day2.getByText('Vyšehrad', { exact: true })).toBeVisible()
  await expect(day2.getByText('Karlův most', { exact: true })).toHaveCount(0)
  await day2.getByRole('button', { name: 'Замінити: Vyšehrad' }).click() // and back
  await expect(day2.getByText('Karlův most', { exact: true })).toBeVisible()
  // lunch on the way (D14h): the nearest café to the middle of each day's walk
  await page.getByRole('button', { name: 'Гарне кафе' }).click()
  await expect(day2.getByText('Обід: Café Lumen')).toBeVisible()
  await page.getByRole('button', { name: 'Гарне кафе' }).click() // again - as planned
  await expect(day2.getByText('Обід: Café Lumen')).toHaveCount(0)
  await day2.getByRole('button', { name: '− Менше місць' }).click()
  await expect(day2.getByText('Vyšehrad', { exact: true })).toHaveCount(0)
  await expect(days.getByRole('link', { name: 'Ціни на Booking' }).first()).toHaveAttribute('href', /booking\.com/)

  // Budget: the cheapest fare of each leg until another is chosen; Wien → Fulda has no price. Wien's night - the
  // cheapest live offer (22,50 €) until another is chosen; Praha has none - its price is to be typed.
  const budget = page.getByRole('region', { name: 'Бюджет' })
  await expect(budget.getByText('48,77 €')).toBeVisible()
  await expect(budget.getByText('71,27 €')).toHaveCount(2) // 48.77 + 22.50: the total and, for one traveller, per person
  await expect(budget.getByText('Wien → Fulda: без ціни')).toBeVisible()
  await expect(budget.getByText('Praha: впиши ціну житла')).toBeVisible()
  await expect(days.getByText('22,50 € за ніч')).toBeVisible()
  await expect(days.getByText('ліжко в загальній кімнаті')).toBeVisible()
  await expect(days.getByRole('button', { name: 'У бюджеті' })).toHaveAttribute('aria-pressed', 'true')
  await days.getByRole('button', { name: 'Обрати' }).click() // the hotel, 61 €
  await expect(budget.getByText('109,77 €')).toHaveCount(2)
  await days.getByLabel(/Автобус · FlixBus · від 15,88/).check()
  await page.getByLabel('Ціна за ніч: Praha, €').fill('25')
  await page.getByLabel('Ціна за ніч: Wien, €').fill('30')
  // 35.87 + 15.88 tickets, 2 × 25 + 30 nights
  await expect(budget.getByText('131,75 €')).toHaveCount(2)
  await expect(budget.getByText('На 1 людину')).toBeVisible()
  await expect(budget.getByText(/впиши ціну житла/)).toHaveCount(0)

  await page.reload()
  await expect(page.getByText('Fulda, DE · Hessen')).toBeVisible()
  await page.getByRole('button', { name: 'Спланувати поїздку' }).click()
  await expect(page.getByRole('region', { name: 'Бюджет' }).getByText('131,75 €').first()).toBeVisible()
})

test('travel Europe: suggest a route from the defaults, then again with the changes', async ({ page }) => {
  await page.goto('/europe')
  await expect(page.getByLabel('Скільки днів')).toHaveValue('2')
  await page.getByLabel('Звідки', { exact: true }).fill('Ful')
  await page.getByRole('button', { name: /^Fulda, DE/ }).click()
  await page.getByRole('button', { name: 'Підказати маршрут' }).click()
  await expect(page.getByText('Praha, CZ', { exact: true })).toBeVisible()
  // edited: now the button keeps what is in the form
  await page.getByLabel('Скільки днів').selectOption('4')
  await expect(page.getByRole('button', { name: 'Підказати знову з моїми змінами' })).toBeVisible()
})
