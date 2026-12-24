/**
 * Screenshot the TopNav at key widths/states for visual review.
 * Usage: node scripts/nav-screenshots.mjs <port> <outdir>
 */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const OUT = process.argv[3] || '/tmp/render/nav'
const BASE = `http://localhost:${PORT}/poe2-regex-ru/`

import { mkdirSync } from 'fs'
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()

async function shot(width, name, { route = '/', openMenu = false, height = 900 } = {}) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.topnav-tabs', { state: 'visible' })
  await page.waitForTimeout(200)
  if (openMenu) {
    const btn = page.locator('.topnav-more-btn')
    if (await btn.count()) {
      await btn.click()
      await page.waitForTimeout(250)
    }
  }
  // Clip to the nav bar + a bit of content for context
  const header = await page.locator('.topnav').boundingBox()
  const clip = header
    ? { x: 0, y: 0, width, height: Math.min(header.height + 160, height) }
    : { x: 0, y: 0, width, height: 300 }
  await page.screenshot({ path: `${OUT}/${name}.png`, clip })
  await page.close()
  console.log(`saved ${name}.png`)
}

// Desktop widths — closed state
await shot(2560, 'w2560-full-labels')
await shot(1920, 'w1920-full-labels')
await shot(1440, 'w1440-compact-icons')
await shot(1366, 'w1366-compact-icons')
await shot(1280, 'w1280-compact-icons')
// Laptop with MORE menu open (need a width that produces one; 640 has 2)
await shot(640, 'w640-menu-open', { openMenu: true })
// Tablet
await shot(768, 'w768-icons')
// Mobile
await shot(375, 'w375-mobile-menu-open', { openMenu: true })
await shot(360, 'w360-mobile')
// Active route deep in the nav (updates is last) — must stay inline
await shot(1440, 'w1440-updates-active', { route: '/updates' })
await shot(375, 'w375-updates-active', { route: '/updates' })

await browser.close()
