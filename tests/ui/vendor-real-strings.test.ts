/**
 * iter 185 — Vendor patterns vs REAL game strings.
 *
 * Regression tests for the vendor tab regex patterns against actual RU-client
 * text extracted from poe2db.tw (25 item-class pages, 6426 modifier strings,
 * fetched 2026-12-05) and intercepted in-game item texts (регис/).
 *
 * Why: the pre-iter-185 patterns were invented word forms that matched NOTHING
 * in the real game text (user report: «+Ур. умений чар» → «чар.*умени» did not
 * highlight items with «+1 к уровню всех камней умений приспешников»).
 *
 * Every test below runs the compiled regex through the project's own block
 * matcher (matchPoE2RegexItem) — the same in-game simulation used by ETL
 * oracle checks.
 */
import { describe, it, expect } from 'vitest';
import { buildVendorCategoryData } from '@data/vendor-adapter';
import { VENDOR_PROPERTIES } from '@data/vendor-properties';
import { buildAstFromSelections } from '@ui/hooks/useCategoryPage';
import { compile } from '@core/compiler';
import { optimize } from '@core/optimizer';
import { matchPoE2RegexItem, type GameItemText } from '@core/poe2-regex-matcher';
import type { SearchLogic } from '@shared/types';
// iter 189: shared item-level builders (replaced the numeric vendor chips).
import { buildItemLevelNode, buildCharLevelNode } from '@ui/components/item-level-conditions';

const LOCALE = 'ru' as const;
const vendorData = buildVendorCategoryData();

/** Compile a vendor selection (want ids) to a PoE2 regex string. */
function compileSelection(
  selectedIds: string[],
  searchLogic: SearchLogic = 'and',
  excludedIds: string[] = [],
): string {
  const sel = new Set(selectedIds);
  const exc = new Set(excludedIds);
  const tokens = vendorData.tokens.filter(t => sel.has(t.id) || exc.has(t.id));
  const ast = buildAstFromSelections(tokens, exc, null, null, true, LOCALE, {}, searchLogic);
  if (!ast) return '';
  return compile(optimize(ast, vendorData.optimizationTable), { round10: true });
}

/** Match a compiled regex against a single-block mod text. */
function matchesMod(regex: string, modText: string): boolean {
  return matchPoE2RegexItem(regex, { mods: [modText] });
}

/** Match against a full item (name + type + property + mods blocks). */
function matchesItem(regex: string, item: GameItemText): boolean {
  return matchPoE2RegexItem(regex, item);
}

// ─── Real game strings (poe2db RU, 2026-12-05) ───

const SKILL_LEVEL_MODS = {
  generic: '+1 к уровню всех камней умений',
  genericPlus2: '+2 к уровню всех камней умений',
  spell: '+1 к уровню всех камней умений чар',
  spellPlus3: '+3 к уровню всех камней умений чар',
  spellFire: '+1 к уровню всех камней умений чар огня',
  spellCold: '+1 к уровню всех камней умений чар холода',
  spellLightning: '+1 к уровню всех камней умений чар молнии',
  spellChaos: '+1 к уровню всех камней умений чар хаоса',
  spellPhysical: '+1 к уровню всех камней умений физических чар',
  spellPhysicalPlus2: '+2 к уровню всех камней умений физических чар',
  minion: '+1 к уровню всех камней умений приспешников',
  minionPlus2: '+2 к уровню всех камней умений приспешников',
  melee: '+1 к уровню всех камней умений ближнего боя',
  projectile: '+1 к уровню всех камней умений снарядов',
  // compound prefix mod (wand): mana + spell level in ONE block
  compoundSpell: '+(142—188) к максимуму маны+1 к уровню всех камней умений чар',
  // sceptre niche families (NOT excluded by the 4-tail exclude)
  herald: '+1 к уровню всех камней умений Вестника',
  totem: '+1 к уровню всех камней умений тотемов',
};

const NON_LEVEL_MODS = {
  aoeSpells: '(8—16)% увеличение области действия умений чар',
  attackSpeed: '(11—13)% повышение скорости атаки',
  minionAttackCastSpeed: 'Приспешники имеют (5—6)% повышение скорости атаки и сотворения чар',
  minionMs10: 'Приспешники имеют 10% повышение скорости передвижения',
  physSpellDamage: '(25—34)% увеличение физического урона от чар',
  increasedFireDamage: '(13—17)% увеличение урона от огня',
  addedFireDamage: 'Добавляет от (11—17) до (19—28) урона от огня',
  strength: '+(13—16) к силе',
  perceptionEffect: '(10—15)% усиление эффекта восприимчивости',
};

