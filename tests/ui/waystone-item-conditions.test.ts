/**
 * iter 184 (Issues B+C) — Waystone item-level tier & rarity conditions.
 *
 * Verifies buildWaystoneTierNodes / buildWaystoneRarityNode against the
 * in-game item model (src/core/poe2-regex-matcher.ts — block-based search
 * simulation, Phase 7-verified) using the user's captured waystone text
 * (регис/предметы для теста с аффиксами имплиситами_новый.md):
 *
 *   Призрачный камень            ← name (rare)
 *   Путевой камень (Ур. 15)      ← TYPE block — carries the tier
 *   Уровень предмета: 81         ← property (must NOT trigger tier regex)
 *   Редкость предметов: +18%     ← property (must NOT trigger rarity regex)
 *   Доступно возрождений: 0
 *   ...
 *
 * Acceptance criteria mapped from the agent brief §3/§4:
 * - T14 with min T15 → no match; T15 with min T15 → match;
 *   T16 with min T15 / max T16 → match.
 * - Exact tier interval matching.
 * - Tier composes with affix + corrupted + delirium (AND semantics).
 * - Rarity: Normal/Magic/Rare exact; Magic OR Rare combined; Normal NOT
 *   matched by the combined Magic OR Rare condition.
 * - Monster-rarity mod («…у редких монстров…») must NOT trigger the
 *   item-grade filter.
 */
import { describe, it, expect } from 'vitest';
import { compile } from '@core/compiler';
import { and, literal, exclude } from '@core/ast';
import { matchPoE2RegexItem, matchPoE2Regex } from '@core/poe2-regex-matcher';
import type { GameItemText } from '@core/poe2-regex-matcher';
import {
  buildWaystoneTierNodes,
  buildWaystoneRarityNode,
  WAYSTONE_MAX_TIER,
  WAYSTONE_RARITY_IDS,
} from '@ui/pages/waystone/waystone-item-conditions';

/** Compile tier/rarity nodes exactly the way WaystonePage's extraAstNodes do. */
function compileNodes(nodes: ReturnType<typeof buildWaystoneTierNodes>): string {
  if (nodes.length === 0) return '';
  const ast = nodes.length === 1 ? nodes[0] : and(...nodes);
  return compile(ast);
}

/** In-game waystone item (per the user's capture). */
function waystone(opts: {
  tier: number;
  rarity?: string;
  name?: string;
  mods?: string[];
}): GameItemText {
  return {
    name: opts.name ?? 'Призрачный камень',
    type: `Путевой камень (Ур. ${opts.tier})`,
    rarity: opts.rarity,
    properties: [
      `Уровень предмета: ${80 + (opts.tier % 3)}`,
      'Доступно возрождений: 0',
      'Редкость предметов: +18%',
      'Размер групп монстров: +30%',
      'Эффективность монстров: +57%',
      'Шанс выпадения путевого камня: +85%',
    ],
    mods: opts.mods ?? [
      'Монстры с 36% шансом могут наложить отравление при нанесении удара',
      'Монстры имеют 276% повышение шанса критического удара',
      '+28% к бонусу критического урона монстров',
    ],
  };
}

// ─── SECTION 1: builder pattern shapes ─────────────────────────────────────

