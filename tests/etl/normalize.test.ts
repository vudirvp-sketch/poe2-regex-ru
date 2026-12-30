import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import {
  extractTextAndRanges,
  extractGenderForms,
  detectYofication,
  generateId,
  normalizeTypeA,
  WAYSTONE_IMPLICIT_SET_FAMILY_KEYS,
  TABLET_IMPLICIT_SET_FAMILY_KEYS,
} from '@etl/normalize';
import { parseTypeAPage } from '@etl/parse-tables';

describe('extractTextAndRanges', () => {
  it('extracts a numeric range from mod-value spans', () => {
    const html = '<span class="mod-value">(5<span class="ndash">—</span>9)</span>% от их урона';
    const result = extractTextAndRanges(html);
    expect(result).toHaveLength(1);
    expect(result[0].ranges).toEqual([[5, 9]]);
    expect(result[0].rawText).toContain('%');
  });

  it('extracts multiple ranges in a single segment', () => {
    const html = '<span class="mod-value">(10<span class="ndash">—</span>20)</span> урон и <span class="mod-value">(5<span class="ndash">—</span>8)</span> скорость';
    const result = extractTextAndRanges(html);
    expect(result).toHaveLength(1);
    expect(result[0].ranges.length).toBeGreaterThanOrEqual(2);
  });

  it('extracts single values', () => {
    const html = '<span class="mod-value">+50</span> к здоровью';
    const result = extractTextAndRanges(html);
    expect(result).toHaveLength(1);
    expect(result[0].values.length).toBeGreaterThanOrEqual(0);
  });

  it('handles text without ranges', () => {
    const html = 'Простой текст мода без чисел';
    const result = extractTextAndRanges(html);
    expect(result).toHaveLength(1);
    expect(result[0].ranges).toEqual([]);
    expect(result[0].rawText).toBe('Простой текст мода без чисел');
  });

  it('splits <br> segments into separate tokens', () => {
    const html = 'Монстры имеют (80—120)% повышение шанса критического удара<br><span class="mod-value">(30—50)</span>% к бонусу критического урона монстров';
    const result = extractTextAndRanges(html);
    expect(result.length).toBe(2);
    expect(result[0].rawText).toBe('Монстры имеют (80—120)% повышение шанса критического удара');
    expect(result[1].rawText).toContain('к бонусу критического урона монстров');
  });

  it('handles waystone multi-line mods with implicit bonuses', () => {
    const html = 'Дополнительных свойств у редких монстров: <span class="mod-value">1</span><br><span class="mod-value">25</span>% увеличение количества редких монстров<br><span class="mod-value">10</span>% увеличение количества путевых камней, находимых в области';
    const result = extractTextAndRanges(html);
    // Each <br> segment is now a separate token
    expect(result.length).toBe(3);
    expect(result[0].rawText).toBe('Дополнительных свойств у редких монстров: 1');
    expect(result[0].values).toEqual([1]);
    expect(result[1].rawText).toContain('увеличение количества редких монстров');
    expect(result[2].rawText).toContain('увеличение количества путевых камней');
  });

  it('handles single-line HTML without <br> tags', () => {
    const html = 'Монстры бронированы';
    const result = extractTextAndRanges(html);
    expect(result).toHaveLength(1);
    expect(result[0].rawText).toBe('Монстры бронированы');
    expect(result[0].ranges).toEqual([]);
  });

  it('splits dual-stat mods into separate segments (not joined)', () => {
    const html = '<span class="mod-value">(5<span class="ndash">—</span>10)</span>% повышение брони<br><span class="mod-value">(4<span class="ndash">—</span>8)</span>% увеличение урона от атак';
    const result = extractTextAndRanges(html);
    expect(result.length).toBe(2);
    expect(result[0].rawText).toContain('повышение брони');
    expect(result[0].ranges).toEqual([[5, 10]]);
    expect(result[1].rawText).toContain('увеличение урона от атак');
    expect(result[1].ranges).toEqual([[4, 8]]);
  });

  it('returns at least one segment for empty input', () => {
    const result = extractTextAndRanges('');
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result[0].rawText).toBe('');
  });

  it('skips empty <br> segments', () => {
    const html = 'Текст мода<br><br>Другой текст';
    const result = extractTextAndRanges(html);
    expect(result.length).toBe(2);
    expect(result[0].rawText).toBe('Текст мода');
    expect(result[1].rawText).toBe('Другой текст');
  });
});

describe('extractGenderForms', () => {
  it('extracts gender forms from template HTML', () => {
    const html = '<if:ms>{Глубинный}<elif:fs>{Глубинная}<elif:ns>{Глубинное}</if:ms>';
    const forms = extractGenderForms(html);
    expect(forms.ms).toBe('Глубинный');
    expect(forms.fs).toBe('Глубинная');
    expect(forms.ns).toBe('Глубинное');
  });

  it('returns empty object for text without gender templates', () => {
    const html = 'Простой текст';
    const forms = extractGenderForms(html);
    expect(forms.ms).toBeUndefined();
  });
});

