import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildAstFromSelections } from '@ui/hooks/category-ast-utils';
import { compile } from '@core/compiler';
import { matchPoE2RegexItem } from '@core/poe2-regex-matcher';
import type { GameToken } from '@shared/types';

/**
 * iter 199 — in-game verified regex forms (RU client, Ctrl+C 2026-12-30).
 *
 * The client renders a rolled ranged mod as «value(min-max)» with a plain
 * hyphen, e.g. «39(30-40)% увеличение количества находимых на карте путевых
 * камней». Verified in-game on precursor tablets:
 *  - `^` anchors to the MOD LINE (the «{ Суффикс "…" }» header is a separate
 *    block; «Суффикс.*путевых камней» matches nothing);
 *  - min / min–max forms `^([3-9][0-9]|\d{3,}).*suffix`, `^3[0-5].*suffix` work;
 *  - max-only `^([0-9]|[1-2][0-9]|30).*suffix` wrongly highlighted 39 % — the
 *    single-digit alternative matches the leading digit (FP, tests №10/№11);
 *  - exact enumeration without the bare `[0-9]` alternative is correct
 *    (tests №12/№13) and the character class `[(%]` after the number works
 *    (tests №14/№15) — the roll is always followed by `(`.
 */
const generatedDir = join(__dirname, '..', '..', 'public', 'generated');
const loadTokens = (file: string) =>
  JSON.parse(readFileSync(join(generatedDir, file), 'utf-8')).tokens as GameToken[];
const find = (file: string, re: RegExp) =>
  loadTokens(file).find(t => re.test(t.rawText.ru)) as GameToken;

function compileSelection(tok: GameToken, min: number | null, max: number | null): string {
  const ast = buildAstFromSelections([tok], new Set(), min, max, false, 'ru', {}, 'and');
  return ast ? compile(ast) : '(null)';
}
/** compile() wraps the result in quotes — compare the bare pattern. */
const unq = (s: string) => s.replace(/^"(.*)"$/, '$1');
const gameLine = (rx: string, line: string) => matchPoE2RegexItem(rx, { mods: [line] });

describe('iter 199: max-only enumeration starts at the affix\'s own minimum (tests №12/№13)', () => {
  const waystones = find('tablet.json', /находимых на карте путевых камней$/);

  it('max=35 → exact 30–35 enumeration, no bare single-digit alternative', () => {
    // iter 201: + [(%] end anchor (roll always renders as «value(min-max)»)
    expect(unq(compileSelection(waystones, null, 35))).toBe('^3[0-5][(%].*карте путевых камней');
  });
  it('max=40 → exact 30–40 enumeration', () => {
    // iter 201: anchored alternation groups are distributed into top-level
    // alternatives (the in-game engine does not backtrack inside (A|B|C))
    expect(unq(compileSelection(waystones, null, 40))).toBe('^3[0-9][(%].*карте путевых камней|^40[(%].*карте путевых камней');
  });
  it('max below the family minimum → single-value enumeration (matches nothing, no FP)', () => {
    const rx = compileSelection(waystones, null, 25);
    expect(unq(rx)).toBe('^25[(%].*карте путевых камней');
    expect(gameLine(rx, '39(30-40)% увеличение количества находимых на карте путевых камней')).toBe(false);
  });
  it('min-only and min–max forms are unchanged', () => {
    expect(unq(compileSelection(waystones, 35, null))).toBe('^([3-9][0-9]|\\d{3,}).*карте путевых камней');
    expect(unq(compileSelection(waystones, 35, 40))).toBe('^(3[5-9]|40).*карте путевых камней');
  });
  it('multi-tier family: max enumerates from the lowest tier minimum', () => {
    const spell = loadTokens('amulet.json').filter(t =>
      t.origin === 'normal' && /увеличение урона от чар$/.test(t.rawText.ru));
    const rx = compile(buildAstFromSelections(spell, new Set(), null, 20, false, 'ru', {}, 'and')!);
    expect(unq(rx)).toContain('^1[4-9][(%].*увеличение урона от чар|^20[(%].*увеличение урона от чар');
    expect(gameLine(rx, '14(14-18)% увеличение урона от чар')).toBe(true);
    expect(gameLine(rx, '42(42-48)% увеличение урона от чар')).toBe(false);
  });
  it('fractional families fall back to the old form (no integer clamp)', () => {
    const flask = find('belt.json', /Флаконы получают зарядов в секунду: \(0\.5—0\.55\)/);
    const rx = compileSelection(flask, null, 1);
    expect(unq(rx)).toContain('флаконы получают зарядов в секунду');
    expect(unq(rx)).not.toMatch(/\^\(0\|1\)/);
  });
});

