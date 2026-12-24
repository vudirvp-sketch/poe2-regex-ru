// @vitest-environment jsdom
/**
 * React component tests for SiteFooter — iter 195-fix.
 *
 * Context: iter 195 hid the header feedback block below 2400px (later
 * 1700px compact) to give the two-line tabs room, which left no visible
 * bug-report pointer on ordinary screens. SiteFooter restores it on every
 * route (rendered by Layout under <main>).
 *
 * Coverage:
 *   - Renders the poe2db attribution + Discord hint + GitHub link in one row.
 *   - GitHub link: correct href, target=_blank + rel=noopener noreferrer.
 *   - role="contentinfo" (footer landmark).
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SiteFooter } from '@ui/components/SiteFooter';

describe('SiteFooter — iter 195-fix (contact pointer on every page)', () => {
  it('renders attribution + Discord hint + GitHub link', () => {
    render(<SiteFooter />);
    // attribution (home.footer i18n key)
    expect(screen.getByText(/Данные с poe2db\.tw/)).toBeTruthy();
    // Discord bug-report hint (nav.feedback i18n key)
    expect(screen.getByText(/Discord: woonderdad/)).toBeTruthy();
    // GitHub external link
    const gh = screen.getByRole('link', { name: /GitHub repository/i });
    expect(gh.getAttribute('href')).toBe('https://github.com/vudirvp-sketch/poe2-regex-ru');
    expect(gh.getAttribute('target')).toBe('_blank');
    expect(gh.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('is a footer landmark (role=contentinfo)', () => {
    render(<SiteFooter />);
    expect(screen.getByRole('contentinfo')).toBeTruthy();
  });
});
