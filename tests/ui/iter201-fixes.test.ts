import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildAstFromSelections, applyRuntimeYofication } from '@ui/hooks/category-ast-utils';
import { compile } from '@core/compiler';
import { matchPoE2RegexItem } from '@core/poe2-regex-matcher';
import type { GameToken } from '@shared/types';

/**
 * iter 201 — regression net for the three in-game-confirmed fixes of the
 * 2026-12-30 stash-pool session (all 14 pool tests verified in-game, RU
 * client; the FP test №4 became the bug report that drove this iteration):
 *
 *  1. CHIP max-only clamp: a value typed into a per-mod chip input sets
 *     exact=true, and the iter-199/200 enumMin clamp used to skip exact
 *     groups — «до 22» via the chip FP-highlighted a 23 roll (in-game
 *     confirmed). The chip path must now clamp AND compile byte-identically
 *     to the global min/max path.
 *  2. POSITION-BASED SLOT MAPPING: a mixed «от # до ##» member of a
 *     dual-number family maps its roll to «2е» (slot 1), not slot 0 — a
 *     «1е» family filter must not AND a «до ≥N» group built from the mixed
 *     member's roll, and «2е» filters must cover the mixed member.
 *  3. `[(%]` END ANCHOR on every max-side form (RANGE: distributed into
 *     top-level alternatives; MULTI_RANGE: inside each alternative): the
 *     rolled affix always renders «value(min-max)», so a shorter
 *     alternative can no longer FP-match a longer roll's leading digits —
 *     including mixed-digit families (ring slot-1 spans 2..37) where the
 *     enumMin clamp alone leaves single-digit alternatives.
 *
 * The POOL below is the user's real stash (Ctrl+C 2026-12-30, 8 items);
 * poolHits mirrors the in-game stash search: an item highlights when any
 * of its blocks matches.
 */
const generatedDir = join(__dirname, '..', '..', 'public', 'generated');
const loadTokens = (file: string): GameToken[] =>
  JSON.parse(readFileSync(join(generatedDir, file), 'utf8')).tokens as GameToken[];

const POOL: { id: string; mods: string[] }[] = [
  { id: 'sapfir', mods: [
    'Значимые пассивные умения в радиусе также дают: 11(8-12)% увеличение области действия присутствия',
    'Улучшает радиус до большого',
    '25% ослабление эффекта малых пассивных умений в радиусе',
    'Значимые пассивные умения в радиусе также дают: 10(8-12)% увеличение бонуса к критическому урону приспешников',
    'Значимые пассивные умения в радиусе также дают: Восстанавливает 1% здоровья при убийстве',
    'Расколотый предмет',
  ]},
  { id: 'waystone', mods: [
    'Уровень монстров: 79',
    'Доступно возрождений: 0', 'Редкость предметов: +36%', 'Размер групп монстров: +19%',
    'Редкость монстров: +23%', 'Эффективность монстров: +26%', 'Шанс выпадения путевого камня: +140%',
    'Монстры имеют 93(90-100)% увеличение накопления шкалы оглушения',
    'На 23(20-25)% больше здоровья монстров',
    'Монстры с 18(15-20)% шансом могут наложить кровотечение при нанесении удара',
    'Скорость атаки, сотворения чар и передвижения монстров повышена на 12(10-15)%',
    '110(100-119)% усиление наложения стихийных состояний у монстров',
    'Игроки имеют на 26(30-25)% меньше скорости перезарядки умений',
    '-8(-8--6)% максимум сопротивлений игроков',
    'Область проклята Уязвимостью к стихиям',
    'Осквернено',
  ]},
  { id: 'tablet', mods: [
    'Добавляет калгууранскую экспедицию на карту',
    'Осталось зарядов - 8',
    '16(12-18)% увеличение количества получаемого опыта на карте',
    '6(5-7)% увеличение размера групп монстров на карте',
    '23(15-25)% увеличение количества веризия, выпадающего из монстров веризиевых реликтов',
    '37(30-40)% увеличение количества находимых на карте путевых камней',
    'На карте с увеличенным на 79(70-100)% шансом можно встретить Сущности',
    'Осквернено',
  ]},
  { id: 'ring', mods: [
    '8(6-15)% повышение редкости найденных предметов',
    'Добавляет от 15(14-15) до 23(22-24) урона от холода к атакам',
    '30(29-34)% увеличение урона хаосом',
    '+33(31-33) к силе',
    '+44(41-45)% к сопротивлению холоду',
  ]},
  { id: 'ruby', mods: [
    '5(4-6)% увеличение области действия',
    '14(12-16)% увеличение урона тотемов',
    '8(6-9)% повышение скорости регенерации здоровья',
    '6(4-6)% увеличение области действия песчаных дисков',
  ]},
  { id: 'amulet', mods: [
    '+10(10-15) к духу',
    '7(7-8)% увеличение максимума здоровья',
    '48(42-48)% увеличение урона от чар',
    '+1 к уровню всех камней умений ближнего боя',
    '7(6-10)% повышение редкости найденных предметов',
  ]},
  { id: 'gloves', mods: [
    'Добавляет от 14(12-19) до 30(22-32) физического урона к атакам',
    'Добавляет от 22(20-24) до 33(33-36) урона от огня к атакам',
    'Добавляет от 1(1-2) до 46(41-47) урона от молнии к атакам',
    '+38(38-43)% брони также применяется к получаемому урону от стихий',
    '+30(26-30)% к сопротивлению молнии',
    '20(20-24)% повышение шанса критического удара',
  ]},
  { id: 'relic', mods: [
    'Боссы наносят уменьшенный на 6(7-6)% урон',
    '+35(31-35)% к сопротивлению чести',
  ]},
];
const poolHits = (rx: string) => POOL.filter(t => matchPoE2RegexItem(rx, { mods: t.mods })).map(t => t.id);

