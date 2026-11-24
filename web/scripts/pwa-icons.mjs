/**
 * The app's install icons, drawn from public/favicon.svg (the pin) with the browser the e2e tests use:
 *   node scripts/pwa-icons.mjs   → public/icons/*.png
 * "any" - the round badge as it is; "maskable" - the pin on a full teal square, inside the 80 % safe zone that
 * Android crops to a circle or a squircle.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const svg = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8')
const pin = svg.replace(/<circle[^>]*\/>/, '')
const icons = [
  { file: 'icon-192.png', size: 192, body: svg },
  { file: 'icon-512.png', size: 512, body: svg },
  { file: 'apple-touch-icon.png', size: 180, body: svg.replace('<circle', '<rect width="64" height="64" fill="#fff6e5"/><circle') },
  {
    file: 'maskable-512.png',
    size: 512,
    body: pin
      .replace('<path', '<rect width="64" height="64" fill="#0f766e"/><g transform="translate(32 32) scale(0.72) translate(-32 -32)"><path')
      .replace('</svg>', '</g></svg>'),
  },
]

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
for (const { file, size, body } of icons) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${body}`)
  await page.screenshot({ path: fileURLToPath(new URL(`../public/icons/${file}`, import.meta.url)), omitBackground: true })
  console.log(file)
}
await browser.close()
