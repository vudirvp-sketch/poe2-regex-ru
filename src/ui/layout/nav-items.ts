/**
 * Shared navigation items for Sidebar (desktop) and MobileNavTabs (mobile).
 *
 * iter 56, UI redesign Phase 4: extracted from Sidebar.tsx so both desktop
 * vertical nav and mobile horizontal tabs share the same source of truth.
 * Order is significant — used by both renderers as-is.
 */
export interface NavItem {
  path: string
  label: string
  icon: string
}

export const navItems: readonly NavItem[] = [
  { path: '/', label: 'home.nav_label', icon: 'logo' },
  { path: '/waystone', label: 'waystone.title', icon: 'waystone' },
  { path: '/tablet', label: 'tablet.title', icon: 'tablet' },
  { path: '/relic', label: 'relic.title', icon: 'relic' },
  { path: '/jewel', label: 'jewel.title', icon: 'jewel' },
  // iter 176: Timeless Jewels (Undying Hate + Heroic Tragedy) — separate
  // route because Atlas tree search uses OR-only regex semantics.
  // iter 178: dedicated icon 'timeless-jewel' (was 'jewel' — same as
  // regular /jewel; visually confusing). Uses
  // public/icons/timeless-jewel.png (128x128 RGBA, user-provided).
  { path: '/timeless-jewel', label: 'timeless_jewel.title', icon: 'timeless-jewel' },
  // iter 193: Утерянные самоцветы (Time-Lost, 1.0) — радиусные самоцветы,
  // отдельный пул модов. Иконки своей нет — используется базовая «jewel».
  { path: '/time-lost-jewel', label: 'jewel_tl.title', icon: 'jewel' },
  { path: '/vendor', label: 'vendor.title', icon: 'vendor' },
  { path: '/belt', label: 'belt.title', icon: 'belt' },
  { path: '/ring', label: 'ring.title', icon: 'ring' },
  { path: '/amulet', label: 'amulet.title', icon: 'amulet' },
  // iter 184 (brief §6): public changelog — service page, last in the nav.
  // Icon: public/icons/updates.png (128x128 RGBA, gold clock glyph).
  { path: '/updates', label: 'updates.title', icon: 'updates' },
] as const