describe('iter 184 — buildWaystoneTierNodes emitted patterns', () => {
  it('full range (null, null) → no nodes', () => {
    expect(buildWaystoneTierNodes(null, null)).toEqual([]);
  });

  it('min=1, max=16 (full explicit range) → no nodes', () => {
    expect(buildWaystoneTierNodes(1, 16)).toEqual([]);
  });

  it('T15+ (min=15, max=null) → "Ур\\. 1[5-6]"', () => {
    expect(compileNodes(buildWaystoneTierNodes(15, null))).toBe('"Ур\\. 1[5-6]"');
  });

  it('T10+ (min=10, max=null) → "Ур\\. 1[0-6]"', () => {
    expect(compileNodes(buildWaystoneTierNodes(10, null))).toBe('"Ур\\. 1[0-6]"');
  });

  it('exact T15 → "Ур\\. 15"', () => {
    expect(compileNodes(buildWaystoneTierNodes(15, 15))).toBe('"Ур\\. 15"');
  });

  it('single-digit range 5–9 → "Ур\\. [5-9]"', () => {
    expect(compileNodes(buildWaystoneTierNodes(5, 9))).toBe('"Ур\\. [5-9]"');
  });

  it('single-digit range containing 1 → positive + exclude T10–T16', () => {
    const nodes = buildWaystoneTierNodes(1, 4);
    expect(compileNodes(nodes)).toBe('"Ур\\. [1-4]" "!Ур\\..*1[0-9]"');
  });

  it('exact T1 → positive + exclude (prefix-FP on T10–T16)', () => {
    const nodes = buildWaystoneTierNodes(1, 1);
    expect(compileNodes(nodes)).toBe('"Ур\\. 1" "!Ур\\..*1[0-9]"');
  });

  it('cross-decade 8–12 → Path D alternatives + FP exclude', () => {
    const nodes = buildWaystoneTierNodes(8, 12);
    expect(compileNodes(nodes)).toBe('"Ур\\..*[8-9]|Ур\\..*1[0-2]" "!Ур\\..*1[3-9]"');
  });

  it('cross-decade 2–16 (bounded max) → exclude tiers above max', () => {
    const nodes = buildWaystoneTierNodes(2, 16);
    expect(compileNodes(nodes)).toBe('"Ур\\..*[2-9]|Ур\\..*1[0-6]" "!Ур\\..*1[7-9]"');
  });

  it('invalid interval (min > max) → no nodes', () => {
    expect(buildWaystoneTierNodes(12, 8)).toEqual([]);
  });

  it('max is clamped to WAYSTONE_MAX_TIER', () => {
    expect(WAYSTONE_MAX_TIER).toBe(16);
    // max=99 → clamped to 16 → same as (15, null)
    expect(compileNodes(buildWaystoneTierNodes(15, 99))).toBe('"Ур\\. 1[5-6]"');
  });
});

// ─── SECTION 2: tier matching (in-game block model) ────────────────────────

describe('iter 184 — tier condition matches items (block-based simulation)', () => {
  const t15plus = buildWaystoneTierNodes(15, null);

  it('T15 with min T15 → MATCH (acceptance criterion)', () => {
    expect(matchPoE2RegexItem(compileNodes(t15plus), waystone({ tier: 15 }))).toBe(true);
  });

  it('T16 with min T15 → MATCH', () => {
    expect(matchPoE2RegexItem(compileNodes(t15plus), waystone({ tier: 16 }))).toBe(true);
  });

  it('T14 with min T15 → NO match (acceptance criterion)', () => {
    expect(matchPoE2RegexItem(compileNodes(t15plus), waystone({ tier: 14 }))).toBe(false);
  });

  it('T9 with min T15 → NO match', () => {
    expect(matchPoE2RegexItem(compileNodes(t15plus), waystone({ tier: 9 }))).toBe(false);
  });

  it('T1 with min T15 → NO match', () => {
    expect(matchPoE2RegexItem(compileNodes(t15plus), waystone({ tier: 1 }))).toBe(false);
  });

  it('every tier 1..16 matches exactly its own exact-tier regex', () => {
    for (let tier = 1; tier <= 16; tier++) {
      const exact = buildWaystoneTierNodes(tier, tier);
      const regex = compileNodes(exact);
      // Correct tier matches…
      expect(matchPoE2RegexItem(regex, waystone({ tier }))).toBe(true);
      // …and no OTHER tier in 1..16 does.
      for (let other = 1; other <= 16; other++) {
        if (other === tier) continue;
        expect(matchPoE2RegexItem(regex, waystone({ tier: other }))).toBe(false);
      }
    }
  });

  it('every min..max interval 1..16 matches exactly that interval', () => {
    // Sampled intervals covering all four construction branches.
    const intervals: Array<[number, number | null]> = [
      [1, 4], [1, 9], [1, 1], [5, 9], [9, 9], [2, 2],
      [8, 12], [1, 12], [2, 16], [10, 16], [10, 10], [12, 14], [15, 16],
      [9, 10], [8, null], [3, null], [10, null], [16, null],
    ];
    for (const [min, max] of intervals) {
      const regex = compileNodes(buildWaystoneTierNodes(min, max));
      expect(regex.length).toBeGreaterThan(0);
      for (let tier = 1; tier <= 16; tier++) {
        const expected = tier >= min && tier <= (max ?? 16);
        expect(matchPoE2RegexItem(regex, waystone({ tier }))).toBe(expected);
      }
    }
  });

  it('tier regex does NOT fire on «Уровень предмета: 81» property line', () => {
    // The escaped dot in Ур\. is what keeps this specific (Ур + literal dot).
    const regex = compileNodes(buildWaystoneTierNodes(8, 12));
    expect(matchPoE2Regex(regex, 'Уровень предмета: 81')).toBe(false);
    expect(matchPoE2Regex(regex, 'Требуется: Уровень 60')).toBe(false);
    expect(matchPoE2Regex(regex, 'Монстры имеют 276% повышение шанса критического удара')).toBe(false);
  });
});