describe('iter 186: vendor skill-level patterns match REAL game text', () => {
  it('«+Ур. всех камней умений» matches the generic mod', () => {
    const regex = compileSelection(['mod-skill']);
    expect(regex).toContain('к уровню всех камней умений');
    expect(matchesMod(regex, SKILL_LEVEL_MODS.generic)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.genericPlus2)).toBe(true);
  });

  it('iter 186 (user report): umbrella chip has NO excludes — +4 spells amulet matches', () => {
    // In-game feedback 2026-12-05: the iter-185 exclude tails ('чар' etc.)
    // excluded the very items the user wanted (an amulet with
    // «+4 к уровню всех камней умений чар» was NOT highlighted).
    const regex = compileSelection(['mod-skill']);
    expect(regex).not.toContain('!');
    // every subtype must match the umbrella chip
    expect(matchesMod(regex, SKILL_LEVEL_MODS.spell)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.spellPlus3)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.minion)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.melee)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.projectile)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.spellPhysical)).toBe(true);
    // niche families too
    expect(matchesMod(regex, SKILL_LEVEL_MODS.herald)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.totem)).toBe(true);
    // but non-level mods still do NOT match
    expect(matchesMod(regex, NON_LEVEL_MODS.aoeSpells)).toBe(false);
  });

  it('«+Ур. умений чар» matches spell levels, NOT AoE mods', () => {
    const regex = compileSelection(['mod-skill-spell']);
    expect(regex).toContain('к уровню.*умений чар');
    expect(matchesMod(regex, SKILL_LEVEL_MODS.spell)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.spellPlus3)).toBe(true);
    // compound single-block mod (mana + level)
    expect(matchesMod(regex, SKILL_LEVEL_MODS.compoundSpell)).toBe(true);
    // FP guard: «увеличение области действия умений чар» must NOT match
    expect(matchesMod(regex, NON_LEVEL_MODS.aoeSpells)).toBe(false);
  });

  it('«+Ур. умений приспешников» matches minion levels (user-reported case)', () => {
    const regex = compileSelection(['mod-skill-minion']);
    // optimizer truncates «приспешников» → «приспешник» (TRUNCATED_TAILS_SAFE)
    expect(regex).toContain('умений приспешник');
    expect(matchesMod(regex, SKILL_LEVEL_MODS.minion)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.minionPlus2)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.generic)).toBe(false);
  });

  it('«+Ур. умений ближ. боя» and «+Ур. умений снарядов» match their families', () => {
    const melee = compileSelection(['mod-skill-melee']);
    expect(matchesMod(melee, SKILL_LEVEL_MODS.melee)).toBe(true);
    expect(matchesMod(melee, SKILL_LEVEL_MODS.projectile)).toBe(false);

    const proj = compileSelection(['mod-skill-projectile']);
    expect(matchesMod(proj, SKILL_LEVEL_MODS.projectile)).toBe(true);
    expect(matchesMod(proj, SKILL_LEVEL_MODS.melee)).toBe(false);
  });

  it.each([
    ['mod-skill-fire', SKILL_LEVEL_MODS.spellFire],
    ['mod-skill-cold', SKILL_LEVEL_MODS.spellCold],
    ['mod-skill-lightning', SKILL_LEVEL_MODS.spellLightning],
    ['mod-skill-chaos', SKILL_LEVEL_MODS.spellChaos],
    ['mod-skill-physical', SKILL_LEVEL_MODS.spellPhysical],
    ['mod-skill-physical', SKILL_LEVEL_MODS.spellPhysicalPlus2],
  ])('%s matches %s (real word order «умений чар огня»)', (chipId, modText) => {
    const regex = compileSelection([chipId]);
    expect(matchesMod(regex, modText)).toBe(true);
  });

  it('elemental spell chips do NOT cross-match each other', () => {
    const fire = compileSelection(['mod-skill-fire']);
    expect(matchesMod(fire, SKILL_LEVEL_MODS.spellFire)).toBe(true);
    expect(matchesMod(fire, SKILL_LEVEL_MODS.spellCold)).toBe(false);
    expect(matchesMod(fire, SKILL_LEVEL_MODS.spellPhysical)).toBe(false);
    expect(matchesMod(fire, SKILL_LEVEL_MODS.spell)).toBe(false);
  });

  it('OR mode: skill chips combine into one quoted group', () => {
    const regex = compileSelection(['mod-skill', 'mod-skill-minion'], 'or');
    expect(regex).toContain('|');
    expect(matchesMod(regex, SKILL_LEVEL_MODS.generic)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.minion)).toBe(true);
    expect(matchesMod(regex, SKILL_LEVEL_MODS.minionPlus2)).toBe(true);
  });
});

