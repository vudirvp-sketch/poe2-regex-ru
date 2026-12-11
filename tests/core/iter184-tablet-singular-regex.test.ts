/**
 * iter 184 (Issue A) — tablet.mod_phqqax singular wording regression test.
 *
 * BACKGROUND (user-reported, in-game RU client screenshot 2026-12-03):
 * The game displays «Карта обладает 1 дополнительным случайным свойством»
 * (SINGULAR) when the mod rolls 1. PoE2DB.tw lists only the PLURAL template
 * («...дополнительными случайными свойствами») — the roll=2 form.
 *
 * The game inflects Russian grammatical number by the rolled value, so the
 * regex must match BOTH lines:
 *   roll=1 → «Карта обладает 1 дополнительным случайным свойством»
 *   roll=2 → «Карта обладает 2 дополнительными случайными свойствами»
 *
 * Fix (iter 184):
 * - i18n-overrides.json entry for the token with EXPLICIT regex «случайн».
 * - «случайн» is the shared stem of «случайным» / «случайными» — the only
 *   token in the tablet category containing this stem (no cross-family FP).
 * - public/generated/tablet.json patched to match what applyI18nOverrides()
 *   would produce (manualOverride=true → iterative optimizer skips it).
 *
 * iter 187 (2026-12-12): poe2db 1.0 rewording changed the token hash id
 * (mod_phqqax → mod_4w397c) — the override key was remapped in i18n-overrides.json.
 * The test now locates the token by the «случайн» stem in its template instead
 * of a hardcoded id, so a future id drift can no longer silently break it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { matchPoE2RegexItem, matchPoE2Regex } from '@core/poe2-regex-matcher';
import type { GameItemText } from '@core/poe2-regex-matcher';

const projectRoot = join(__dirname, '..', '..');
const tabletJson = JSON.parse(readFileSync(join(projectRoot, 'public', 'generated', 'tablet.json'), 'utf-8'));
const overridesJson = JSON.parse(readFileSync(join(projectRoot, 'scripts', 'etl', 'i18n-overrides.json'), 'utf-8'));

// iter 187: locate by the «случайн» stem — poe2db 1.0 rewording changed the
// token id (mod_phqqax → mod_4w397c); the stem is the stable identifier.
const token = tabletJson.tokens.find(
  (t: { id: string; rawTextTemplate: { ru: string } }) =>
    t.rawTextTemplate.ru.toLowerCase().includes('случайн'),
);
if (!token) {
  throw new Error('tablet.json: no token with «случайн» stem found — override lost?');
}
const tokenId: string = token.id;

/** In-game item text of a Breach tablet with this mod (per user's captures). */
function tabletWithModLine(modLine: string): GameItemText {
  return {
    name: 'Потусторонний ордер',
    type: 'Заражённая плитка',
    properties: ['Уровень предмета: 79', 'Добавляет Заражение на карту', 'Осталось зарядов - 10'],
    mods: [modLine, '34% увеличение количества находимых на карте путевых камней'],
  };
}

// ─── SECTION 1: generated data contains the singular wording ───

describe('iter 184 — tablet.json mod_phqqax singular wording + regex', () => {
  it('rawText.ru uses the SINGULAR in-game form (roll=1)', () => {
    expect(token.rawText.ru).toBe('Карта обладает 1 дополнительным случайным свойством');
  });

  it('rawTextTemplate.ru uses the singular wording with ## placeholder', () => {
    expect(token.rawTextTemplate.ru).toBe('Карта обладает ## дополнительным случайным свойством');
  });

  it('familyKey.ru recomputed from the singular template', () => {
    expect(token.familyKey.ru).toBe('Карта обладает # дополнительным случайным свойством');
  });

  it('regex.ru is the roll-agnostic stem «случайн»', () => {
    expect(token.regex.ru).toBe('случайн');
  });

  it('manualOverride=true (iterative optimizer must not clobber the fix)', () => {
    expect(token.manualOverride).toBe(true);
  });

  it('hasYofication reset (explicit-regex override branch)', () => {
    expect(token.hasYofication).toBe(false);
    expect(token.yoficationPositions).toEqual([]);
  });
});

// ─── SECTION 2: regex matches BOTH grammatical forms (block-based, in-game model) ───

describe('iter 184 — «случайн» matches singular AND plural in-game lines', () => {
  it('matches roll=1 (singular): «1 дополнительным случайным свойством»', () => {
    const item = tabletWithModLine('Карта обладает 1 дополнительным случайным свойством');
    expect(matchPoE2RegexItem('"случайн"', item)).toBe(true);
  });

  it('matches roll=2 (plural): «2 дополнительными случайными свойствами»', () => {
    // PoE2DB plural form — the roll=2 display in-game.
    const item = tabletWithModLine('Карта обладает 2 дополнительными случайными свойствами');
    expect(matchPoE2RegexItem('"случайн"', item)).toBe(true);
  });

  it('OLD plural-only regex «случайными свойствами» does NOT match roll=1 (the reported bug)', () => {
    const item = tabletWithModLine('Карта обладает 1 дополнительным случайным свойством');
    // Documents WHY the old generated regex was broken for roll=1 items.
    expect(matchPoE2RegexItem('"случайными свойствами"', item)).toBe(false);
  });

  it('single-line matching: «случайн» matches both forms', () => {
    expect(matchPoE2Regex('случайн', 'Карта обладает 1 дополнительным случайным свойством')).toBe(true);
    expect(matchPoE2Regex('случайн', 'Карта обладает 2 дополнительными случайными свойствами')).toBe(true);
  });
});

// ─── SECTION 3: no false positives within the tablet category ───

describe('iter 184 — «случайн» is unique within the tablet category', () => {
  it('no OTHER tablet token text contains «случайн» (cross-family FP check)', () => {
    const fpTokens = tabletJson.tokens.filter(
      (t: { id: string; rawText: { ru: string } }) =>
        t.id !== tokenId && t.rawText.ru.toLowerCase().includes('случайн')
    );
    expect(fpTokens).toEqual([]);
  });

  it('does not match a tablet WITHOUT this mod', () => {
    const item = tabletWithModLine('Уникальные монстры имеют дополнительных свойств: 1');
    expect(matchPoE2RegexItem('"случайн"', item)).toBe(false);
  });
});

// ─── SECTION 4: override entry is traceable (future ETL runs) ───

describe('iter 184 — i18n-overrides.json entry present with source note', () => {
  // iter 187: the override key tracks the live token id (mod_4w397c after the
  // 1.0 rewording); locate by value so the assertion is id-drift-proof.
  const overrideEntry = Object.entries(
    overridesJson.overrides as Record<string, { rawText: string; rawTextTemplate?: string; regex?: string; source?: string }>,
  ).find(([, v]) => v.regex === 'случайн' && v.rawText === 'Карта обладает 1 дополнительным случайным свойством');

  it('override exists with singular rawText + template + explicit regex', () => {
    expect(overrideEntry, 'i18n-overrides.json: «случайн» override entry missing').toBeDefined();
    const o = overrideEntry![1];
    expect(o.rawText).toBe('Карта обладает 1 дополнительным случайным свойством');
    expect(o.rawTextTemplate).toBe('Карта обладает ## дополнительным случайным свойством');
    expect(o.regex).toBe('случайн');
    expect(overrideEntry![0]).toBe(tokenId);
  });

  it('override carries a source note referencing the in-game screenshot', () => {
    const o = overrideEntry![1];
    expect(o.source).toMatch(/in-game/i);
    expect(o.source).toMatch(/2026-12-03/);
  });
});
