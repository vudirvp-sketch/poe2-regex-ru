/**
 * Verify per-width: how many tabs inline vs in «Ещё», is the active tab
 * inline, does the dropdown work. Usage: node scripts/nav-behavior-check.mjs <port>
 */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const BASE = `http://localhost:${PORT}/poe2-regex-ru/`

const WIDTHS = [360, 375, 640, 768, 1024, 1280, 1366, 1440, 1536, 1600, 1920, 2560]

const browser = await chromium.launch()
console.log('width | inlineTabs | moreBtn | moreCount | activeInline | labels')
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.topnav-tabs', { state: 'visible' })
  await page.waitForTimeout(150) // RO settle

  const m = await page.evaluate(() => {
    const nav = document.querySelector('.topnav-tabs')
    const inlineTabs = nav ? nav.querySelectorAll(':scope > a.topnav-tab').length : 0
    const moreBtn = nav ? nav.querySelector('.topnav-more-btn') : null
    const moreCount = moreBtn ? moreBtn.querySelector('.topnav-more-count')?.textContent : null
    const activeInline = nav ? nav.querySelector(':scope > a.topnav-tab.nav-mode-active') : null
    const measure = document.querySelector('.topnav-measure')
    const labelVisible = measure
      ? getComputedStyle(measure.querySelector('.topnav-tab-label')).display !== 'none'
      : null
    return {
      inlineTabs,
      moreBtn: !!moreBtn,
      moreCount,
      activeInline: !!activeInline,
      labelVisible,
    }
  })
  console.log(
    `${String(width).padStart(5)} | ${String(m.inlineTabs).padStart(10)} | ${String(m.moreBtn).padStart(7)} | ${String(m.moreCount).padStart(9)} | ${String(m.activeInline).padStart(12)} | ${m.labelVisible}`
  )
  await page.close()
}
await browser.close()