describe('iter 185: vendor movement-speed patterns match boot implicits', () => {
  const boot30 = { implicits: ['30% повышение скорости передвижения'] };
  const boot10 = { implicits: ['10% повышение скорости передвижения'] };
  const minionMsItem = { mods: [NON_LEVEL_MODS.minionMs10] };

  it('МС 30% matches the boot implicit «30% повышение скорости передвижения»', () => {
    const regex = compileSelection(['30ms']);
    expect(regex).toBe('"^30%.*передвижени"');
    expect(matchesItem(regex, boot30)).toBe(true);
    expect(matchesItem(regex, boot10)).toBe(false);
  });

  it('МС 10% does NOT match the minion MS mod (anchor protects)', () => {
    const regex = compileSelection(['10ms']);
    expect(matchesItem(regex, boot10)).toBe(true);
    expect(matchesItem(regex, minionMsItem)).toBe(false);
  });

  it('МС chips do not match range-notation mods «(20—30)%…»', () => {
    const regex = compileSelection(['30ms']);
    const rangeMod = { mods: ['(20—30)% повышение скорости передвижения'] };
    expect(matchesItem(regex, rangeMod)).toBe(false);
  });
});

describe('iter 185: vendor damage patterns match both property and mod forms', () => {
  const fireProp = { properties: ['Урон от огня: 5.5-9'] };
  const lightningProp = { properties: ['Урон от молнии: 1-45'] };

  it('Урон от огня: matches property AND genitive mods (bare dative tail)', () => {
    const regex = compileSelection(['mod-fire']);
    expect(regex).toBe('"от огня"');
    expect(matchesItem(regex, fireProp)).toBe(true);
    expect(matchesMod(regex, NON_LEVEL_MODS.increasedFireDamage)).toBe(true);
    expect(matchesMod(regex, NON_LEVEL_MODS.addedFireDamage)).toBe(true);
    expect(matchesMod(regex, '(30—40)% увеличение силы накладываемых вашими чарами стихийных недугов')).toBe(false);
    // resistance mods use dative «хаосу/огню» — must NOT match instrumental/dative tails
    expect(matchesMod(regex, '+25% к сопротивлению огню')).toBe(false);
  });

  it('Урон от молний: matches property and mods', () => {
    const regex = compileSelection(['mod-lightning']);
    expect(matchesItem(regex, lightningProp)).toBe(true);
    expect(matchesMod(regex, '(13—17)% увеличение урона от молнии')).toBe(true);
  });

  it('Урон от чар: matches «увеличение урона от чар» mods', () => {
    const regex = compileSelection(['mod-spellDamage']);
    expect(matchesMod(regex, '(20—30)% увеличение урона от чар')).toBe(true);
    expect(matchesMod(regex, NON_LEVEL_MODS.physSpellDamage)).toBe(true);
    expect(matchesMod(regex, '(10—14)% увеличение бонуса к критическому урону от чар')).toBe(true);
  });
});

describe('iter 185: vendor attribute patterns — FP fixes', () => {
  it('Сила: «к силе» matches attribute, NOT «усиление эффекта»', () => {
    const regex = compileSelection(['mod-str']);
    expect(regex).toBe('"к силе"');
    expect(matchesMod(regex, NON_LEVEL_MODS.strength)).toBe(true);
    expect(matchesMod(regex, NON_LEVEL_MODS.perceptionEffect)).toBe(false);
  });

  it('compound attribute mods («к силе, ловкости или интеллекту») still match', () => {
    const str = compileSelection(['mod-str']);
    expect(matchesMod(str, '+(17—20) к силе, ловкости или интеллекту')).toBe(true);
    const int = compileSelection(['mod-int']);
    expect(matchesMod(int, '+(10—15) к интеллекту')).toBe(true);
    const dex = compileSelection(['mod-dex']);
    expect(matchesMod(dex, '+(10—15) к ловкости')).toBe(true);
  });
});

