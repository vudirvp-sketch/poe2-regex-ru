import { t } from '@shared/i18n'

/**
 * SiteFooter — slim contact line under the app content (iter 195-fix).
 *
 * Why: iter 195 moved the header feedback block (Discord hint + GitHub
 * link) behind a ≥2400px media query to give the two-line tabs room, which
 * left NO visible bug-report/contact pointer on 1024–2399px — a user
 * regression report («куда пропали мои контакты дискорд? где указатель
 * куда обращаться с багами и предложениями?»). The header block stays for
 * very wide screens; this footer restores the pointer EVERYWHERE:
 *
 *   - Rendered in Layout under <main>, so it appears on every route.
 *   - Fixed height, one line, no layout shift; part of the flex column
 *     (flex-none) so it never steals scroll from the page content.
 *   - GitHub is an external link (target=_blank + rel=noopener noreferrer).
 *   - The ` ↗` arrow glyph matches the header link style (i18n keeps the
 *     arrow out of the string — see 'nav.github' comment in i18n.ts).
 *
 * a11y: plain text + one link; inherits the app's 13px muted style like
 * the previous HomePage footer (opacity 0.4 on --poe-text).
 */
export function SiteFooter() {
  return (
    <footer className="site-footer shrink-0" role="contentinfo">
      <span>{t('home.footer')}</span>
      <span aria-hidden="true" className="site-footer-sep">·</span>
      <span>{t('nav.feedback')}</span>
      <span aria-hidden="true" className="site-footer-sep">·</span>
      <a
        href="https://github.com/vudirvp-sketch/poe2-regex-ru"
        target="_blank"
        rel="noopener noreferrer"
        className="topnav-feedback-link"
        aria-label="GitHub repository (opens in new tab)"
      >
        {t('nav.github')} ↗
      </a>
    </footer>
  )
}
