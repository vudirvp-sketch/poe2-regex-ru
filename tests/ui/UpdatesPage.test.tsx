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

describe('UPDATES content module (iter 196 rewrite — concise changelog)', () => {
  it('entries are sorted newest-first (dates strictly non-increasing)', () => {
    // iter 196: the old array had 2026-12-23 sandwiched between two
    // 2026-12-24 entries — the page promised «новые сверху» but wasn't
    // sorted. Guard the invariant, not the exact content.
    for (let i = 1; i < UPDATES.length; i++) {
      expect(UPDATES[i - 1].date >= UPDATES[i].date).toBe(true);
    }
  });

  it('entries stay concise — description ≤ 300 chars (user-facing brief)', () => {
    for (const entry of UPDATES) {
      expect(entry.description.length).toBeLessThanOrEqual(300);
    }
  });

  it('covers the key shipped changes users need to know about', () => {
    const allText = UPDATES.map(e => `${e.title} ${e.description}`).join('\n').toLowerCase();
    // Waystone tier/rarity filters (iter 184).
    expect(allText).toContain('уровень');
    expect(allText).toContain('редкост');
    // ETL refresh restored + source hash (iter 184).
    expect(allText).toContain('обновл');
    expect(allText).toContain('хеш');
    // Time-Lost jewels tab (iter 193/195).
    expect(allText).toContain('утерянные самоцветы');
    // Price block (iter 191).
    expect(allText).toContain('цен');
    // Tablet 8 types / Breach-Abyss split (iter 192).
    expect(allText).toContain('плитк');
    // Nav height alignment (iter 196).
    expect(allText).toContain('высот');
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