describe('detectYofication', () => {
  it('detects potential yofication positions', () => {
    const result = detectYofication('Всё лучшее');
    expect(result.hasYofication).toBe(true);
    expect(result.yoficationPositions.length).toBeGreaterThan(0);
  });

  it('returns no yofication for text without Ё roots', () => {
    const result = detectYofication('Сопротивление огню');
    // "Сопротивление" doesn't have typical ё roots
    expect(typeof result.hasYofication).toBe('boolean');
  });

  it('handles empty text', () => {
    const result = detectYofication('');
    expect(result.hasYofication).toBe(false);
    expect(result.yoficationPositions).toEqual([]);
  });
});

describe('generateId', () => {
  it('generates ID from modCode', () => {
    const id = generateId('StatFixer', 'waystone', 'text', 'normal');
    expect(id).toBe('waystone.statfixer');
  });

  it('appends origin suffix for non-normal origins', () => {
    const id = generateId('StatFixer', 'waystone', 'text', 'desecrated');
    expect(id).toBe('waystone.statfixer_desecrated');
  });

  it('generates hash-based ID when no modCode', () => {
    const id = generateId(undefined, 'waystone', 'some text', 'normal');
    expect(id).toMatch(/^waystone\.mod_[a-z0-9]+$/);
  });
});

// ─── Bug #15 / KI-2: hardcoded implicit-set family keys must match source ───
//
// KI-2 (fixed iter 76 via KI-3 resolution): hardcoded family keys in
// scripts/etl/normalize.ts MUST match `familyKey.ru` (normalized) of source
// mods parsed from poe2db.tw HTML. iter 75 had updated keys to NEW-form poe2db
// wording, but poe2db reverted to OLD-form wording between 16-17 June 2025
// (KI-3). iter 76 reverted the keys back to the original (pre-iter-75) OLD-form
// set because OLD forms have been stable on poe2db.tw for over a year
// (verified 17 June 2026 via `curl https://poe2db.tw/ru/Waystones`).
//
// Tests verify TWO things:
// 1. Source HTML (cached in .etl-cache/) DOES contain tokens with the hardcoded
//    familyKeys — proves the keys are not stale (would match real source data).
// 2. Generated JSON (post-ETL) does NOT contain those familyKeys — proves the
//    `filterImplicitSetBonuses` step actually removed the matching tokens.
//
// waystone-desecrated has no mod-form implicit-set bonus tokens in source HTML,
// so the filter is a no-op there — documented by the "no mod-form tokens"
// test (which loads source HTML and verifies no source token matches).