// ─── SECTION 3: rarity builder + matching ──────────────────────────────────

describe('iter 184 — buildWaystoneRarityNode emitted patterns', () => {
  it('empty selection → undefined', () => {
    expect(buildWaystoneRarityNode(new Set())).toBeUndefined();
  });

  it('single grade → literal fragment', () => {
    expect(compile(buildWaystoneRarityNode(new Set(['normal']))!)).toBe('"ть: о"');
    expect(compile(buildWaystoneRarityNode(new Set(['magic']))!)).toBe('"ть: в"');
    expect(compile(buildWaystoneRarityNode(new Set(['rare']))!)).toBe('"ть: р"');
  });

  it('Magic OR Rare → combined char class «ть: [вр]» (no |, no parens)', () => {
    expect(compile(buildWaystoneRarityNode(new Set(['magic', 'rare']))!)).toBe('"ть: [вр]"');
  });

  it('all three grades → «ть: [овр]»', () => {
    expect(compile(buildWaystoneRarityNode(new Set(['normal', 'magic', 'rare']))!)).toBe('"ть: [овр]"');
  });

  it('the user-candidate paren form «ть: (в|р)» is NOT produced (broken shape in-game)', () => {
    const out = compile(buildWaystoneRarityNode(new Set(['magic', 'rare']))!);
    expect(out).not.toContain('(');
    expect(out).not.toContain('|');
  });
});

describe('iter 184 — rarity condition matches items (block-based simulation)', () => {
  const normal = compile(buildWaystoneRarityNode(new Set(['normal']))!);
  const magic = compile(buildWaystoneRarityNode(new Set(['magic']))!);
  const rare = compile(buildWaystoneRarityNode(new Set(['rare']))!);
  const magicOrRare = compile(buildWaystoneRarityNode(new Set(['magic', 'rare']))!);

  it('Normal filter matches «Редкость: Обычный» only', () => {
    expect(matchPoE2RegexItem(normal, waystone({ tier: 15, rarity: 'Редкость: Обычный' }))).toBe(true);
    expect(matchPoE2RegexItem(normal, waystone({ tier: 15, rarity: 'Редкость: Волшебный' }))).toBe(false);
    expect(matchPoE2RegexItem(normal, waystone({ tier: 15, rarity: 'Редкость: Редкий' }))).toBe(false);
  });

  it('Magic filter matches «Редкость: Волшебный» only', () => {
    expect(matchPoE2RegexItem(magic, waystone({ tier: 15, rarity: 'Редкость: Волшебный' }))).toBe(true);
    expect(matchPoE2RegexItem(magic, waystone({ tier: 15, rarity: 'Редкость: Обычный' }))).toBe(false);
    expect(matchPoE2RegexItem(magic, waystone({ tier: 15, rarity: 'Редкость: Редкий' }))).toBe(false);
  });

  it('Rare filter matches «Редкость: Редкий» only', () => {
    expect(matchPoE2RegexItem(rare, waystone({ tier: 15, rarity: 'Редкость: Редкий' }))).toBe(true);
    expect(matchPoE2RegexItem(rare, waystone({ tier: 15, rarity: 'Редкость: Волшебный' }))).toBe(false);
    expect(matchPoE2RegexItem(rare, waystone({ tier: 15, rarity: 'Редкость: Обычный' }))).toBe(false);
  });

  it('Magic OR Rare matches both grades but NOT Normal (acceptance criterion)', () => {
    expect(matchPoE2RegexItem(magicOrRare, waystone({ tier: 15, rarity: 'Редкость: Волшебный' }))).toBe(true);
    expect(matchPoE2RegexItem(magicOrRare, waystone({ tier: 15, rarity: 'Редкость: Редкий' }))).toBe(true);
    expect(matchPoE2RegexItem(magicOrRare, waystone({ tier: 15, rarity: 'Редкость: Обычный' }))).toBe(false);
  });

  it('case-insensitive: «редкость: редкий» matches the rare filter', () => {
    expect(matchPoE2RegexItem(rare, waystone({ tier: 15, rarity: 'редкость: редкий' }))).toBe(true);
  });

  it('monster-rarity mod («…у редких монстров…») does NOT trigger the item-grade filter', () => {
    const item = waystone({
      tier: 15,
      rarity: 'Редкость: Обычный',
      mods: ['Дополнительных свойств у редких монстров: 1'],
    });
    // An item that is NOT rare must stay unmatched even with a «редких» mod.
    expect(matchPoE2RegexItem(rare, item)).toBe(false);
    expect(matchPoE2RegexItem(magicOrRare, item)).toBe(false);
  });

  it('implicit «Редкость предметов: +18%» does NOT trigger the item-grade filter', () => {
    const item = waystone({ tier: 15, rarity: 'Редкость: Обычный' });
    // The property block contains «Редкость предметов: …» — fragments are
    // anchored to «ть: <letter>» which never matches this line.
    expect(matchPoE2RegexItem(rare, item)).toBe(false);
    expect(matchPoE2RegexItem(magic, item)).toBe(false);
  });
});

