import { NavLink, Link, useLocation } from 'react-router-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { navItems } from './nav-items'

/**
 * TopNav — unified horizontal top navigation (iter 64, UI Phase 10).
 * (History: iter 64 consolidated the 3-piece Sidebar/Header/MobileNavTabs
 * chrome into this single bar; iter 173 added scroll-fade hints for KI#51.)
 *
 * iter 194 (KI#59): adaptive tab sizing + overflow menu. The nav grew from
 * 9 tabs (iter 173) to 12 (iter 193 added Вневременные/Утерянные самоцветы)
 * and stopped fitting on any screen below 2560px CSS px: at 1440px the row
 * needs 1757px, so «Кольца»/«Амулеты»/«Обновления» were reachable only via
 * invisible horizontal scrolling (the iter 173 fades cue scrollability but
 * tabs still aren't *visible* — user report). Two layers of adaptation:
 *
 * 1) CSS modes (cheap, instant, no JS):
 *      Mode A (≥1600px CSS px): full tabs — icon + label, as before.
 *      Mode B (900–1599px): compact — labels hidden (`.topnav-tab-label`),
 *          row shrinks from 1757px to ~590px. Icons carry the category
 *          identity; every tab keeps `title` + `aria-label` with the full
 *          name, so hover and screen readers still announce it.
 *      Mode C (<900px): icons + tighter paddings/gaps; brand subtitle
 *          drops below 480px so the bar stops claiming space it needs.
 *
 * 2) JS overflow «Ещё» menu (classic priority+overflow nav pattern — MUI
 *    AppBar, antd, GitHub's own header use it): a hidden measuring row
 *    (`.topnav-measure`, all 12 tabs, visibility:hidden — the antd Overflow
 *    technique) provides every tab's real width at every breakpoint; JS
 *    computes how many fit before the «Ещё» trigger, the rest render in a
 *    dropdown. Properties:
 *
 *   - Every item renders exactly ONCE for the user — inline or in the
 *     dropdown (the measure row is aria-hidden + visibility:hidden, so it
 *     is absent from the a11y tree, tab order and tests).
 *   - The ACTIVE tab always stays inline ("pin current"): when the active
 *     route would overflow, it swaps with the last visible inactive tab,
 *     so the user always sees where they are.
 *   - Dropdown a11y: `role="menu"` / `menuitem`, `aria-expanded` trigger,
 *     click-outside + Escape close, focus returns to the trigger, closes
 *     on navigation. Menu items are full rows (icon + label) — hidden
 *     categories keep the same visual weight as visible ones.
 *   - When the active route lives inside the menu, the «Ещё» trigger gets
 *     the `.nav-mode-active` gold styling so the active state never gets
 *     lost in the move.
 *   - Re-measures on: ResizeObserver (viewport/zoom/mode switches — the
 *     CSS mode change alters every tab width at once), window resize,
 *     and `document.fonts.ready` (Noto Sans swap changes label widths).
 *
 * The iter 173 scroll behaviour + edge fades remain as the last-resort
 * fallback (if a future tab influx overflows even the compacted row, the
 * fades still cue the scroll). After the 2026-12 compact pass the 12 tabs
 * fit inline down to ~640px; below that the overflow menu takes the rest.
 *
 * a11y: unchanged from iter 173 — `role="banner"`, `role="navigation"` +
 * `aria-label`, NavLink `aria-current="page"`, GitHub external link with
 * `target="_blank" rel="noopener noreferrer"`.
 */