/** The UI flow: click a family group (all tiers of the family selected),
 *  type values into the chip's slot inputs (per-token slotOverrides). */
function chipFamilyRegex(file: string, needle: RegExp, slots: Record<number, { min?: number; max?: number }>): string {
  const tokens = loadTokens(file);
  const seed = tokens.find(t => needle.test(t.rawText.ru));
  if (!seed) throw new Error(`no seed for ${needle}`);
  const family = tokens.filter(t => t.familyKey.ru === seed.familyKey.ru && t.affix === seed.affix);
  const firstRanged = family.find(t => t.ranges.length > 0);
  if (!firstRanged) throw new Error(`no ranged member for ${needle}`);
  const ast = buildAstFromSelections(
    family, new Set(), null, null, false, 'ru',
    { [firstRanged.id]: { slotOverrides: slots } }, 'and'
  );
  return applyRuntimeYofication(compile(ast!), family, 'ru');
}

/** The global min/max flow (CategoryControlPanel fields → filterSlotIndex 0). */
function globalFamilyRegex(file: string, needle: RegExp, min: number | null, max: number | null): string {
  const tokens = loadTokens(file);
  const seed = tokens.find(t => needle.test(t.rawText.ru))!;
  const family = tokens.filter(t => t.familyKey.ru === seed.familyKey.ru && t.affix === seed.affix);
  const ast = buildAstFromSelections(family, new Set(), min, max, false, 'ru', {}, 'and');
  return applyRuntimeYofication(compile(ast!), family, 'ru');
}

