import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Unit tests only (Vite runs them; the site itself is built by Next.js - next.config.mjs).
const appVersion = readFileSync(new URL('../VERSION', import.meta.url), 'utf-8').trim()

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    // e2e/ is Playwright's (npm run e2e), not vitest's.
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts'],
    // What next.config.mjs puts into the build.
    env: { NEXT_PUBLIC_APP_VERSION: appVersion },
  },
})