describe('iter 199: middle-number tokens with pre-number regexes compile reversed (F-12)', () => {
  it('«Меткость монстров повышена на ##%» — reversed + [(%] anchor', () => {
    const acc = find('waystone.json', /Меткость монстров повышена на \(40—50\)/);
    const rx = compileSelection(acc, 45, null);
    expect(unq(rx)).toBe('меткость монстров повышена на.*[4-9][0-9][(%]|меткость монстров повышена на.*\\d{3,}[(%]');
    expect(gameLine(rx, 'Меткость монстров повышена на 47(40-50)%')).toBe(true);
    // Low tier with a roll of 12: the range digits (10-20) must NOT satisfy the pattern
    expect(gameLine(rx, 'Меткость монстров повышена на 12(10-20)%')).toBe(false);
  });
  it('«Туман Делириума … рассеивается на ##% медленнее» — reversed + [(%] anchor', () => {
    const fog = find('tablet.json', /рассеивается на \(30—20\)% медленнее/);
    const rx = compileSelection(fog, 25, null);
    expect(unq(rx)).toContain('ссеивается.*');
    expect(unq(rx)).toContain('[(%]');
    expect(gameLine(rx, 'Туман Делириума на карте рассеивается на 25(20-30)% медленнее')).toBe(true);
  });
  it('«Алтари Ритуала … дополнительно ## раза» — reversed + [(%] anchor', () => {
    const altars = find('tablet.json', /обновить награды дополнительно/);
    const rx = compileSelection(altars, 2, 3);
    expect(gameLine(rx, 'Алтари Ритуала на карте позволяют обновить награды дополнительно 2(1-3) раза')).toBe(true);
    expect(gameLine(rx, 'Алтари Ритуала на карте позволяют обновить награды дополнительно 1(1-3) раза')).toBe(false);
  });
  it('sign-prefix token («Приспешники имеют +##%…») — no duplicated sign in the reversed form', () => {
    const minion = find('jewel.json', /Приспешники имеют \+\(8—12\)% к сопротивлению хаосу/);
    const rx = compileSelection(minion, 10, null);
    expect(unq(rx)).toContain('\\+');
    expect(unq(rx)).toContain('[(%]');
    expect(gameLine(rx, 'Приспешники имеют +11(8-12)% к сопротивлению хаосу')).toBe(true);
  });
  it('control: post-number suffixes keep the normal form (no [(%])', () => {
    const spirits = find('tablet.json', /встретить духов азмири$/);
    const rx = compileSelection(spirits, 90, null);
    expect(unq(rx)).toBe('с увеличенным на (9[0-9]|\\d{3,}).*встретить духов азмири');
    expect(gameLine(rx, 'На карте с увеличенным на 70(70-100)% шансом можно встретить духов азмири')).toBe(false);
    expect(gameLine(rx, 'На карте с увеличенным на 95(70-100)% шансом можно встретить духов азмири')).toBe(true);
  });
  it('waystone implicits keep the reversed %-anchored form (no clamp, no [(%])', () => {
    const implicit = loadTokens('waystone.json').find(t => t.id === 'waystone.implicit.item_rarity')!;
    const rx = compileSelection(implicit, null, 50);
    expect(unq(rx)).toContain('едкость предметов');
    expect(gameLine(rx, 'Редкость предметов: +30%')).toBe(true);
    expect(gameLine(rx, 'Редкость предметов: +85%')).toBe(false);
  });
});

