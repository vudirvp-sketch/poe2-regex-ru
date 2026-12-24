/**
 * iter 196 visual probe: chip alignment in stack mode.
 * Verifies what the eye would see on the screenshots: every inline tab
 * chip AND the «Ещё» trigger share the same top/bottom edges (a perfectly
 * even row), and chip heights are exactly 50px at stack widths.
 * Also sanity-checks the rendered pages (title present, footer visible).
 * Usage: node /home/z/my-project/scripts/nav-align-probe.mjs <port>
 */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const BASE = `http://localhost:${PORT}/poe2-regex-ru/`
const WIDTHS = [1280, 1366, 1440, 1700, 1920, 2199]
const ROUTES = ['/', '/waystone', '/tablet', '/relic', '/jewel', '/time-lost-jewel', '/timeless-jewel', '/vendor', '/belt', '/ring', '/amulet', '/updates']

const browser = await chromium.launch()
let failures = 0
const fail = (msg) => { failures++; console.log(`  FAIL: ${msg}`) }

// ── 1. Chip row alignment at stack widths ────────────────────────────────
console.log('== Chip row alignment (stack mode) ==')
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(250)
  const res = await page.evaluate(() => {
    const nav = document.querySelector('.topnav-tabs')
    const chips = [...nav.querySelectorAll(':scope > .topnav-tab, :scope > .topnav-more-wrap .topnav-more-btn')]
      .filter(el => el.getBoundingClientRect().width > 0)
      .map(el => {
        const r = el.getBoundingClientRect()
        return { text: el.textContent.trim().slice(0, 20), top: r.top, bottom: r.bottom, h: r.height }
      })
    return chips
  })
  const tops = [...new Set(res.map(c => Math.round(c.top)))]
  const bottoms = [...new Set(res.map(c => Math.round(c.bottom)))]
  const hs = [...new Set(res.map(c => Math.round(c.h)))]
  console.log(`width ${width}: ${res.length} chips, tops=[${tops}], bottoms=[${bottoms}], heights=[${hs}]`)
  if (tops.length > 1) fail(`unequal chip TOPS at ${width}: [${tops.join(', ')}]`)
  if (bottoms.length > 1) fail(`unequal chip BOTTOMS at ${width}: [${bottoms.join(', ')}]`)
  if (hs.length > 1 || hs[0] !== 50) fail(`chip heights at ${width}: [${hs.join(', ')}] (expected [50])`)
  await page.close()
}

// ── 2. Every route renders: h1 + nav + footer, no console errors ─────────
console.log('== Route smoke (1440px) ==')
for (const route of ROUTES) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(String(err)))
  await page.goto(`${BASE}${route.replace(/^\//, '')}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)
  const res = await page.evaluate(() => ({
    // Category pages render their title as <h2> inside the panel header
    // (CategoryLayout contract) — accept either heading level.
    h1: document.querySelector('h1, h2')?.textContent?.trim() || null,
    tabs: document.querySelectorAll('.topnav-tabs > a.topnav-tab').length,
    footer: !!document.querySelector('.site-footer'),
    rootChildCount: document.getElementById('root')?.children.length || 0,
  }))
  const name = route === '/' ? '/' : route
  if (!res.h1) fail(`${name}: no <h1> rendered`)
  if (res.rootChildCount === 0) fail(`${name}: #root is empty (app did not mount)`)
  if (!res.footer) fail(`${name}: SiteFooter missing`)
  if (errors.length) fail(`${name}: page errors: ${errors.join('; ')}`)
  console.log(`${name}: h1="${res.h1?.slice(0, 40)}", tabs=${res.tabs}, footer=${res.footer}, errors=${errors.length}`)
  await page.close()
}

await browser.close()
console.log(failures === 0 ? '\nALL ALIGNMENT + ROUTE CHECKS PASSED' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