describe('iter 201: user stash pool (8 items, in-game verified 2026-12-30) — chip-path forms', () => {
  it('T1 sapphire «дают: N%» colon form, min=11 → only the sapphire (ruby «области действия» must stay dark)', () => {
    const rx = chipFamilyRegex('jewel-time-lost.json', /области действия присутствия$/, { 0: { min: 11 } });
    expect(rx).toBe('"радиусе также дают: (1[1-9]|[2-9][0-9]|\\d{3,}).*присутствия"');
    expect(poolHits(rx)).toEqual(['sapfir']);
  });

  it('T1n min=12 → nothing (rolled 11)', () => {
    expect(poolHits(chipFamilyRegex('jewel-time-lost.json', /области действия присутствия$/, { 0: { min: 12 } }))).toEqual([]);
  });

  it('T3 waystone mid-number «На 23(20-25)% здоровья монстров», min=23 → the waystone', () => {
    const rx = chipFamilyRegex('waystone.json', /\(20—25\)% больше здоровья монстров/, { 0: { min: 23 } });
    expect(rx).toBe('"На (2[3-9]|[3-9][0-9]|\\d{3,}).*здоровья монстров"');
    expect(poolHits(rx)).toEqual(['waystone']);
  });

  it('T3n «до 22» via CHIP — the in-game-confirmed FP (№4) is fixed: no highlight of the 23 roll', () => {
    const rx = chipFamilyRegex('waystone.json', /\(20—25\)% больше здоровья монстров/, { 0: { max: 22 } });
    expect(rx).toBe('"На 1[0-9][(%].*здоровья монстров|На 2[0-2][(%].*здоровья монстров"');
    expect(poolHits(rx)).toEqual([]);
  });

  it('T3n chip «до 22» compiles byte-identically to the global «до 22» (iter 201: exact no longer skips the clamp)', () => {
    const chip = chipFamilyRegex('waystone.json', /\(20—25\)% больше здоровья монстров/, { 0: { max: 22 } });
    const global = globalFamilyRegex('waystone.json', /\(20—25\)% больше здоровья монстров/, null, 22);
    expect(chip).toBe(global);
  });

  it('T4 waystone F-12 flipped «26(30-25)% меньше перезарядки», min=26 → the waystone; min=27 → nothing', () => {
    const rx = chipFamilyRegex('waystone.json', /\(30—25\)% меньше скорости перезарядки/, { 0: { min: 26 } });
    expect(rx).toBe('"Игроки имеют на (2[6-9]|[3-9][0-9]|\\d{3,}).*перезарядки умений"');
    expect(poolHits(rx)).toEqual(['waystone']);
    expect(poolHits(chipFamilyRegex('waystone.json', /\(30—25\)% меньше скорости перезарядки/, { 0: { min: 27 } }))).toEqual([]);
  });

  it('T5 ring dual-number slot binding: «2е ≥23» → ring; «2е ≥24» → nothing; «1е ≥16» → nothing (roll 15); «1е ≥15» → ring', () => {
    expect(poolHits(chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 1: { min: 23 } }))).toEqual(['ring']);
    expect(poolHits(chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 1: { min: 24 } }))).toEqual([]);
    expect(poolHits(chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 0: { min: 16 } }))).toEqual([]);
    expect(poolHits(chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 0: { min: 15 } }))).toEqual(['ring']);
  });

  it('T5x «1е до 20» — mixed-digit family (slot-0 tiers 3..24): clamped + anchored + distributed, ring (15) matches', () => {
    const rx = chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 0: { max: 20 } });
    expect(rx).toBe('"Добавляет от [3-9][(%].*холода к атакам|Добавляет от 1[0-9][(%].*холода к атакам|Добавляет от 20[(%].*холода к атакам" "холода к атакам"');
    expect(poolHits(rx)).toEqual(['ring']);
  });

  it('T5m both slots (MULTI_RANGE): «1е ≥15» + «2е ≥23» → the ring', () => {
    const rx = chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 0: { min: 15 }, 1: { min: 23 } });
    expect(poolHits(rx)).toEqual(['ring']);
  });

  it('T6 tablet «37(30-40)% путевых камней», min=37 → the tablet; min=38 → nothing', () => {
    const rx = chipFamilyRegex('tablet.json', /находимых на карте путевых камней$/, { 0: { min: 37 } });
    expect(rx).toBe('"^(3[7-9]|[4-9][0-9]|\\d{3,}).*карте путевых камней"');
    expect(poolHits(rx)).toEqual(['tablet']);
    expect(poolHits(chipFamilyRegex('tablet.json', /находимых на карте путевых камней$/, { 0: { min: 38 } }))).toEqual([]);
  });

  it('T7 amulet «48(42-48)% урона от чар», min=45 → the amulet', () => {
    const rx = chipFamilyRegex('amulet.json', /увеличение урона от чар$/, { 0: { min: 45 } });
    expect(rx).toBe('"^(4[5-9]|[5-9][0-9]|\\d{3,}).*увеличение урона от чар" "!при"');
    expect(poolHits(rx)).toEqual(['amulet']);
  });

  it('T8 ruby «14(12-16)% урона тотемов», min=14 → the ruby', () => {
    const rx = chipFamilyRegex('jewel.json', /увеличение урона тотемов$/, { 0: { min: 14 } });
    expect(rx).toBe('"^(1[4-9]|[2-9][0-9]|\\d{3,}).*урона тотемов"');
    expect(poolHits(rx)).toEqual(['ruby']);
  });

  it('T9 relic «Боссы наносят уменьшенный на 6(7-6)% урон» (SanctumBossReducedDamage, added by the iter-201 ETL 7-base extension), min=6 → the relic', () => {
    const rx = chipFamilyRegex('relic.json', /Боссы наносят уменьшенный на \(7—6\)/, { 0: { min: 6 } });
    expect(rx).toBe('"Боссы наносят" "наносят уменьшенный на ([6-9]|\\d{2,}).*урон"');
    expect(poolHits(rx)).toEqual(['relic']);
  });

  it('T10 relic «+35(31-35)% к сопротивлению чести» (honor-resist tier group B, previously missing from relic.json), min=35 → the relic', () => {
    const rx = chipFamilyRegex('relic.json', /\+\(31—35\)% к сопротивлению чести/, { 0: { min: 35 } });
    expect(rx).toBe('"^\\+(3[5-9]|[4-9][0-9]|\\d{3,}).*к сопротивлению чести"');
    expect(poolHits(rx)).toEqual(['relic']);
  });
});

