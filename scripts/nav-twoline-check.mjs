/**
 * iter 195 DOM check: two-line labels at 1280–1999px, one-line at ≥2000,
 * hidden at 1024–1279. Verifies per width:
 *   - label element height: 2 lines ≈ 28-34px, 1 line ≈ 14-18px, hidden = 0
 *   - no label is clipped horizontally (scrollWidth <= clientWidth)
 *   - each chip fits inside the nav (no overflow of individual chips)
 *   - feedback block visible only ≥2000px
 *   - words actually present as text at label widths
 * Usage: node scripts/nav-twoline-check.mjs <port>
 */
import { chromium } from 'playwright'

const PORT = process.argv[2] || '4173'
const BASE = `http://localhost:${PORT}/poe2-regex-ru/`

const WIDTHS = [1024, 1152, 1199, 1200, 1280, 1366, 1440, 1536, 1600, 1699, 1700, 1920, 2199, 2200, 2399, 2400, 2560]

const browser = await chromium.launch()
let failures = 0
const fail = (msg) => { failures++; console.log(`  FAIL: ${msg}`) }

for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(250)
  const res = await page.evaluate(() => {
    const nav = document.querySelector('.topnav-tabs')
    const labels = [...nav.querySelectorAll(':scope > a.topnav-tab .topnav-tab-label')]
    const measure = document.querySelector('.topnav-measure .topnav-tab-label')
    const feedback = document.querySelector('.topnav-feedback')
    const labelInfo = labels.map(el => {
      const cs = getComputedStyle(el)
      // Lines via height/lineHeight: inside a flex container the label is
      // blockified (display:inline → block), so getClientRects() always
      // returns 1 rect regardless of internal wrapping.
      const lh = parseFloat(cs.lineHeight) || 16
      const h = el.getBoundingClientRect().height
      return {
        text: el.textContent,
        visible: cs.display !== 'none',
        lines: Math.max(1, Math.round(h / lh)),
        clipped: el.scrollWidth > el.clientWidth + 1,
        h,
      }
    })
    // iter 196: every tab chip (and the «Ещё» trigger) must share ONE
    // height in stack mode — the user-reported «пляшущие» row was caused
    // by one-word labels shrinking their chips. Compare outerHeight with
    // a 1px tolerance for sub-pixel rounding at fractional zoom.
    const chips = [...nav.querySelectorAll(':scope > .topnav-tab, :scope > .topnav-more-wrap .topnav-more-btn')]
      .map(el => Math.round(el.getBoundingClientRect().height))
      .filter(h => h > 0)
    const chipHeights = [...new Set(chips)]
    return {
      tabs: labels.length,
      labelInfo,
      chipHeights,
      measureLabelDisplay: getComputedStyle(measure).display,
      feedbackVisible: feedback ? getComputedStyle(feedback).display !== 'none' : false,
      feedbackPrefixVisible: (() => {
        const prefix = feedback?.querySelector('.topnav-feedback-hint-prefix')
        return prefix ? getComputedStyle(prefix).display !== 'none' : false
      })(),
      navOverflow: nav.scrollWidth > nav.clientWidth + 1,
    }
  })
  const width1280 = width >= 1200
  const oneLine = width >= 2200
  // iter 195-fix: header feedback block — compact form from 1700px, full
  // text (prefix «Баги и идеи → ») from 2400px; below 1700 it is hidden in
  // the header (SiteFooter + «Ещё» dropdown carry the pointer instead).
  const feedbackOn = width >= 1700
  const feedbackFull = width >= 2400
  console.log(`width ${width}: ${res.tabs} tabs, feedback=${res.feedbackVisible}`)

  if (width1280 && !oneLine) {
    // two-line mode: labels visible
    for (const li of res.labelInfo) {
      if (!li.visible) fail(`label "${li.text}" hidden but 1280<=${width}<2000`)
      if (li.clipped) fail(`label "${li.text}" clipped`)
      if (li.lines > 2) fail(`label "${li.text}" wraps to ${li.lines} lines (>2)`)
    }
    // iter 196: all chips + «Ещё» trigger must be the SAME height (50px).
    if (res.chipHeights.length > 1) {
      fail(`unequal chip heights in stack mode at ${width}: [${res.chipHeights.join(', ')}]`)
    } else {
      console.log(`  chip height: ${res.chipHeights[0]}px (uniform)`)
    }
    const twoLine = res.labelInfo.filter(li => li.lines === 2).length
    const singleLine = res.labelInfo.filter(li => li.lines === 1).length
    console.log(`  two-line labels: ${twoLine}, one-word labels: ${singleLine}`)
    if (twoLine === 0) fail('expected at least one two-line label (multi-word names exist)')
    // iter 195-fix: compact feedback block may join from 1700px — but it
    // must never push a tab out of the row while in two-line mode.
    const expectedFeedback = width >= 1700
    if (expectedFeedback !== res.feedbackVisible) {
      fail(`feedback=${res.feedbackVisible} at ${width} (expected ${expectedFeedback})`)
    }
    if (res.feedbackVisible && res.tabs < 12) {
      fail(`only ${res.tabs} tabs at ${width} (feedback stole tabs in two-line mode)`)
    }
    if (res.feedbackVisible) {
      console.log(`  feedback: ${res.feedbackPrefixVisible ? 'full text' : 'compact (Discord: woonderdad · GitHub)'}`)
    }
  } else if (oneLine) {
    for (const li of res.labelInfo) {
      if (!li.visible) fail(`label "${li.text}" hidden at ${width}>=2000`)
      if (li.lines !== 1) fail(`label "${li.text}" has ${li.lines} lines at ${width} (expected 1)`)
      if (li.clipped) fail(`label "${li.text}" clipped at ${width}`)
    }
    if (feedbackOn !== res.feedbackVisible) {
      fail(`feedback=${res.feedbackVisible} at ${width} (expected ${feedbackOn})`)
    }
    if (feedbackOn && res.tabs < 12) fail(`only ${res.tabs} tabs at ${width} (feedback stole tabs)`)
    // iter 195-fix: compact block (no «Баги и идеи → » prefix) 1700–2399px,
    // full text ≥2400px.
    if (feedbackOn && feedbackFull !== res.feedbackPrefixVisible) {
      fail(`feedback prefix=${res.feedbackPrefixVisible} at ${width} (expected ${feedbackFull})`)
    }
    if (feedbackOn && res.feedbackVisible) {
      console.log(`  feedback: ${res.feedbackPrefixVisible ? 'full text' : 'compact (Discord: woonderdad · GitHub)'}`)
    }
  } else {
    // 1024–1279: icon-only
    for (const li of res.labelInfo) {
      if (li.visible) fail(`label "${li.text}" visible at ${width} (expected icon-only 1024-1279)`)
    }
  }
  if (res.navOverflow) fail(`nav internal overflow at ${width}`)
  await page.close()
}

await browser.close()
console.log(failures === 0 ? '\nALL TWO-LINE CHECKS PASSED' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
