/**
 * Measure TopNav tab overflow at key viewport widths (dev-server or preview).
 * Usage: node scripts/nav-overflow-check.mjs <port>
 */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const BASE = `http://localhost:${PORT}/poe2-regex-ru/`

// widths to audit: mobile → tablet → laptop → WHD
const WIDTHS = [360, 375, 768, 1024, 1152, 1280, 1366, 1440, 1536, 1600, 1920, 2560]

const browser = await chromium.launch()
console.log('width | avail | need  | overflow | feedbackVisible')
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.topnav-tabs', { state: 'visible' })

  const m = await page.evaluate(() => {
    const wrap = document.querySelector('.topnav-tabs-wrap')
    const tabs = document.querySelector('.topnav-tabs')
    const feedback = document.querySelector('.topnav-feedback')
    return {
      avail: wrap ? wrap.clientWidth : 0,
      need: tabs ? tabs.scrollWidth : 0,
      feedbackVisible: feedback
        ? getComputedStyle(feedback).display !== 'none'
        : false,
    }
  })
  const overflow = m.need - m.avail
  console.log(
    `${String(width).padStart(5)} | ${String(m.avail).padStart(5)} | ${String(m.need).padStart(5)} | ${String(overflow > 0 ? overflow : 0).padStart(8)} | ${m.feedbackVisible}`
  )
  await page.close()
}
await browser.close()
