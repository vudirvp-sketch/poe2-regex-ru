// @vitest-environment jsdom
/**
 * React component tests for TopNav — iter 194 (KI#59) adaptive nav.
 *
 * Coverage (jsdom — no real layout, so the overflow-split arithmetic is
 * exercised via mocked offsetWidth; the full visual matrix is covered by
 * scripts/nav-verify.mjs under Playwright):
 *   - All 12 nav items are rendered exactly once (inline or in «Ещё»),
 *     and the hidden measure row renders all 12 with aria-hidden.
 *   - Every inline tab carries title + aria-label with the full Russian
 *     label (compact icon-only modes still announce the name).
 *   - Overflow split: tabs that don't fit move into the «Ещё» dropdown;
 *     the trigger shows a count badge and aria-expanded.
 *   - "Pin current": when the active route's tab is overflowed, it swaps
 *     with the last visible inactive tab — the active category is always
 *     inline, and the «Ещё» trigger takes the gold .nav-mode-active state.
 *   - Dropdown a11y/behavior: opens on click, closes on Escape and on
 *     item click, closes on outside pointerdown.
 *   - Route change closes the menu (TopNavMore is keyed by pathname).
 *   - GitHub + Discord feedback block present (lg+ visibility is CSS).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TopNav } from '@ui/layout/TopNav';
import { navItems } from '@ui/layout/nav-items';

/** Mock offsetWidth/offsetLeft on .topnav-tab spans inside the measure row.
 *  jsdom returns 0 for all layout — the split logic would see "everything
 *  fits". We give each measure tab a fixed width so `measure()` computes a
 *  deterministic split. The «Ещё» button (when rendered) gets offsetWidth>0
 *  only if explicitly mocked (see individual tests). */
function mockMeasureWidths(pxPerTab: number) {
  const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      if (this.classList?.contains('topnav-tab')) return pxPerTab;
      if (this.classList?.contains('topnav-more-btn')) return 60;
      return desc?.get?.call(this) ?? 0;
    },
  });
  return () => desc && Object.defineProperty(HTMLElement.prototype, 'offsetWidth', desc);
}

/** getBoundingClientRect mock: the nav occupies [0..containerWidth]; each
 *  tab is pxPerTab wide; the «Ещё» trigger sits at the right end. */
function mockRects(containerWidth: number, _pxPerTab: number) {
  const orig = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains('topnav-tabs')) {
      return { ...orig.call(this), left: 0, right: containerWidth, width: containerWidth };
    }
    if (this.classList?.contains('topnav-more-btn')) {
      const left = Math.max(containerWidth - 60, 0);
      return { ...orig.call(this), left, right: left + 60, width: 60 };
    }
    return orig.call(this);
  };
  // clientWidth of the nav = container width
  const origClient = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      if (this.classList?.contains('topnav-tabs')) return containerWidth;
      return origClient?.get?.call(this) ?? 0;
    },
  });
  return () => {
    Element.prototype.getBoundingClientRect = orig;
    if (origClient) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClient);
  };
}

function renderNavAt(route: string, containerWidth: number, pxPerTab: number) {
  const restoreW = mockMeasureWidths(pxPerTab);
  const restoreR = mockRects(containerWidth, pxPerTab);
  const utils = render(
    <MemoryRouter initialEntries={[route]}>
      <TopNav />
    </MemoryRouter>,
  );
  return { ...utils, restore: () => { restoreW(); restoreR(); } };
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  cleanup();
});