describe('iter 201: mixed-token slot alignment (position-based slots)', () => {
  it('«2е ≥3» covers the mixed fixed+roll member «от 1 до 3(2-3)» — its roll is slot 1', () => {
    const rx = chipFamilyRegex('ring.json', /от 1 до \(2—3\)/, { 1: { min: 3 } });
    expect(matchPoE2RegexItem(rx, { mods: ['Добавляет от 1 до 3(2-3) урона от холода к атакам'] })).toBe(true);
    expect(matchPoE2RegexItem(rx, { mods: ['Добавляет от 1 до 2(2-3) урона от холода к атакам'] })).toBe(false);
  });

  it('«1е ≥15» on the dual family does NOT AND a «до (…)» group built from the mixed member (the iter-200 bug shape)', () => {
    const rx = chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 0: { min: 15 } });
    expect(rx).not.toMatch(/"до \(/);
    expect(rx).toContain('"Добавляет от (1[5-9]|[2-9][0-9]|\\d{3,}).*холода к атакам"');
  });
});

describe('iter 201: MULTI_RANGE max-side slot is clamped and per-alternative anchored', () => {
  const rx = chipFamilyRegex('ring.json', /от \(14—15\) до \(22—24\)/, { 0: { min: 15 }, 1: { max: 23 } });

  it('compiles the max slot as an in-alternative anchored enumeration (no bare single-digit FP, no backtracking trap)', () => {
    expect(rx).toContain('до ([5-9][(%]|1[0-9][(%]|2[0-3][(%])');
  });
  it('matches (15,23) and (15,20); rejects (16,25) — 25 > 23 — and (9,11) — 9 < 15', () => {
    const line = (a: number, b: number) => `Добавляет от ${a}(${a}-${a + 1}) до ${b}(${b - 1}-${b}) урона от холода к атакам`;
    expect(matchPoE2RegexItem(rx, { mods: [line(15, 23)] })).toBe(true);
    expect(matchPoE2RegexItem(rx, { mods: [line(15, 20)] })).toBe(true);
    expect(matchPoE2RegexItem(rx, { mods: [line(16, 25)] })).toBe(false);
    expect(matchPoE2RegexItem(rx, { mods: [line(9, 11)] })).toBe(false);
  });
});

describe('iter 201: mixed values-only + ranged families under a numeric filter (F-25)', () => {
  it('relic «Боссы наносят уменьшенный на #% урон»: the fixed 5% tier is NOT a MUST literal — min=6 matches the (7—6) roll, min=11 matches the (10—8) roll', () => {
    const rx6 = chipFamilyRegex('relic.json', /Боссы наносят уменьшенный на \(7—6\)/, { 0: { min: 6 } });
    expect(rx6).not.toContain('на 5'); // the value-pinned literal must be gone
    expect(matchPoE2RegexItem(rx6, { mods: ['Боссы наносят уменьшенный на 6(7-6)% урон'] })).toBe(true);
    expect(matchPoE2RegexItem(rx6, { mods: ['Боссы наносят уменьшенный на 5% урон'] })).toBe(false);

    const rx11 = chipFamilyRegex('relic.json', /Боссы наносят уменьшенный на \(10—8\)/, { 0: { min: 11 } });
    expect(matchPoE2RegexItem(rx11, { mods: ['Боссы наносят уменьшенный на 12(12-9)% урон'] })).toBe(true);
    expect(matchPoE2RegexItem(rx11, { mods: ['Боссы наносят уменьшенный на 10(10-8)% урон'] })).toBe(false);
  });

  it('tablet «дополнительных алтарей: #» (pre-iter-201 mixed family): min=1 keeps the ranged tier, drops the fixed 1; no filter keeps both as literals', () => {
    const rxFilter = chipFamilyRegex('tablet.json', /дополнительных алтарей/, { 0: { min: 1 } });
    expect(rxFilter).not.toContain(' 1'); // the value-pinned literal must be gone
    expect(matchPoE2RegexItem(rxFilter, { mods: ['На карте можно встретить дополнительных алтарей: 2(1-2)'] })).toBe(true);
    // the fixed tier's own value 1 legitimately satisfies ≥1 (1 >= 1)
    expect(matchPoE2RegexItem(rxFilter, { mods: ['На карте можно встретить дополнительных алтарей: 1'] })).toBe(true);

    const rx2 = chipFamilyRegex('tablet.json', /дополнительных алтарей/, { 0: { min: 2 } });
    expect(matchPoE2RegexItem(rx2, { mods: ['На карте можно встретить дополнительных алтарей: 1'] })).toBe(false);
    expect(matchPoE2RegexItem(rx2, { mods: ['На карте можно встретить дополнительных алтарей: 2(1-2)'] })).toBe(true);

    const rxNoFilter = chipFamilyRegex('tablet.json', /дополнительных алтарей/, {});
    expect(matchPoE2RegexItem(rxNoFilter, { mods: ['На карте можно встретить дополнительных алтарей: 1'] })).toBe(true);
  });
});
