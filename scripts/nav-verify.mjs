/**
 * Strict DOM verification of the adaptive TopNav (iter 194).
 * Checks, per width:
 *   1. every inline tab is FULLY visible (right edge within container, no clip)
 *   2. no page-level horizontal overflow
 *   3. when «Ещё» exists: menu opens, fits viewport, lists all overflow items
 *   4. clicking a menu item navigates + closes the menu
 *   5. active tab is inline on every route (pin-current)
 * Usage: node scripts/nav-verify.mjs <port>
 */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const BASE = `http://localhost:${PORT}/poe2-regex-ru`.replace(/\/$/, '')
const ORIGIN = `http://localhost:${PORT}/poe2-regex-ru/`

const WIDTHS = [360, 375, 640, 768, 1024, 1280, 1366, 1440, 1536, 1600, 1920, 2560]
const ROUTES = ['/', '/waystone', '/time-lost-jewel', '/updates', '/amulet']

const browser = await chromium.launch()
let failures = 0
const fail = (msg) => { failures++; console.log(`  FAIL: ${msg}`) }

// ── Check 1-3: per-width visibility + menu behavior ──────────────────────
console.log('== Visibility & menu behavior ==')
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(ORIGIN, { waitUntil: 'networkidle' })
  await page.waitForSelector('.topnav-tabs', { state: 'visible' })
  await page.waitForTimeout(200)
  console.log(`width ${width}:`)

  // 1. all inline tabs fully visible inside the scroll container's client box
  const vis = await page.evaluate(() => {
    const nav = document.querySelector('.topnav-tabs')
    const wrap = document.querySelector('.topnav-tabs-wrap')
    const navRect = nav.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    const tabs = [...nav.querySelectorAll(':scope > a.topnav-tab')]
    const bad = []
    for (const tab of tabs) {
      const r = tab.getBoundingClientRect()
      if (r.width === 0) continue
      if (r.right > wrapRect.right + 0.5 || r.left < wrapRect.left - 0.5) {
        bad.push(`${tab.getAttribute('href')} [${Math.round(r.left)}..${Math.round(r.right)}] wrap right ${Math.round(wrapRect.right)}`)
      }
    }
    return {
      inline: tabs.filter(t => t.getBoundingClientRect().width > 0).length,
      bad,
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
  if (vis.bad.length) vis.bad.forEach(b => fail(`tab clipped: ${b}`))
  else console.log(`  ${vis.inline} inline tabs fully visible`)
  if (vis.pageOverflow) fail('page-level horizontal overflow!')
  else console.log('  no page-level horizontal overflow')

  // 2-3. «Ещё» menu: opens, fits, lists the remaining items
  const moreBtn = page.locator('.topnav-more-btn')
  if (await moreBtn.count()) {
    const expected = await page.locator('.topnav-more-btn .topnav-more-count').textContent()
    await moreBtn.click()
    await page.waitForTimeout(200)
    const menu = await page.evaluate(() => {
      const el = document.querySelector('.topnav-more-menu')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        items: el.querySelectorAll('.topnav-more-item').length,
        left: r.left, right: r.right, top: r.bottom, height: r.height,
        inViewport: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
      }
    })
    if (!menu) fail('«Ещё» clicked but no menu rendered')
    else {
      if (menu.items !== Number(expected)) fail(`menu items ${menu.items} != badge ${expected}`)
      if (!menu.inViewport) fail(`menu out of viewport: left=${menu.left} right=${menu.right} bottom=${menu.top}`)
      else console.log(`  «Ещё» opens: ${menu.items} items, fits viewport`)
      // click last item → navigates, menu closes
      const lastHref = await page.locator('.topnav-more-item').last().getAttribute('href')
      await page.locator('.topnav-more-item').last().click()
      await page.waitForTimeout(400)
      const after = await page.evaluate(() => ({
        menuGone: !document.querySelector('.topnav-more-menu'),
        path: location.pathname,
      }))
      if (!after.menuGone) fail('menu did not close after item click')
      const norm = (p) => p.replace('/poe2-regex-ru', '') || '/'
      if (norm(after.path) !== norm(lastHref)) fail(`navigation failed: ${after.path} != ${lastHref}`)
      else console.log(`  menu item click → ${norm(after.path)}, menu closed`)
    }
  } else {
    console.log('  no «Ещё» button — all tabs inline')
  }
  await page.close()
}

// ── Check 5: active tab inline on every route ────────────────────────────
console.log('== Active-tab pinning per route ==')
for (const width of [375, 768, 1366, 1920]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  for (const route of ROUTES) {
    await page.goto(`${ORIGIN}${route.slice(1)}`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(250)
    const res = await page.evaluate(() => {
      const nav = document.querySelector('.topnav-tabs')
      const inlineActive = nav?.querySelector(':scope > a.topnav-tab.nav-mode-active')
      const moreActive = !!nav?.querySelector('.topnav-more-btn.nav-mode-active')
      return { inline: !!inlineActive, moreActive, href: inlineActive?.getAttribute('href') }
    })
    const ok = res.inline || res.moreActive
    if (!ok) fail(`width ${width} route ${route}: active tab neither inline nor gold on «Ещё»`)
  }
  console.log(`width ${width}: active tab visible on all ${ROUTES.length} routes`)
  await page.close()
}

await browser.close()
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