describe('iter 186: vendor class chips match BASE ITEM NAMES (class line is not indexed)', () => {
  // In-game verified by the user (2026-12-05): the class line («Посохи») is NOT
  // searchable — only the base-name block is («Студёный посох»). Chips therefore
  // use base-name stems; `type` below simulates the base-name block.
  const wand = { name: 'Душа нацеливания Джиквани', type: 'Хладный жезл' };
  const staff = { name: 'Посох вечной мерзлоты', type: 'Студёный посох' };
  const qstaff = { name: 'Готический боевой посох', type: 'Боевой посох' };
  const boots = { name: 'Грубые поножи', type: 'Грубые поножи', implicits: ['10% повышение скорости передвижения'] };
  const body = { name: 'Ведьмино облачение', type: 'Ведьмино облачение', properties: ['Броня: 100'] };
  const bodyNaryad = { name: 'Наряд мистика', type: 'Наряд мистика' };
  const talisman = { name: 'Буйный талисман', type: 'Буйный талисман' };
  const shield = { name: 'Гербовый щит', type: 'Гербовый щит' };
  const buckler = { name: 'Кожаный баклер', type: 'Кожаный баклер' };
  const helmet = { name: 'Ржавый большой шлем', type: 'Ржавый большой шлем' };
  const gloves = { name: 'Толстые рукавицы', type: 'Толстые рукавицы' };
  const amulet = { name: 'Унылый фермуар', type: 'Лазурный амулет' };
  const ring = { name: 'Отвратительное потрясение', type: 'Кольцо Разлома' };
  const belt = { name: 'Гнилая подвязка', type: 'Широкий ремень' };
  const dagger = { name: 'Простой кинжал', type: 'Простой кинжал' };
  const bow = { name: 'Грубый лук', type: 'Грубый лук' };
  const spear = { name: 'Охотничье копьё', type: 'Охотничье копьё' };
  const crossbow = { name: 'Тугой самострел', type: 'Тугой самострел' };
  const sceptre = { name: 'Гремящий скипетр', type: 'Гремящий скипетр' };
  const flail = { name: 'Железный кистень', type: 'Железный кистень' };
  const focus = { name: 'Плетёный фокус', type: 'Плетёный фокус' };
  const quiver = { name: 'Колчан охотничьих стрел', type: 'Колчан охотничьих стрел' };

  it.each([
    ['type-wands', wand],
    ['type-staves', staff],
    ['type-q-staves', qstaff],
    ['type-boots', boots],
    ['type-body', body],
    ['type-body', bodyNaryad],
    ['type-talisman', talisman],
    ['type-shields', shield],
    ['type-bucklers', buckler],
    ['type-helm', helmet],
    ['type-gloves', gloves],
    ['type-amulet', amulet],
    ['type-rings', ring],
    ['type-belts', belt],
    ['type-daggers', dagger],
    ['type-bows', bow],
    ['type-spears', spear],
    ['type-crossbow', crossbow],
    ['type-sceptres', sceptre],
    ['type-flails', flail],
    ['type-foci', focus],
    ['type-quiver', quiver],
  ] as const)('%s matches the base-name block of a real item', (chipId, item) => {
    expect(matchesItem(compileSelection([chipId]), item)).toBe(true);
  });

  it('iter 186 (user report): «Посохи» chip highlights plain staves via base names', () => {
    // «^посохи»/«^посох» matched nothing in-game (class line not indexed; the
    // base block starts with an adjective). The rebuilt chip matches the base
    // name «Студёный посох» anywhere in the block.
    const staves = compileSelection(['type-staves']);
    expect(staves).toContain('посох');
    expect(matchesItem(staves, staff)).toBe(true);
    // and stays disjoint from Боевые посохи via the exclude tail
    expect(matchesItem(staves, qstaff)).toBe(false);
  });

  it('Посохи vs Боевые посохи are disjoint (item-wide exclude on the staves chip)', () => {
    const staves = compileSelection(['type-staves']);
    const qstaves = compileSelection(['type-q-staves']);
    expect(matchesItem(qstaves, qstaff)).toBe(true);
    expect(matchesItem(qstaves, staff)).toBe(false);
    // staves chip exclude is item-wide: an item having BOTH the plain-staff
    // base name AND a «боевой посох» block does not match the staves chip
    const hybrid = { name: 'x', type: 'Студёный посох', mods: ['Боевой посох'] };
    expect(matchesItem(staves, hybrid)).toBe(false);
    // (a «боевыми посохами» instrumental-case mod is NOT excluded — the tail
    // is a substring match — but such an item also carries a weapon base name
    // of its own class, so the cross-hit is theoretical only)
  });

  it('Щиты chip does NOT match «энергетического щита» mods (75-FP guard)', () => {
    const shields = compileSelection(['type-shields']);
    expect(matchesItem(shields, shield)).toBe(true);
    const esModItem = { type: 'Перчатки', mods: ['(10—14)% увеличение максимума энергетического щита'] };
    expect(matchesItem(shields, esModItem)).toBe(false);
  });

  it('Нательные доспехи: «^наряд» anchor — «Наряд мистика» matches, «снаряды» mods do not', () => {
    const bodyChip = compileSelection(['type-body']);
    expect(matchesItem(bodyChip, bodyNaryad)).toBe(true);
    const projectileModItem = { type: 'Кольца', mods: ['(10—17)% повышение скорости снарядов'] };
    expect(matchesItem(bodyChip, projectileModItem)).toBe(false);
  });
});

