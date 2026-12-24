/** Probe: exact row requirements for one-line vs two-line modes (iter 195).
 *  Reports, per mode, the minimum viewport width at which all 12 tabs fit
 *  inline (no «Ещё»), by reading the measure row + brand widths. */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const BASE = `http://localhost:${PORT}/poe2-regex-ru/`
const browser = await chromium.launch()

for (const width of [1280, 1440, 2000, 2400, 2560]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(200)
  const m = await page.evaluate(() => {
    const bar = document.querySelector('.topnav-bar')
    const brand = document.querySelector('.topnav-brand')
    const nav = document.querySelector('.topnav-tabs')
    const moreBtn = nav.querySelector('.topnav-more-btn')
    const inlineTabs = [...nav.querySelectorAll(':scope > a.topnav-tab')]
    const label = nav.querySelector(':scope > a.topnav-tab .topnav-tab-label')
    const cs = label ? getComputedStyle(label) : null
    const firstLabel = inlineTabs[4]?.querySelector('.topnav-tab-label')
    return {
      barW: bar.getBoundingClientRect().width,
      brandW: brand.getBoundingClientRect().width,
      navClientW: nav.clientWidth,
      inlineCount: inlineTabs.length,
      hasMore: !!moreBtn,
      labelVisible: cs ? cs.display !== 'none' : false,
      labelFontSize: cs ? cs.fontSize : null,
      labelLines: firstLabel
        ? Math.max(1, Math.round(firstLabel.getBoundingClientRect().height / (parseFloat(getComputedStyle(firstLabel).lineHeight) || 16)))
        : 0,
      // width all 12 tabs would need: current scrollWidth is post-split,
      // so estimate from the measure row instead
      measureRowW: document.querySelector('.topnav-measure').scrollWidth,
    }
  })
  console.log(`width ${width}: mode=${m.labelVisible ? (m.labelLines > 1 ? 'two-line' : 'one-line') : 'icon-only'} inline=${m.inlineCount}/12 more=${m.hasMore} brand=${Math.round(m.brandW)}px measureRow=${Math.round(m.measureRowW)}px navAvail=${m.navClientW}px`)
  await page.close()
}
await browser.close()
