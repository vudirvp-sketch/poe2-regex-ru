/**
 * iter 193 (1.0 «Conquerors of Wraeclast») — new poe2db mod categories
 * and the group-dedup origin fix.
 *
 * Context: poe2db.tw introduced new ModsView categories on jewellery and
 * jewel ModCalc pages:
 *   - bloodmark          («Кровавые метки»)
 *   - breach_otherworldly (reworked breach pool — Amulets lost breach_tree)
 *   - corruption_upgrade («Сфера жертвоприношения Камасы» / Orb of Sacrifice,
 *                         ModGenerationTypeID "3")
 *   - liquid             («Жидкие эмоции», jewel crafting)
 * The parser must map them to the extended ModOrigin union, and the group
 * dedup must keep same-family groups from DIFFERENT origins apart.
 */
import { describe, it, expect } from 'vitest';
import { parseTypeBPage, deduplicateGroups } from '@etl/parse-modifiers-calc';

function buildModsViewHtml(data: Record<string, unknown>): string {
  return `<html><body><script>new ModsView(${JSON.stringify(data)});</script></body></html>`;
}

const baseMod = {
  Name: 'Тест',
  Level: '1',
  ModGenerationTypeID: '2',
  ModFamilyList: ['TestFamily'],
  DropChance: 100,
  str: '<span class="mod-value">(10—20)</span>% тестовый мод',
  fossil_no: [],
  adds_no: [],
  spawn_no: [],
  mod_no: [],
  mod_fossil_item: [],
  hover: '',
};

const essenceMod = {
  ...baseMod,
  Name: 'Сущность изобилия',
  ModFamilyList: ['ItemFoundRarityIncrease'],
  str: '<span class="mod-value">(6—10)</span>% повышение редкости найденных предметов',
};

describe('parseTypeBPage — iter 193 new categories', () => {
  it('bloodmark mods map to origin "bloodmark"', () => {
    const html = buildModsViewHtml({
      bloodmark: [{ ...baseMod, str: 'Боевые кличи накладывают ослепление' }],
    });
    const groups = parseTypeBPage(html);
    expect(groups.some(g => g.origin === 'bloodmark')).toBe(true);
  });

  it('breach_otherworldly mods map to origin "breachborn"', () => {
    const html = buildModsViewHtml({
      breach_otherworldly: [{ ...baseMod, str: 'Дарует (10—20)% от физического урона в виде холода' }],
    });
    const groups = parseTypeBPage(html);
    expect(groups.some(g => g.origin === 'breachborn')).toBe(true);
  });

  it('corruption_upgrade mods map to origin "corruption_upgrade" (gen id 3 → suffix)', () => {
    const html = buildModsViewHtml({
      corruption_upgrade: [{ ...baseMod, ModGenerationTypeID: '3', str: '+(15—35)% к сопротивлению всем стихиям' }],
    });
    const groups = parseTypeBPage(html);
    const cu = groups.find(g => g.origin === 'corruption_upgrade');
    expect(cu).toBeDefined();
    expect(cu!.tiers[0].affix).toBe('suffix');
  });

  it('liquid mods map to origin "liquid" (jewel ModCalc pages)', () => {
    const html = buildModsViewHtml({
      liquid: [{ ...baseMod, str: '(40—60)% усиление эффекта свойств-суффиксов' }],
    });
    const groups = parseTypeBPage(html);
    expect(groups.some(g => g.origin === 'liquid')).toBe(true);
  });

  it('empty unknown categories (rotmother) are ignored without error', () => {
    const html = buildModsViewHtml({
      normal: [baseMod],
      rotmother: [],
    });
    const groups = parseTypeBPage(html);
    expect(groups.every(g => g.origin !== 'rotmother')).toBe(true);
  });
});

describe('deduplicateGroups — iter 193 origin-key fix', () => {
  const group = (origin: string, family: string, descHtml: string) => ({
    genGroup: family,
    origin: origin as never,
    tags: [],
    maxLevel: 1,
    tiers: [{
      tier: 'T1', nameHtml: '', level: 1, descriptionHtml: descHtml,
      weight: '100', modCode: 'x', affix: 'suffix' as const, tags: [], modFamily: [family],
    }],
  });

  it('keeps same-family groups from different origins (essence vs normal)', () => {
    // iter 193 regression: «Сущность изобилия» (essence) vs the normal
    // item-rarity family — identical family + tier texts, different origin.
    // The pre-193 key (genGroup:tierHtml) dropped the essence copy.
    const desc = '<span class="mod-value">(6—10)</span>% повышение редкости найденных предметов';
    const groups = [
      group('normal', 'ItemFoundRarityIncrease', desc),
      group('essence', 'ItemFoundRarityIncrease', desc),
    ];
    const deduped = deduplicateGroups(groups);
    expect(deduped).toHaveLength(2);
    expect(deduped.map(g => g.origin).sort()).toEqual(['essence', 'normal']);
  });

  it('keeps desecrated vs corrupted groups with identical family+text', () => {
    const desc = '<span class="mod-value">+1</span> к уровню всех камней умений';
    const groups = [
      group('corrupted', 'IncreaseSocketedGemLevel', desc),
      group('desecrated', 'IncreaseSocketedGemLevel', desc),
    ];
    expect(deduplicateGroups(groups)).toHaveLength(2);
  });

  it('keeps breach_caster vs normal groups with identical family+text', () => {
    const desc = '<span class="mod-value">(10—19)</span>% повышение скорости регенерации маны';
    const groups = [
      group('normal', 'ManaRegeneration', desc),
      group('breachborn', 'ManaRegeneration', desc),
    ];
    expect(deduplicateGroups(groups)).toHaveLength(2);
  });

  it('still collapses true duplicates (same origin, same family, same tiers)', () => {
    const desc = '<span class="mod-value">(10—20)</span>% тестовый мод';
    const groups = [
      group('normal', 'TestFamily', desc),
      group('normal', 'TestFamily', desc),
    ];
    expect(deduplicateGroups(groups)).toHaveLength(1);
  });
});