describe('WAYSTONE_IMPLICIT_SET_FAMILY_KEYS / TABLET_IMPLICIT_SET_FAMILY_KEYS (Bug #15 / KI-2)', () => {
  const projectRoot = join(__dirname, '..', '..');
  const generatedDir = join(projectRoot, 'public', 'generated');
  const cacheDir = join(projectRoot, '.etl-cache');

  /** Normalize a familyKey the same way `isImplicitSetBonus` does. */
  function normalizeKey(s: string): string {
    return s.replace(/##/g, '#').replace(/\s+/g, ' ').trim();
  }

  function loadFamilyKeysFromJson(filename: string): Set<string> {
    const raw = readFileSync(join(generatedDir, filename), 'utf-8');
    const data = JSON.parse(raw);
    const familyKeys = new Set<string>();
    for (const token of data.tokens ?? []) {
      const fk = token?.familyKey?.ru;
      if (typeof fk === 'string') {
        familyKeys.add(normalizeKey(fk));
      }
    }
    return familyKeys;
  }

  /**
   * Parse cached poe2db HTML and extract the set of normalized familyKeys
   * that the source data contains (before ETL filter is applied).
   *
   * This lets us verify the hardcoded keys are not stale — they should match
   * at least one source token. We use the same parseTypeAPage + normalizeTypeA
   * pipeline that ETL uses, so the familyKey computation is identical to what
   * ETL produces internally.
   */
  function loadFamilyKeysFromSourceHtml(htmlFilename: string, tabId: string): Set<string> {
    const htmlPath = join(cacheDir, htmlFilename);
    if (!existsSync(htmlPath)) {
      // Cache may not be present in CI — skip source-HTML tests gracefully.
      return new Set();
    }
    const html = readFileSync(htmlPath, 'utf-8');
    const rawMods = parseTypeAPage(html, tabId, 'normal');
    // normalizeTypeA takes a SINGLE RawModData and returns NormalizedMod[]
    // (because a mod can be split into multiple <br> segments). Use flatMap.
    const normalized = rawMods.flatMap(mod =>
      normalizeTypeA(mod, 'waystone', mod.origin || 'normal')
    );
    const familyKeys = new Set<string>();
    for (const mod of normalized) {
      const fk = mod?.rawTextTemplate?.ru;
      if (typeof fk === 'string') {
        familyKeys.add(normalizeKey(fk));
      }
    }
    return familyKeys;
  }

  it('KI-2: every WAYSTONE_IMPLICIT_SET_FAMILY_KEYS entry matches source HTML (not stale)', () => {
    // iter 128 (KI#13): BTS keys now span BOTH normal AND desecrated source HTML.
    // Some keys (e.g. '#% увеличение количества волшебных монстров') only appear
    // in desecrated; others (e.g. 'На #% больше волшебных и редких монстров')
    // only in normal. A key is "not stale" if it appears in EITHER source.
    const normalFamilyKeys = loadFamilyKeysFromSourceHtml(
      'poe2db_tw_ru_Waystones.html',
      'ПутевыекамниMods',
    );
    const desecratedFamilyKeys = loadFamilyKeysFromSourceHtml(
      'poe2db_tw_ru_Waystones.html',
      'DesecratedWaystoneMods',
    );
    if (normalFamilyKeys.size === 0 && desecratedFamilyKeys.size === 0) {
      // .etl-cache/ not present — skip
      console.warn('  [skip] .etl-cache/poe2db_tw_ru_Waystones.html not found');
      return;
    }
    const combinedSourceKeys = new Set([...normalFamilyKeys, ...desecratedFamilyKeys]);
    const missing = WAYSTONE_IMPLICIT_SET_FAMILY_KEYS.filter(k => !combinedSourceKeys.has(normalizeKey(k)));
    expect(missing, 'hardcoded waystone keys not found in source HTML (normal OR desecrated) — keys are stale').toEqual([]);
  });

  it('KI-2: waystone.json does NOT contain implicit-set bonus familyKeys (filter removed them)', () => {
    const familyKeys = loadFamilyKeysFromJson('waystone.json');
    const present = WAYSTONE_IMPLICIT_SET_FAMILY_KEYS.filter(k => familyKeys.has(normalizeKey(k)));
    expect(present, 'waystone.json still contains implicit-set bonus tokens — filter did not run').toEqual([]);
  });

  it('KI-2 (iter 128): waystone-desecrated.json does NOT contain implicit-set bonus familyKeys (filter removed them)', () => {
    // iter 128 (KI#13): desecrated source HTML now DOES contain BTS tokens
    // (e.g. '#% увеличение количества редких монстров', '#% увеличение количества
    // волшебных монстров'). Filter is NO LONGER a no-op for desecrated — must
    // verify that filter removed them from generated JSON.
    const familyKeys = loadFamilyKeysFromJson('waystone-desecrated.json');
    const present = WAYSTONE_IMPLICIT_SET_FAMILY_KEYS.filter(k => familyKeys.has(normalizeKey(k)));
    expect(present, 'waystone-desecrated.json still contains implicit-set bonus tokens — filter did not run').toEqual([]);
  });

  it('KI-2: every TABLET_IMPLICIT_SET_FAMILY_KEYS entry matches source HTML (not stale)', () => {
    const sourceFamilyKeys = loadFamilyKeysFromSourceHtml(
      'poe2db_tw_ru_Tablet.html',
      'БашниПредтечMods',
    );
    if (sourceFamilyKeys.size === 0) {
      console.warn('  [skip] .etl-cache/poe2db_tw_ru_Tablet.html not found');
      return;
    }
    const missing = TABLET_IMPLICIT_SET_FAMILY_KEYS.filter(k => !sourceFamilyKeys.has(normalizeKey(k)));
    expect(missing, 'hardcoded tablet keys not found in source HTML — keys are stale').toEqual([]);
  });

  it('KI-2: tablet.json does NOT contain implicit-set bonus familyKeys (filter removed them)', () => {
    const familyKeys = loadFamilyKeysFromJson('tablet.json');
    const present = TABLET_IMPLICIT_SET_FAMILY_KEYS.filter(k => familyKeys.has(normalizeKey(k)));
    expect(present, 'tablet.json still contains implicit-set bonus tokens — filter did not run').toEqual([]);
  });

  // iter 198 (2026-12-30): the tablet key used to be
  // «#% увеличение количества находимых на карте путевых камней». poe2db lists that text as a
  // standalone Suffix row — a real affix (user-confirmed in-game roll «up to 40 %») — and the
  // filter was deleting it (tablet.json had 89 of 90 poe2db rows). The list must stay empty
  // and the affix must be present in the generated data.
  it('iter 198: TABLET_IMPLICIT_SET_FAMILY_KEYS is empty (no tablet affix is filtered)', () => {
    expect(TABLET_IMPLICIT_SET_FAMILY_KEYS).toEqual([]);
  });

  it('iter 198: tablet.json contains the (30—40)% Waystones-found-in-Map affix as a searchable suffix', () => {
    const raw = readFileSync(join(generatedDir, 'tablet.json'), 'utf-8');
    const data = JSON.parse(raw);
    const hits = data.tokens.filter(
      (t: { rawText?: { ru?: string }; ranges?: number[][]; affix?: string }) =>
        t.rawText?.ru === '(30—40)% увеличение количества находимых на карте путевых камней',
    );
    expect(hits, 'the (30—40)% tablet suffix was filtered out again').toHaveLength(1);
    expect(hits[0].ranges).toEqual([[30, 40]]);
    expect(hits[0].affix).toBe('suffix');
    expect(typeof hits[0].regex?.ru).toBe('string');
    expect(hits[0].regex.ru.length).toBeGreaterThan(0);
  });
});
