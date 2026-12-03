// @vitest-environment jsdom
/**
 * React component tests for UpdatesPage (iter 184 — brief §6).
 *
 * Acceptance criteria mapped from the brief:
 * - The page renders the shared «Обновления» title + subtitle.
 * - Entries render NEWEST-FIRST (array order is the display order).
 * - Every entry shows date, type badge and a user-facing description.
 * - Type badges use the i18n labels (Исправление / Новое / Данные).
 * - Dates are rendered in Russian day.month.year format + valid <time>.
 * - The list is a semantic <ol> with an aria-label.
 * - Entries cover each actual change shipped in iter 184 (no speculative
 *   entries — the content module is asserted separately).
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { UpdatesPage } from '@ui/pages/updates/UpdatesPage';
import { UPDATES } from '@data/updates';

describe('UpdatesPage', () => {
  it('renders the «Обновления» title and subtitle', () => {
    render(<UpdatesPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Обновления' })).toBeInTheDocument();
    expect(screen.getByText('Что нового в генераторе')).toBeInTheDocument();
  });

  it('renders one entry per UPDATES record', () => {
    render(<UpdatesPage />);
    for (const entry of UPDATES) {
      expect(screen.getByText(entry.title)).toBeInTheDocument();
    }
  });

  it('entries render newest-first (array order = display order)', () => {
    const { container } = render(<UpdatesPage />);
    const items = container.querySelectorAll('ol > li');
    expect(items).toHaveLength(UPDATES.length);
    const firstTitle = items[0].querySelector('h2')?.textContent;
    expect(firstTitle).toBe(UPDATES[0].title);
    const lastTitle = items[items.length - 1].querySelector('h2')?.textContent;
    expect(lastTitle).toBe(UPDATES[UPDATES.length - 1].title);
  });

  it('renders semantic <ol> with aria-label', () => {
    const { container } = render(<UpdatesPage />);
    const list = container.querySelector('ol');
    expect(list).not.toBeNull();
    expect(list?.getAttribute('aria-label')).toBe('Список обновлений, новые сверху');
  });

  it('every entry has a valid <time datetime="YYYY-MM-DD">', () => {
    const { container } = render(<UpdatesPage />);
    const times = container.querySelectorAll('time');
    expect(times).toHaveLength(UPDATES.length);
    times.forEach((el, i) => {
      expect(el.getAttribute('datetime')).toBe(UPDATES[i].date);
      expect(UPDATES[i].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  it('dates are formatted as DD.MM.YYYY', () => {
    render(<UpdatesPage />);
    // First entry date rendered in Russian format (all iter-184 entries share
    // the same date, so assert on the first <time> element).
    const [y, m, d] = UPDATES[0].date.split('-');
    const times = screen.getAllByText(`${d}.${m}.${y}`);
    expect(times.length).toBeGreaterThanOrEqual(1);
  });

  it('type badges render localized labels', () => {
    render(<UpdatesPage />);
    const fixCount = UPDATES.filter(e => e.type === 'fix').length;
    const featureCount = UPDATES.filter(e => e.type === 'feature').length;
    const dataCount = UPDATES.filter(e => e.type === 'data').length;
    if (fixCount > 0) expect(screen.getAllByText('Исправление')).toHaveLength(fixCount);
    if (featureCount > 0) expect(screen.getAllByText('Новое')).toHaveLength(featureCount);
    if (dataCount > 0) expect(screen.getAllByText('Данные')).toHaveLength(dataCount);
  });

  it('no internal development notes leak into the public changelog', () => {
    for (const entry of UPDATES) {
      const text = `${entry.title} ${entry.description}`.toLowerCase();
      expect(text).not.toContain('ki#');
      expect(text).not.toContain('iter ');
      expect(text).not.toContain('аст');
      expect(text).not.toContain('регекс оракл');
    }
  });
});

describe('UPDATES content module (iter 184 shipped changes)', () => {
  it('contains an entry for each change shipped in this task', () => {
    const allText = UPDATES.map(e => `${e.title} ${e.description}`).join('\n').toLowerCase();
    // Issue B — waystone tier filter.
    expect(allText).toContain('уровн');
    // Issue C — waystone item-grade filter.
    expect(allText).toContain('редкост');
    // Issue A — tablet singular/plural wording fix.
    expect(allText).toContain('случайн');
    // Brief §5 — ETL crash fix (weekly data refresh).
    expect(allText).toContain('обновл');
    // Brief §5 — sourceHash freshness tracking.
    expect(allText).toContain('свежест');
  });

  it('every entry has date/type/title/description', () => {
    for (const entry of UPDATES) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['fix', 'feature', 'data']).toContain(entry.type);
      expect(entry.title.length).toBeGreaterThan(3);
      expect(entry.description.length).toBeGreaterThan(20);
    }
  });
});