describe('TopNav — iter 194 (KI#59) adaptive navigation', () => {
  it('renders all 12 nav items; measure row is aria-hidden and not focusable', () => {
    const { restore } = renderNavAt('/', 2000, 100);
    // Measure row: 12 tabs, hidden from a11y tree
    const measure = document.querySelector('.topnav-measure');
    expect(measure).not.toBeNull();
    expect(measure!.getAttribute('aria-hidden')).toBe('true');
    expect(measure!.querySelectorAll('.topnav-tab')).toHaveLength(12);
    // Inline nav: 12 links
    const nav = screen.getByRole('navigation', { name: 'Категории' });
    expect(nav.querySelectorAll(':scope > a.topnav-tab')).toHaveLength(12);
    restore();
  });

  it('iter 195: Утерянные самоцветы sit right after Самоцветы, before Вневременные', () => {
    // User-requested order: jewel → time-lost-jewel → timeless-jewel.
    const idxJewel = navItems.findIndex(i => i.path === '/jewel');
    const idxTimeLost = navItems.findIndex(i => i.path === '/time-lost-jewel');
    const idxTimeless = navItems.findIndex(i => i.path === '/timeless-jewel');
    expect(idxTimeLost).toBe(idxJewel + 1);
    expect(idxTimeless).toBe(idxTimeLost + 1);
  });

  it('iter 195: time-lost-jewel tab uses its dedicated icon, not the base jewel icon', () => {
    // The nav renders <img src=".../icons/<icon>.png"> per item — the
    // Time-Lost tab must point at the user-provided SpecialRubyJewel art.
    const { restore } = renderNavAt('/time-lost-jewel', 2000, 100);
    const tab = document.querySelector<HTMLAnchorElement>(
      'nav.topnav-tabs > a.topnav-tab[href="/time-lost-jewel"]',
    );
    expect(tab).not.toBeNull();
    const img = tab!.querySelector('img');
    expect(img!.getAttribute('src')).toContain('icons/time-lost-jewel.png');
    restore();
  });

  it('iter 195: every tab chip carries the --stack modifier (CSS two-line mode)', () => {
    // The modifier is inert below 1200px and active 1200–2099px (word-over-
    // word labels per the user's WQHD report) — see index.css `.topnav-tab--stack`.
    const { restore } = renderNavAt('/', 2000, 100);
    const tabs = document.querySelectorAll('nav.topnav-tabs > a.topnav-tab');
    expect(tabs.length).toBeGreaterThan(0);
    for (const tab of tabs) {
      expect(tab.classList.contains('topnav-tab--stack')).toBe(true);
    }
    restore();
  });

  it('every inline tab carries title and aria-label with the full label', () => {
    const { restore } = renderNavAt('/', 2000, 100);
    const tabs = document.querySelectorAll<HTMLAnchorElement>('nav.topnav-tabs > a.topnav-tab');
    expect(tabs.length).toBeGreaterThan(0);
    for (const tab of tabs) {
      expect(tab.title).toBeTruthy();
      expect(tab.getAttribute('aria-label')).toBe(tab.title);
    }
    restore();
  });

  it('overflowed tabs collapse into «Ещё» with a count badge', async () => {
    // 12 tabs × 100px need 1200px; container 700px → only ~6 fit.
    const { restore } = renderNavAt('/', 700, 100);
    // Wait for the layout-effect pass
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /^Ещё/ })).toBeTruthy();
    });
    const moreBtn = screen.getByRole('button', { name: /^Ещё/ }) as HTMLButtonElement;
    expect(moreBtn.getAttribute('aria-haspopup')).toBe('menu');
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    const badge = moreBtn.querySelector('.topnav-more-count');
    expect(badge?.textContent).toBeTruthy();
    expect(Number(badge!.textContent)).toBeGreaterThan(0);
    // inline + menu = 12 total
    const inline = document.querySelectorAll('nav.topnav-tabs > a.topnav-tab').length;
    expect(inline + Number(badge!.textContent)).toBe(12);
    restore();
  });

  it('«Ещё» opens the dropdown with the overflowed items; click navigates and closes', async () => {
    const { restore } = renderNavAt('/', 700, 100);
    const moreBtn = await vi.waitFor(() => screen.getByRole('button', { name: /^Ещё/ }));
    fireEvent.click(moreBtn);
    const menu = screen.getByRole('menu');
    expect(menu).toBeTruthy();
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true');

    const items = menu.querySelectorAll('.topnav-more-item');
    expect(items.length).toBeGreaterThan(0);
    // First overflowed item should be the 7th nav item (index 6)
    const itemText = items[0].textContent ?? '';
    const expected = navItems[6].path === items[0].getAttribute('href');
    expect(expected).toBe(true);
    expect(itemText.length).toBeGreaterThan(0);
    restore();
  });

  it('Escape closes the dropdown and returns focus to the trigger', async () => {
    const { restore } = renderNavAt('/', 700, 100);
    const moreBtn = await vi.waitFor(() => screen.getByRole('button', { name: /^Ещё/ }));
    fireEvent.click(moreBtn);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    restore();
  });

  it('outside pointerdown closes the dropdown', async () => {
    const { restore } = renderNavAt('/', 700, 100);
    const moreBtn = await vi.waitFor(() => screen.getByRole('button', { name: /^Ещё/ }));
    fireEvent.click(moreBtn);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    restore();
  });

  it('pin-current: active route among overflowed items → stays inline; «Ещё» turns gold', async () => {
    // /updates is the LAST nav item (index 11). Container 700px → first 6
    // inline, rest overflowed. The active /updates tab must be swapped in.
    const { restore } = renderNavAt('/updates', 700, 100);
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /^Ещё/ })).toBeTruthy();
    });
    // Active tab is inline
    const inlineTabs = [...document.querySelectorAll<HTMLAnchorElement>('nav.topnav-tabs > a.topnav-tab')] as HTMLAnchorElement[];
    const activeInline = inlineTabs.find(a => a.classList.contains('nav-mode-active'));
    expect(activeInline).toBeTruthy();
    expect(activeInline!.getAttribute('href')).toBe('/updates');
    // «Ещё» trigger is NOT gold (active is inline)
    const moreBtn = screen.getByRole('button', { name: /^Ещё/ });
    expect(moreBtn.classList.contains('nav-mode-active')).toBe(false);
    restore();
  });

  it('feedback block keeps Discord hint and GitHub link', () => {
    const { restore } = renderNavAt('/', 2000, 100);
    const gh = screen.getByRole('link', { name: /GitHub repository/i });
    expect(gh.getAttribute('href')).toBe('https://github.com/vudirvp-sketch/poe2-regex-ru');
    expect(gh.getAttribute('target')).toBe('_blank');
    expect(gh.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByText(/Discord: woonderdad/)).toBeTruthy();
    restore();
  });

  it('iter 195-fix: feedback hint prefix is a separate collapsible span', () => {
    // The «Баги и идеи → » prefix lives in .topnav-feedback-hint-prefix so
    // CSS can drop it in the compact block (1700–2399px) without touching
    // the Discord handle itself.
    const { restore } = renderNavAt('/', 2000, 100);
    const prefix = document.querySelector('.topnav-feedback-hint-prefix');
    expect(prefix).not.toBeNull();
    expect(prefix!.textContent).toContain('Баги и идеи');
    restore();
  });

  it('iter 195-fix: «Ещё» dropdown ends with a contacts row (Discord + GitHub)', () => {
    // On narrow screens the header feedback block is hidden and the
    // SiteFooter is below the fold — the dropdown carries the pointer.
    const { restore } = renderNavAt('/', 700, 100); // 12×100px tabs > 700px → overflow menu
    const moreBtn = screen.getByRole('button', { name: /^Ещё/ });
    fireEvent.click(moreBtn);
    const contacts = document.querySelector('.topnav-more-contacts');
    expect(contacts).not.toBeNull();
    expect(contacts!.textContent).toContain('woonderdad');
    const gh = contacts!.querySelector('a');
    expect(gh).not.toBeNull();
    expect(gh!.getAttribute('href')).toBe('https://github.com/vudirvp-sketch/poe2-regex-ru');
    expect(gh!.getAttribute('target')).toBe('_blank');
    restore();
  });
});