describe('iter 199: every pre-number middle-number token matches its own in-game rendering', () => {
  /** Same predicate as the F-12 branch in category-ast-utils. */
  const files = [
    'waystone.json', 'waystone-desecrated.json', 'tablet.json', 'relic.json',
    'jewel.json', 'jewel-desecrated.json', 'jewel-corrupted.json', 'jewel-time-lost.json',
    'belt.json', 'ring.json', 'amulet.json',
  ];
  const f12Tokens: { file: string; token: GameToken }[] = [];
  for (const file of files) {
    for (const token of loadTokens(file)) {
      if (!token.ranges?.length || token.affix === 'implicit') continue;
      const tpl = token.rawTextTemplate.ru;
      if (!tpl || !tpl.includes('#') || /^[+-]?#+/.test(tpl) || /#+\s*$/.test(tpl)) continue;
      const firstHash = tpl.indexOf('#');
      const pre = tpl.substring(0, firstHash).toLowerCase();
      const post = tpl.substring(tpl.lastIndexOf('#') + 1).toLowerCase();
      const rx = (token.regex.ru ?? '').toLowerCase();
      if (rx && !post.includes(rx) && pre.includes(rx)) f12Tokens.push({ file, token });
    }
  }

  it('the affected set is non-empty and stays reasonably small', () => {
    expect(f12Tokens.length).toBeGreaterThanOrEqual(20);
    expect(f12Tokens.length).toBeLessThanOrEqual(40);
  });

  it('min filter at the affix minimum matches the «value(min-max)» rendering', () => {
    const failures: string[] = [];
    for (const { file, token } of f12Tokens) {
      const [lo, hi] = [Math.min(...token.ranges[0]), Math.max(...token.ranges[0])];
      if (!Number.isInteger(lo) || !Number.isInteger(hi)) continue;
      const rendering = token.rawText.ru
        .replace(/\(?[+-]?\d+(?:\.\d+)?[—–-][+-]?\d+(?:\.\d+)?\)?/, `${lo}(${lo}-${hi})`);
      const rx = compileSelection(token, lo, null);
      if (!gameLine(rx, rendering)) failures.push(`${file}:${token.id} rx="${rx}" line="${rendering}"`);
    }
    expect(failures, `FN on own rendering:\n  ${failures.join('\n  ')}`).toEqual([]);
  });
});

/**
 * iter 199 — final 8-tablet pool (user-provided Ctrl+C items, 2026-12-30).
 * Pinpoints the exact highlight set of every generated numeric form.
 * The pool: ПК 36/39/30/35/33/39/30/40; monster rarity 16/18; monster
 * effectiveness 14/15; item rarity 11; experience 16; gold 34.
 */
const POOL: { id: string; mods: string[] }[] = [
  { id: 'rarity16/ws36', mods: ['{ Префикс "Изобильная" (Уровень: 1) }', '16(15-20)% увеличение редкости монстров на карте', '{ Суффикс "картографа" (Уровень: 1) }', '36(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'eff14/ws39', mods: ['{ Префикс "Претендентская" (Уровень: 1) }', '14(10-15)% увеличение эффективности монстров', '{ Суффикс "картографа" (Уровень: 1) }', '39(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'itemR11/ws30', mods: ['{ Префикс "Коллекционная" (Уровень: 1) }', '11(8-12)% увеличение редкости находимых на карте предметов', '{ Суффикс "картографа" (Уровень: 1) }', '30(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'ws35', mods: ['{ Суффикс "картографа" (Уровень: 1) }', '35(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'exp16/ws33', mods: ['{ Префикс "Возвышенная" (Уровень: 1) }', '16(12-18)% увеличение количества получаемого опыта на карте', '{ Суффикс "картографа" (Уровень: 1) }', '33(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'eff15/ws39', mods: ['{ Префикс "Претендентская" (Уровень: 1) }', '15(10-15)% увеличение эффективности монстров', '{ Суффикс "картографа" (Уровень: 1) }', '39(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'rarity18/ws30', mods: ['{ Префикс "Изобильная" (Уровень: 1) }', '18(15-20)% увеличение редкости монстров на карте', '{ Суффикс "картографа" (Уровень: 1) }', '30(30-40)% увеличение количества находимых на карте путевых камней'] },
  { id: 'gold34/ws40', mods: ['{ Собственное свойство }', 'Усиливает босса карты на карте', 'Осталось зарядов - 10', '{ Префикс "Богатая" (Уровень: 1) }', '34(25-35)% увеличение количества находимого на карте золота', '{ Суффикс "картографа" (Уровень: 1) }', '40(30-40)% увеличение количества находимых на карте путевых камней'] },
];
const poolHits = (rx: string) => POOL.filter(t => matchPoE2RegexItem(rx, { mods: t.mods })).map(t => t.id);

describe('iter 199: final 8-tablet pool — exact highlight sets', () => {
  const ws = find('tablet.json', /находимых на карте путевых камней$/);
  const monsterRarity = find('tablet.json', /редкости монстров на карте$/);
  const effectiveness = find('tablet.json', /увеличение эффективности монстров$/);
  const itemRarity = find('tablet.json', /редкости находимых на карте предметов$/);
  const experience = find('tablet.json', /получаемого опыта на карте$/);
  const gold = find('tablet.json', /находимого на карте золота$/);

  it('A1 no filter → all 8', () => {
    expect(poolHits(compileSelection(ws, null, null))).toHaveLength(8);
  });
  it('A3 «до 35» → only 30/30/33/35', () => {
    expect(poolHits(compileSelection(ws, null, 35))).toEqual(['itemR11/ws30', 'ws35', 'exp16/ws33', 'rarity18/ws30']);
  });
  it('A4 «до 30» → only the two 30s', () => {
    expect(poolHits(compileSelection(ws, null, 30))).toEqual(['itemR11/ws30', 'rarity18/ws30']);
  });
  it('A5 35–40 → 35/36/39/39/40', () => {
    expect(poolHits(compileSelection(ws, 35, 40))).toEqual(['rarity16/ws36', 'eff14/ws39', 'ws35', 'eff15/ws39', 'gold34/ws40']);
  });
  it('A6 36–40 → 36/39/39/40', () => {
    expect(poolHits(compileSelection(ws, 36, 40))).toEqual(['rarity16/ws36', 'eff14/ws39', 'eff15/ws39', 'gold34/ws40']);
  });
  it('A7 «до 39» → all except the 40', () => {
    expect(poolHits(compileSelection(ws, null, 39))).toHaveLength(7);
    expect(poolHits(compileSelection(ws, null, 39))).not.toContain('gold34/ws40');
  });
  it('B3 monster rarity «до 17» → only 16 (18 excluded — the max-fix key case)', () => {
    expect(poolHits(compileSelection(monsterRarity, null, 17))).toEqual(['rarity16/ws36']);
  });
  it('B4 monster rarity 17–20 → only 18', () => {
    expect(poolHits(compileSelection(monsterRarity, 17, 20))).toEqual(['rarity18/ws30']);
  });
  it('C2 effectiveness «до 14» → only 14', () => {
    expect(poolHits(compileSelection(effectiveness, null, 14))).toEqual(['eff14/ws39']);
  });
  it('C3 effectiveness exactly 15 → only 15', () => {
    expect(poolHits(compileSelection(effectiveness, 15, 15))).toEqual(['eff15/ws39']);
  });
  it('D1 item rarity «до 11» → only 11', () => {
    expect(poolHits(compileSelection(itemRarity, null, 11))).toEqual(['itemR11/ws30']);
  });
  it('E1 experience «до 16» → only 16', () => {
    expect(poolHits(compileSelection(experience, null, 16))).toEqual(['exp16/ws33']);
  });
  it('F1 gold «до 30» → NOTHING (34 > 30; the old form FP-matched via [0-9])', () => {
    expect(poolHits(compileSelection(gold, null, 30))).toEqual([]);
  });
  it('F2 gold «до 35» → only 34', () => {
    expect(poolHits(compileSelection(gold, null, 35))).toEqual(['gold34/ws40']);
  });
  it('G1 AND: ПК 35–40 + monster rarity ≤17 → exactly one tablet', () => {
    const combined = `${compileSelection(ws, 35, 40)} ${compileSelection(monsterRarity, null, 17)}`;
    expect(poolHits(combined)).toEqual(['rarity16/ws36']);
  });
  it('H1 affix header → all 8', () => {
    expect(poolHits('"картографа"')).toHaveLength(8);
  });
});