// ─── SECTION 4: composition (tier + rarity + affix + corrupted) ────────────

describe('iter 184 — conditions compose with affixes (AND semantics)', () => {
  it('tier + rarity + affix: all conditions must hold', () => {
    const nodes = [
      ...buildWaystoneTierNodes(15, null),
      buildWaystoneRarityNode(new Set(['rare']))!,
      literal('отравление'),
    ];
    const regex = compile(and(...nodes));

    // T15 rare waystone with the poison mod → match.
    expect(matchPoE2RegexItem(regex, waystone({
      tier: 15,
      rarity: 'Редкость: Редкий',
      mods: ['Монстры с 36% шансом могут наложить отравление при нанесении удара'],
    }))).toBe(true);

    // T14 (tier fails) → no match.
    expect(matchPoE2RegexItem(regex, waystone({
      tier: 14,
      rarity: 'Редкость: Редкий',
      mods: ['Монстры с 36% шансом могут наложить отравление при нанесении удара'],
    }))).toBe(false);

    // Wrong rarity → no match.
    expect(matchPoE2RegexItem(regex, waystone({
      tier: 15,
      rarity: 'Редкость: Волшебный',
      mods: ['Монстры с 36% шансом могут наложить отравление при нанесении удара'],
    }))).toBe(false);

    // Missing affix → no match.
    expect(matchPoE2RegexItem(regex, waystone({
      tier: 15,
      rarity: 'Редкость: Редкий',
      mods: ['Монстры имеют 276% повышение шанса критического удара'],
    }))).toBe(false);
  });

  it('tier + excluded affix: exclusion still applies', () => {
    const nodes = [
      ...buildWaystoneTierNodes(15, null),
      exclude(literal('отравление')),
    ];
    const regex = compile(and(...nodes));

    expect(matchPoE2RegexItem(regex, waystone({
      tier: 15,
      mods: ['Монстры имеют 276% повышение шанса критического удара'],
    }))).toBe(true);

    expect(matchPoE2RegexItem(regex, waystone({
      tier: 15,
      mods: ['Монстры с 36% шансом могут наложить отравление при нанесении удара'],
    }))).toBe(false);
  });

  it('tier + corrupted + delirium compose (existing item-level conditions)', () => {
    const nodes = [
      ...buildWaystoneTierNodes(15, 16),
      literal('оскверн'),
      literal('делир'),
    ];
    const regex = compile(and(...nodes));
    // (tier nodes were pushed first in this test's array — order in an AND
    // is semantically irrelevant, the compiler quotes children in order)
    expect(regex).toBe('"Ур\\. 1[5-6]" "оскверн" "делир"');

    const deliriousItem: GameItemText = {
      ...waystone({ tier: 15 }),
      additional: ['Осквернено', 'Делириум'],
    };
    expect(matchPoE2RegexItem(regex, deliriousItem)).toBe(true);

    const plainItem = waystone({ tier: 15 });
    expect(matchPoE2RegexItem(regex, plainItem)).toBe(false);
  });

  it('emitted regex stays far below the 250-char game limit', () => {
    const worst = compile(and(
      ...buildWaystoneTierNodes(1, 12),
      buildWaystoneRarityNode(new Set(['normal', 'magic', 'rare']))!,
      literal('отравление'),
    ));
    expect(worst.length).toBeLessThan(250);
  });
});

// ─── SECTION 5: public constants ───────────────────────────────────────────

describe('iter 184 — exported constants', () => {
  it('WAYSTONE_MAX_TIER = 16 (poe2db base items T1–T16, checked 2026-12-03)', () => {
    expect(WAYSTONE_MAX_TIER).toBe(16);
  });

  it('WAYSTONE_RARITY_IDS covers exactly normal/magic/rare', () => {
    expect([...WAYSTONE_RARITY_IDS].sort()).toEqual(['magic', 'normal', 'rare']);
  });
});