describe('iter 185: user-reported scenario (vendor window)', () => {
  // The user had items with «+1 к умению приспешников» (sceptre/wand family)
  // and «умений физических чар» (wand family) — neither highlighted before.
  it('sceptre with minion levels highlights via «+Ур. умений приспеш.»', () => {
    const regex = compileSelection(['mod-skill-minion']);
    const sceptre: GameItemText = {
      name: 'Душа Джиквани',
      type: 'Скипетры',
      mods: ['+1 к уровню всех камней умений приспешников'],
    };
    expect(matchesItem(regex, sceptre)).toBe(true);
  });

  it('wand with physical spell levels highlights via «+Ур. физ. чар»', () => {
    const regex = compileSelection(['mod-skill-physical']);
    const wandItem: GameItemText = {
      name: 'Наследие Резчика проклятий',
      type: 'Жезлы',
      mods: ['+3 к уровню всех камней умений физических чар'],
    };
    expect(matchesItem(regex, wandItem)).toBe(true);
  });

  it('combined AND search: minion levels + physical spell levels (both chips)', () => {
    const regex = compileSelection(['mod-skill-minion', 'mod-skill-physical'], 'and');
    const both: GameItemText = {
      type: 'Скипетры',
      mods: [
        '+1 к уровню всех камней умений приспешников',
        '+2 к уровню всех камней умений физических чар',
      ],
    };
    expect(matchesItem(regex, both)).toBe(true);
    const onlyMinion: GameItemText = {
      type: 'Скипетры',
      mods: ['+1 к уровню всех камней умений приспешников'],
    };
    expect(matchesItem(regex, onlyMinion)).toBe(false);
  });
});

