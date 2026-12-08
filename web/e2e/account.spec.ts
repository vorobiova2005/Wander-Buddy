import { expect, test, type Page } from '@playwright/test'
import { fakeAccountServer } from '../src/test/fakeAccounts'
import { fakeApi } from '../src/test/fixtures'

/**
 * The D05 criterion: sign in → a quest → sign out → sign in from another browser: the same progress.
 * Two browser contexts (two browsers: own storage, own session) share one fake server.
 */

const QUEST = '/quest/hunfeld?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120'

async function serve(page: Page, browser: ReturnType<ReturnType<typeof fakeAccountServer>['browser']>) {
  const api = fakeApi()
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const res = (await browser(url.pathname, req.method(), req.postData() ?? undefined)) ?? (await api(url.pathname + url.search))
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
  })
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
}

test('progress follows the account to another browser', async ({ browser }) => {
  // Two browsers, a sign-up, a sign-out and a sign-in: on a busy laptop this takes over the default 30 s (08.12.2026:
  // every step passed, the whole test ran out of time) - three times the time, the same checks.
  test.slow()
  const server = fakeAccountServer()

  // Browser 1: a guest's quest, then a new account - the progress moves in.
  const one = await browser.newContext()
  const phone = await one.newPage()
  await serve(phone, server.browser())
  await phone.goto(QUEST)
  const next = phone.getByRole('button', { name: 'Позначити крок виконаним' })
  await next.click()
  await expect(phone.getByText(/^1 \/ 3 · \+\d+ XP$/)).toBeVisible()

  await phone.goto('/progress')
  await phone.getByRole('main').getByRole('button', { name: 'Увійти', exact: true }).click()
  await expect(phone).toHaveURL(/\/account$/)
  await phone.getByRole('tab', { name: 'Реєстрація' }).click()
  await phone.getByLabel('Пошта').fill('valja@example.com')
  await phone.getByLabel('Пароль', { exact: true }).fill('long enough')
  await phone.getByRole('button', { name: 'Створити акаунт' }).click()

  // The recovery code, once; "Далі" only after "saved".
  await expect(phone.getByTestId('recovery-code')).toHaveText('ABCD-EFGH-JKMN-PQRS')
  const go = phone.getByRole('button', { name: 'Далі' })
  await expect(go).toBeDisabled()
  await phone.getByLabel('Код збережено').check()
  await go.click()
  await expect(phone).toHaveURL(/\/progress$/)
  await expect(phone.getByText('Прогрес збережено в акаунті')).toBeVisible()
  // the header shows the account now, with the state of the sync
  await expect(phone.getByRole('banner').getByRole('button', { name: /^Акаунт: valja@example\.com/ }).first()).toBeVisible()

  // One more step while signed in - sent to the account a moment later.
  await phone.goto(QUEST)
  await phone.getByRole('button', { name: 'Позначити крок виконаним' }).click()
  await expect(phone.getByText('2 / 3 · +30 XP')).toBeVisible()
  await expect.poll(() => JSON.stringify(server.progressOf('valja@example.com')?.data)).toContain('"1":')

  // Sign out: this browser forgets.
  await phone.goto('/account')
  await phone.getByRole('button', { name: 'Вийти', exact: true }).click()
  await expect(phone).toHaveURL(/\/progress$/)
  await expect(phone.getByText('0 / 50 XP')).toBeVisible()

  // Browser 2: empty, signs in - the same progress.
  const two = await browser.newContext()
  const laptop = await two.newPage()
  await serve(laptop, server.browser())
  await laptop.goto('/account')
  await laptop.getByLabel('Пошта').fill('valja@example.com')
  await laptop.getByLabel('Пароль', { exact: true }).fill('long enough')
  await laptop.getByRole('button', { name: 'Увійти', exact: true }).click()
  await expect(laptop).toHaveURL(/\/progress$/)
  await expect(laptop.getByText('30 / 50 XP')).toBeVisible()
  await expect(laptop.getByRole('region', { name: 'Мапа відвіданих міст' }).locator('.wb-pin--top')).toHaveCount(1)

  await one.close()
  await two.close()
})

test('a wrong password says so, and nothing changes', async ({ page }) => {
  await serve(page, fakeAccountServer().browser())
  await page.goto('/account')
  await page.getByLabel('Пошта').fill('nobody@example.com')
  await page.getByLabel('Пароль', { exact: true }).fill('wrong one')
  await page.getByRole('button', { name: 'Увійти', exact: true }).click()
  // (Next.js keeps its own empty role=alert - the route announcer.)
  await expect(page.getByRole('alert').filter({ hasText: 'Пошта або пароль не підходять.' })).toBeVisible()
  await expect(page).toHaveURL(/\/account$/)
})

test('signing in is in the header of every screen, for a guest', async ({ page }) => {
  await serve(page, fakeAccountServer().browser())
  await page.goto('/europe')
  const header = page.getByRole('banner').filter({ has: page.getByRole('button', { name: 'Увійти', exact: true }) })
  await expect(header).toHaveCount(1) // one header per screen size: the phone's or the desktop's
  await header.getByRole('button', { name: 'Увійти', exact: true }).click()
  await expect(page).toHaveURL(/\/account$/)
  // on the account screen itself the header has no sign-in button: the form is right there
  await expect(page.getByRole('banner').getByRole('button', { name: 'Увійти', exact: true })).toHaveCount(0)
})

test('the password can be shown to check it, and hidden again', async ({ page }) => {
  await serve(page, fakeAccountServer().browser())
  await page.goto('/account')
  await page.getByRole('tab', { name: 'Реєстрація' }).click()
  const field = page.getByLabel('Пароль', { exact: true })
  await field.fill('long enough')
  await expect(field).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Показати пароль' }).click()
  await expect(field).toHaveAttribute('type', 'text')
  await expect(field).toHaveValue('long enough')
  await page.getByRole('button', { name: 'Сховати пароль' }).click()
  await expect(field).toHaveAttribute('type', 'password')
})