export function TopNav() {
  // ── Inline/overflow split (iter 194, KI#59) ─────────────────────────────
  // `visibleCount` = how many navItems render inline; the rest go into the
  // «Ещё» dropdown. Recomputed from the hidden measure row (all 12 tabs
  // keep real widths there, so the count can grow back when the viewport
  // widens — a shrink-only impl would trap tabs in the menu forever).
  const tabsRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [visibleCount, setVisibleCount] = useState(navItems.length)
  const visibleCountRef = useRef(navItems.length)

  // iter 173 (KI#51): scroll-position tracking for fade indicators.
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  // Dropdown open state lives in <TopNavMore> (below), which is keyed by
  // pathname — navigating (from the menu, in-app links, browser Back)
  // remounts it and the menu closes with zero effects. This is the
  // React-idiomatic "reset state with a key" pattern; it also keeps the
  // outside-click/Escape listeners fresh per route.
  const location = useLocation()

  // Active item index — drives both the "pin current" swap and the gold
  // state on the «Ещё» trigger when the active route lives in the menu.
  const activeIndex = navItems.findIndex(
    item => (item.path === '/' ? location.pathname === '/' : location.pathname.startsWith(item.path)),
  )

  useEffect(() => { visibleCountRef.current = visibleCount }, [visibleCount])

  // ── Measurement: which tabs fit inline? ────────────────────────────────
  // useLayoutEffect: measures BEFORE paint so tabs never visibly jump
  // between the inline row and the dropdown. Re-runs when the active tab
  // changes (pin-current reservation) and when visibleCount changes (the
  // «Ещё» trigger appearing changes the space available to inline tabs).
  useLayoutEffect(() => {
    const el = tabsRef.current
    const measureEl = measureRef.current
    if (!el || !measureEl) return

    const measure = () => {
      const tabs = Array.from(measureEl.querySelectorAll<HTMLElement>('.topnav-tab'))
      if (tabs.length === 0) return

      // Flex gap between nav children (varies by CSS mode: 2/4/6px).
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0

      // Right boundary available to inline tabs, in content space:
      //  - «Ещё» trigger present → its left edge minus the flex gap.
      //    (getBoundingClientRect comparison — offsetLeft would be relative
      //    to the positioned .topnav-more-wrap, not the nav.)
      //  - No trigger yet (everything fits) → the container's inner width.
      const elRect = el.getBoundingClientRect()
      const moreBtn = el.querySelector<HTMLButtonElement>('.topnav-more-btn')
      const limit = moreBtn && moreBtn.offsetWidth > 0
        ? moreBtn.getBoundingClientRect().left - elRect.left - gap
        : el.clientWidth

      // Walk the measure row: tab i fits if its right edge (cumulative
      // width + gaps) is at or before the limit. 1px tolerance absorbs
      // sub-pixel rounding at fractional zoom.
      let count = 0
      let right = 0
      for (const tab of tabs) {
        right += tab.offsetWidth
        if (right > limit + 1) break
        count++
        right += gap
      }

      // Reserve one inline slot for the «Ещё» trigger when it is about to
      // appear (first pass measures against the full container width).
      if (count < tabs.length && !(moreBtn && moreBtn.offsetWidth > 0)) {
        count = Math.max(count - 1, 0)
      }

      // "Pin current": if the active tab would overflow but at least one
      // inactive tab is visible, reserve its inline slot — the active
      // category must always be seen (render-time swap below fills it).
      if (count < tabs.length && activeIndex >= count && count > 0) {
        count = count - 1
      }

      if (count !== visibleCountRef.current) {
        visibleCountRef.current = count
        setVisibleCount(count)
      }
    }

    measure()

    // ResizeObserver on both the nav and the measure row: viewport resizes,
    // zoom changes, scrollbar appearance, CSS mode switches (they change
    // every tab width at once → the measure row itself resizes), and the
    // trigger appearing/disappearing. window.resize + fonts.ready are
    // belt-and-suspenders (font swap changes label widths without resizing
    // either observed box). jsdom (unit tests) has no ResizeObserver —
    // fall back to window.resize only, the DOM assertions there don't
    // depend on RO.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
    ro?.observe(el)
    ro?.observe(measureEl)
    window.addEventListener('resize', measure)
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(measure).catch(() => {})
    }

    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [activeIndex, visibleCount])

  // ── Split navItems into visible / overflowed ────────────────────────────
  const inlineItems: (typeof navItems)[number][] = []
  const overflowItems: (typeof navItems)[number][] = []
  navItems.forEach((item, i) => {
    ;(i < visibleCount ? inlineItems : overflowItems).push(item)
  })
  // If the active tab sank into the menu, lift it back by swapping with the
  // LAST inline tab (render-time counterpart of the measure-time reserve;
  // keeps DOM and state consistent even between measure passes).
  const activeSankIntoMenu = overflowItems.some(item => item.path === navItems[activeIndex]?.path)
  if (activeSankIntoMenu && inlineItems.length > 0) {
    const moved = inlineItems.pop()!
    const idx = overflowItems.findIndex(item => item.path === navItems[activeIndex]?.path)
    if (idx !== -1) {
      const active = overflowItems.splice(idx, 1)[0]
      inlineItems.push(active)
      overflowItems.unshift(moved)
    }
  }
  const overflowCount = overflowItems.length
  const hasOverflow = overflowCount > 0
  // The trigger goes gold ONLY when the active route still lives inside
  // the menu after the swap (i.e. the swap couldn't rescue it — zero
  // inline slots). If the active tab was lifted back inline, the gold
  // state belongs to it, not to «Ещё».
  const activeInOverflow = overflowItems.some(item => item.path === navItems[activeIndex]?.path)

  // ── Scroll-fade tracking (iter 173, unchanged) ──────────────────────────
  useEffect(() => {
    const el = tabsRef.current
    if (!el) return

    const update = () => {
      // 4px tolerance — avoids flicker when scrollLeft is at the exact edge
      // but sub-pixel rendering nudges it by 1-2px.
      setCanLeft(el.scrollLeft > 4)
      setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
    }

    update()
    el.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  // Outside-click / Escape handling for the dropdown lives inside
  // <TopNavMore> — see that component.

  const wrapClass = [
    'topnav-tabs-wrap',
    canLeft && 'topnav-tabs-wrap--can-left',
    canRight && 'topnav-tabs-wrap--can-right',
  ].filter(Boolean).join(' ')

  // Shared icon markup — identical in the inline row, the dropdown and the
  // hidden measure row (widths must match exactly for measurement).
  const tabIcon = (icon: string) => (
    <img
      src={`${import.meta.env.BASE_URL}icons/${icon}.png`}
      alt=""
      width={22}
      height={22}
      className="shrink-0 object-contain"
      style={{ imageRendering: 'auto', maxHeight: '22px', maxWidth: '22px' }}
    />
  )

  return (
    <header
      className="topnav poe-panel-header"
      role="banner"
    >
      <div className="topnav-bar">
        {/* Brand: logo + title stack. Title hidden on < sm; on those viewports
            the brand-link `title` attribute provides a tooltip fallback so
            the "PoE2 Regex" name is still discoverable. */}
        <Link
          to="/"
          className="topnav-brand shrink-0"
          aria-label="PoE2 Regex — Главная"
          title="PoE2 Regex — Главная"
        >
          <img
            src={`${import.meta.env.BASE_URL}icons/logo.png`}
            alt="PoE2 Regex"
            width={36}
            height={36}
            className="shrink-0 object-contain"
            style={{ imageRendering: 'auto', maxHeight: '36px', maxWidth: '36px' }}
          />
          <span className="topnav-brand-text">
            <span
              className="topnav-brand-title"
              style={{ color: 'var(--poe-gold)' }}
            >
              PoE2 Regex
            </span>
            <span
              className="topnav-brand-subtitle"
              style={{ color: 'var(--poe-text)', opacity: 0.6 }}
            >
              Русский клиент
            </span>
          </span>
        </Link>

        {/* iter 194 (KI#59): `.topnav-tabs-wrap` hosts the same `::before` /
            `::after` fade overlays as iter 173, plus the hidden measuring
            row that powers the overflow split. */}
        <div className={wrapClass}>
          {/* Hidden measuring row — all 12 tabs at real widths. Never
              visible, never focusable (visibility:hidden removes it from
              the a11y tree and tab order); exists purely so `measure()`
              knows every tab's width at the current CSS mode. */}
          <div ref={measureRef} className="topnav-measure" aria-hidden="true">
            {navItems.map(item => (
              <span key={item.path} className="topnav-tab flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[14px] whitespace-nowrap">
                {tabIcon(item.icon)}
                <span className="topnav-tab-label">{t(item.label)}</span>
              </span>
            ))}
          </div>

          <nav
            ref={tabsRef}
            className="topnav-tabs"
            role="navigation"
            aria-label={t('nav.categories')}
          >
            {inlineItems.map(item => (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/'}
                className={({ isActive }) =>
                  `topnav-tab flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[14px] whitespace-nowrap transition-colors ${
                    isActive ? 'nav-mode-active' : 'hover:opacity-80'
                  }`
                }
                style={({ isActive }) => ({
                  color: isActive ? 'var(--poe-gold-bright)' : 'var(--poe-text)',
                })}
                aria-label={t(item.label)}
                title={t(item.label)}
              >
                {tabIcon(item.icon)}
                <span className="topnav-tab-label">{t(item.label)}</span>
              </NavLink>
            ))}

            {hasOverflow && (
              <TopNavMore
                key={location.pathname}
                items={overflowItems}
                count={overflowCount}
                activeInOverflow={activeInOverflow}
                renderIcon={tabIcon}
              />
            )}
          </nav>
        </div>

        {/* Feedback hint — desktop only (lg+), doesn't push tabs.
            iter 173: GitHub link added next to Discord hint per user
            request («ссылку на гитхаб репозиторий оставить рядом с
            дискордом»). Both items styled identically; GitHub is an
            external link, opens in new tab with `noopener` to prevent
            tab-nabbing. */}
        <div
          className="topnav-feedback hidden lg:flex shrink-0 items-center gap-2 text-[12px] leading-snug"
          style={{ color: 'var(--poe-text)', opacity: 0.45 }}
        >
          <span>{t('nav.feedback')}</span>
          <span style={{ opacity: 0.5 }}>·</span>
          <a
            href="https://github.com/vudirvp-sketch/poe2-regex-ru"
            target="_blank"
            rel="noopener noreferrer"
            className="topnav-feedback-link"
            aria-label="GitHub repository (opens in new tab)"
          >
            {t('nav.github')} ↗
          </a>
        </div>
      </div>
    </header>
  )
}

/**
 * TopNavMore — the «Ещё» overflow trigger + dropdown (iter 194, KI#59).
 * Extracted from TopNav so its open state can be reset by remount: the
 * parent renders it with `key={location.pathname}`, so any navigation
 * (menu click, in-app link, browser Back) closes the menu with zero
 * effects — the React-idiomatic "reset state with a key" pattern that
 * also satisfies react-hooks/set-state-in-effect and react-hooks/refs
 * (no setState-in-effect, no ref writes during render).
 */
function TopNavMore({
  items,
  count,
  activeInOverflow,
  renderIcon,
}: {
  items: readonly (typeof navItems)[number][]
  count: number
  activeInOverflow: boolean
  renderIcon: (icon: string) => React.ReactNode
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuBtnRef = useRef<HTMLButtonElement>(null)

  // Close on outside click / Escape; focus returns to the trigger
  // (basic menu a11y — mirrors the existing Tooltip component pattern).
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      const menuEl = menuBtnRef.current?.closest('.topnav-more-wrap')
      if (menuEl && !menuEl.contains(target)) setMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        menuBtnRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  return (
    <div className="topnav-more-wrap shrink-0">
      <button
        ref={menuBtnRef}
        type="button"
        className={`topnav-more-btn topnav-tab flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[14px] transition-colors ${
          activeInOverflow ? 'nav-mode-active' : 'hover:opacity-80'
        }`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={`${t('nav.more')}${count ? ` (${count})` : ''}`}
        onClick={() => setMenuOpen(v => !v)}
      >
        <span className="topnav-tab-label">{t('nav.more')}</span>
        <span className="topnav-more-count" aria-hidden="true">{count}</span>
        <span
          className={`topnav-more-chevron${menuOpen ? ' topnav-more-chevron--open' : ''}`}
          aria-hidden="true"
        >▾</span>
      </button>

      {menuOpen && (
        <div className="topnav-more-menu" role="menu">
          {items.map(item => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === '/'}
              role="menuitem"
              className={({ isActive }) =>
                `topnav-more-item ${isActive ? 'topnav-more-item--active' : ''}`
              }
              onClick={() => setMenuOpen(false)}
              style={({ isActive }) => ({
                color: isActive ? 'var(--poe-gold-bright)' : 'var(--poe-text)',
              })}
            >
              {renderIcon(item.icon)}
              <span>{t(item.label)}</span>
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}