describe('iter 185: no dead patterns remain (every chip matches something real)', () => {
  // The core regression guard: every non-numeric chip's regex must match at
  // least one REAL game string from the corpus. A chip matching nothing is
  // a dead button in the UI — the exact bug class the user reported.
  const REAL_STRINGS: string[] = [
    ...Object.values(SKILL_LEVEL_MODS),
    ...Object.values(NON_LEVEL_MODS),
    'Качество: +20%',
    'Гнёзда: R R R',
    'Скорость атаки: 1.60',
    'Скорость сотворения чар: 1.20',
    '30% повышение скорости передвижения',
    '25% повышение скорости передвижения',
    '20% повышение скорости передвижения',
    '15% повышение скорости передвижения',
    '10% повышение скорости передвижения',
    '+25 к сопротивлению огню',
    '+25 к сопротивлению холоду',
    '+25 к сопротивлению молниям',
    '+25 к сопротивлению хаосу',
    'Физический урон: 3-28',
    'Стихийный урон: 10-20',
    'Урон от холода: 5-9',
    'Урон от огня: 5.5-9',
    'Урон от молнии: 1-45',
    '15% увеличение урона хаосом',
    '+(30—33) к духу',
    'Редкость найденных предметов: +18%',
    '+(100—119) к максимуму здоровья',
    '+(60—80) к максимуму маны',
    '+(10—15) к силе',
    '+(10—15) к интеллекту',
    '+(10—15) к ловкости',
    '+(17—20) к силе, ловкости или интеллекту',
    'Редкость: Редкий',
    'Редкость: Волшебный',
    'Редкость: Обычный',
    // Base item names (poe2db, 2026-12-05) — the game indexes the BASE NAME
    // block, not the class line (iter 186 in-game finding).
    'Лазурный амулет', 'Цепочка истины',                       // Амулеты
    'Кольцо с рубином', 'Печатка Бездны', 'Золотой обруч',     // Кольца
    'Широкий ремень', 'Матерчатый пояс',                        // Пояса
    'Хладный жезл', 'Руническая вилка',                         // Жезлы
    'Простой кинжал', 'Старый нож', 'Колдовской кортик',        // Кинжалы
    'Короткий меч', 'Скимитар', 'Тёмный клинок',                // 1H Мечи
    'Ржавый длинный меч', 'Освящённый клеймор', 'Эспадон',      // 2H Мечи
    'Тупой топорик', 'Секач', 'Древотёс',                       // 1H Топоры
    'Большой топор палача', 'Лёгкая алебарда', 'Разбойничий бердыш', // 2H Топоры
    'Кованая булава', 'Деревянная дубинка', 'Моргенштерн',      // 1H Булавы
    'Дубовая кувалда', 'Шипастая палица', 'Тяжёлый чекан',      // 2H Булавы
    'Гремящий скипетр',                                         // Скипетры
    'Железный кистень', 'Цепное гасило',                        // Кистени
    'Грубый лук',                                               // Луки
    'Студёный посох', 'Посох вечной мерзлоты',                  // Посохи
    'Готический боевой посох',                                  // Боевые посохи
    'Охотничье копьё',                                          // Копья
    'Тугой самострел', 'Тератновская пушка',                    // Самострелы
    'Буйный талисман',                                          // Талисманы
    'Ржавый большой шлем', 'Тиара волшебника', 'Золотой венок', // Шлемы
    'Толстые рукавицы', 'Замшевые наручи', 'Рваные перчатки',   // Перчатки
    'Грубые поножи', 'Соломенные сандалии', 'Кольчужные сабатоны', // Сапоги
    'Ведьмино облачение', 'Наряд мистика', 'Ржавая кираса', 'Полные латы', // Нательные доспехи
    'Колчан охотничьих стрел',                                  // Колчаны
    'Плетёный фокус', 'Ядро душ отступления Атмохвы',           // Фокусы
    'Гербовый щит', 'Тарджет с заклёпками', 'Ростовой щит предков', // Щиты
    'Кожаный баклер',                                           // Баклеры
  ];

  it.each(
    VENDOR_PROPERTIES
      .filter(p => !p.hasNumericInput)
      .map(p => [p.id, p.label, p.regex] as const)
  )('%s (%s) — regex matches at least one real string', (_id, label, regex) => {
    expect(regex.length, `chip «${label}» has empty regex`).toBeGreaterThan(0);
    const hit = REAL_STRINGS.some(s => matchesMod(`"${regex}"`, s));
    expect(hit, `chip «${label}» regex «${regex}» matches NOTHING in the real-string corpus`).toBe(true);
  });

  it('iter 189: numeric level chips are GONE — replaced by the shared «Предмет» block', () => {
    // The two numeric chips were removed in iter 189 (replaced by
    // ItemParamsControl + item-level-conditions.ts). Guard against an
    // accidental reintroduction: the panel block owns this functionality now.
    expect(VENDOR_PROPERTIES.find(p => p.id === 'atr-itemlevel')).toBeUndefined();
    expect(VENDOR_PROPERTIES.find(p => p.id === 'atr-charlevel')).toBeUndefined();
    // The shared builders carry the correct suffixes (the old «Треб. уровень»
    // chip matched «требуемый уровень» — a phrase the RU client never shows).
    const ilvlNode = buildItemLevelNode(50);
    expect(ilvlNode).toBeDefined();
    expect(compile(optimize(ilvlNode!), { round10: true })).toContain('уровень предмета.*[5-9][0-9]');
    const reqNode = buildCharLevelNode(30);
    expect(reqNode).toBeDefined();
    expect(compile(optimize(reqNode!), { round10: true })).toContain('требуется: уровень.*[3-9][0-9]');
  });
});
