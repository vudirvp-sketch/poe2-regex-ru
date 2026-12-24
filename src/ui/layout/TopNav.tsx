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
 * and stopped fitting on any screen below 2560px CSS px.
 *
 * iter 195 (KI#59 user follow-up): «на WHD 27" при 100% масштаба в Zen
 * браузере вкладки без слов, просто иконки => так и задумано? это какие же
 * мониторы смогут видеть их полностью?» — the iter 194 Mode B hid ALL
 * labels from 1080 to 2439 CSS px, which covered virtually every desktop
 * (a 2560px monitor minus a browser sidebar lands at ~2100–2400px).
 * Redesign per the user's own suggestion — wrap two-word labels as
 * «слово над словом» (word-over-word):
 *
 *   ≥2200px CSS: full one-line labels (icon + label, as originally).
 *   1200–2199px: TWO-LINE labels — icon on top, label below wrapped at
 *      ~13ch («Вневременные / самоцветы»). All 12 tabs with WORDS fit
 *      from ~1280px; the feedback hint is hidden below 1700px to give
 *      the tabs room. iter 196: every chip has a FIXED 50px height and
 *      the label box always reserves two lines — one-word labels
 *      («Пояса») no longer produce visibly shorter chips than two-word
 *      ones («Путевые камни»); the «Ещё» trigger matches the height too.
 *   1024–1199px: icon-only chips (two-line row needs ~1000px + brand).
 *   <1024px: icon-only + tight paddings; overflow into «Ещё» menu.
 *
 * The overflow «Ещё» menu (iter 194) stays as the safety net at every
 * width — see the mode map in index.css `.topnav-tab--stack`.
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

  // iter 195: the tab chip class. `--stack` (CSS-driven via media queries
  // in index.css) switches the chip to column layout with a wrapped
  // two-line label between 1280–1999px; ≥2000px and <1280px it is inert.
  const tabClass = 'topnav-tab topnav-tab--stack flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[14px] whitespace-nowrap'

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
              <span key={item.path} className={tabClass}>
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
                  `${tabClass} transition-colors ${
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

        {/* Feedback hint — iter 195-fix: back on ordinary desktops in a
            COMPACT form (≥1700px, ~150px: «Discord: woonderdad · GitHub ↗»);
            the full «Баги и идеи → …» prefix unlocks at ≥2400px — see the
            `.topnav-feedback` media rules in index.css. Below 1700px the
            pointer lives in the SiteFooter (every page, Layout) and in the
            «Ещё» dropdown contacts row. GitHub is an external link, opens
            in new tab with `noopener` to prevent tab-nabbing. */}
        <div
          className="topnav-feedback shrink-0 items-center gap-2 text-[12px] leading-snug"
          style={{ color: 'var(--poe-text)', opacity: 0.45 }}
        >
          <span>
            {/* `.topnav-feedback-hint-prefix` is hidden 1700–2399px (CSS) to
                keep the block compact enough to never steal a tab. */}
            <span className="topnav-feedback-hint-prefix">Баги и идеи → </span>
            Discord: woonderdad
          </span>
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

          {/* iter 195-fix: contacts row at the bottom of the dropdown. On
              screens <1700px the header feedback block is hidden (compact
              tabs need the space); the SiteFooter (permanently pinned to
              the bottom of the viewport by the Layout flex column) carries
              the pointer everywhere, and this row keeps it one click away
              inside the menu itself. Not a menuitem: these are
              informational links, not navigable categories (they don't
              participate in the menu's keyboard flow; each is a plain
              external link). */}
          <div className="topnav-more-contacts">
            <span>Баги и идеи → Discord: <strong>woonderdad</strong></span>
            <a
              href="https://github.com/vudirvp-sketch/poe2-regex-ru"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('nav.github')} ↗
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
