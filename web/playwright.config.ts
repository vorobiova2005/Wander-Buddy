import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end: the real app in a real browser, on a phone and on a desktop. The API is answered from fixtures
 * (e2e/*.spec.ts), so the test is fast, repeatable and never spends the Transitous or Groq quota.
 * The browser is the installed Chrome (channel "chrome") - nothing extra to download; GitHub's runners have it.
 */
const PORT = 5174

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // Two browsers at a time: six real Chrome windows at once starve a laptop (and the gate runs vitest alongside).
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'chrome',
    locale: 'uk-UA',
    timezoneId: 'Europe/Berlin',
    trace: 'retain-on-failure',
  },
  projects: [
    // No service worker in the screen tests: its requests would pass the API fakes by (e2e/pwa.spec.ts allows it).
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome', serviceWorkers: 'block' } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' } },
  ],
  webServer: {
    // The production build, as the site serves it - not the dev server, which re-bundles and reloads pages on first use.
    command: `npx next build && npx next start --hostname 127.0.0.1 --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
