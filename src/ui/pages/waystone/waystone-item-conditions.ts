/**
 * Waystone item-level conditions (iter 184 — Issues B+C of the agent brief).
 *
 * Two item-level (non-affix) conditions for the Waystone category, built on
 * shapes that are VERIFIED IN-GAME (docs/IN_GAME_TESTS.md):
 *
 * ─── TIER (Issue B) ─────────────────────────────────────────────────────────
 * The waystone tier is encoded in the item TYPE block, NOT in a modifier:
 *   «Путевой камень (Ур. 15)»
 * Sources: poe2db.tw/ru/Waystones base items (T1–T16, checked 2026-12-03) and
 * the user's in-game captured text (регис/предметы для теста…md — «Путевой
 * камень (Ур. 15)»). `GameToken.level` / affix `sortMode` are NOT used.
 *
 * Pattern shapes used (all in-game verified):
 *  - `Ур\. N[..-..]`     — literal prefix + char class, single quoted group
 *                          (char classes after literal prefix: verified everywhere).
 *  - `Ур\..*[a-b]|Ур\..*1[c-d]` — Path D: top-level `|`, each alternative has
 *                          NO literal space (the `.*` eats it). Verified up to
 *                          9 alternatives (iter 125).
 *  - `"!Ур\..*1[x-y]"`   — item-wide EXCLUDE (`!` inside its own quoted group,
 *                          verified iter 157 T7). Kills prefix-FP tiers.
 *
 * WHY the exclude is needed (FP analysis, tiers 1–16):
 *  - `Ур\. [1-4]` also prefix-matches T10–T14 (first digit after «Ур. »),
 *    so a single-digit range that INCLUDES 1 must exclude all 2-digit tiers.
 *  - `Ур\..*[5-9]` (cross-decade single-digit alternative) also matches the
 *    SECOND digit of T15/T16 (`.*` eats « 1»), so a bounded max must exclude
 *    tiers 1[(max%10)+1..9].
 * The escaped dot in `Ур\.` is what keeps these patterns specific: «Уровень
 * предмета: 81» / «Урон монстров…» do NOT match `Ур\.` (verified in tests).
 *
 * ─── RARITY (Issue C) ──────────────────────────────────────────────────────
 * User-supplied fragments (Discord report, PoE1-proven, PoE2 pending in-game
 * verification — see docs/IN_GAME_TESTS.md rule 7: the rarity label IS indexed):
 *   normal → «ть: о»  (Редкость: Обычный)
 *   magic  → «ть: в»  (Редкость: Волшебный)
 *   rare   → «ть: р»  (Редкость: Редкий)
 * These deliberately match ONLY the «Редкость: X» line — waystone mods like
 * «Дополнительных свойств у редких монстров: 1» must NOT trigger an item-grade
 * filter (a plain «редк» stem would FP on them — that is why the tablet page
 * rarity filter is not reused here).
 *
 * Combined grades (e.g. Magic OR Rare) use a CYRILLIC char class «ть: [вр]» —
 * same in-game-verified shape as the project's yofication `[её]`. The user's
 * parenthesised candidate `ть: (в|р)` is NOT used: `prefix (A|B)` is a verified
 * BROKEN shape in PoE2 (matches the prefix broadly → every rarity).
 */
import { literal, exclude } from '@core/ast';
import type { ASTNode } from '@shared/types';

/**
 * Maximum waystone tier in the current game build.
 * Verified against poe2db.tw/ru/Waystones base items (2026-12-03, T1–T16).
 * Update this constant when a patch raises the cap — the tier builder's
 * pattern shapes cover tiers up to 19.
 */
export const WAYSTONE_MAX_TIER = 16;

/** In-game item TYPE block text prefix carrying the tier. */
const TIER_PREFIX = 'Ур\\. ';

/** Item-grade ids accepted by buildWaystoneRarityNode. */
export type WaystoneRarityId = 'normal' | 'magic' | 'rare';

/**
 * Rarity search fragments — substrings of «Редкость: Обычный/Волшебный/Редкий».
 * If the target client uses a different localized label, change ONLY these
 * three strings (single place) and re-verify in-game.
 */
export const WAYSTONE_RARITY_FRAGMENTS: Record<WaystoneRarityId, string> = {
  normal: 'ть: о',
  magic: 'ть: в',
  rare: 'ть: р',
};

export const WAYSTONE_RARITY_IDS: readonly WaystoneRarityId[] = ['normal', 'magic', 'rare'];

/**
 * Build the tier condition AST nodes for [minTier, maxTier] (both inclusive,
 * null = unbounded on that side).
 *
 * Returns ASTNode[] (0–2 nodes) that MUST be AND-composed (useCategoryPage's
 * extraAstNodes does exactly that):
 *  - a positive LITERAL (always present when the range is restrictive)
 *  - an optional EXCLUDE node that removes prefix-FP tiers
 *
 * Pattern map (tiers 1–16):
 *   min=15,max=∅  → `"Ур\. 1[5-6]"`                        (T15+)
 *   min=10,max=16 → `"Ур\. 1[0-6]"`                        (T10+)
 *   min=max=15    → `"Ур\. 15"`                            (exact)
 *   min=5,max=9   → `"Ур\. [5-9]"`
 *   min=1,max=4   → `"Ур\. [1-4]" "!Ур\..*1[0-9]"`         (exclude T10–T16)
 *   min=8,max=12  → `"Ур\..*[8-9]|Ур\..*1[0-2]" "!Ур\..*1[3-9]"`
 */
export function buildWaystoneTierNodes(minTier: number | null, maxTier: number | null): ASTNode[] {
  const min = minTier ?? 1;
  const max = Math.min(maxTier ?? WAYSTONE_MAX_TIER, WAYSTONE_MAX_TIER);
  if (min < 1 || max < 1 || min > max) return [];

  // Full range → no restriction, no regex noise.
  if (min <= 1 && max >= WAYSTONE_MAX_TIER) return [];

  // Exact tier (single value, any digit count).
  if (min === max) {
    const nodes: ASTNode[] = [literal(`${TIER_PREFIX}${min}`)];
    // Prefix-FP guard: «Ур\. 1» prefix-matches T10–T16 (and «Ур\. 2» would
    // prefix-match T2x if a future patch adds them). Only the leading digit
    // that actually prefixes an existing 2-digit tier needs the exclude —
    // with tiers ≤ 16 that is digit 1.
    if (min <= Math.floor(WAYSTONE_MAX_TIER / 10)) {
      nodes.push(exclude(literal(`Ур\\..*${min}[0-9]`)));
    }
    return nodes;
  }

  // Single-digit range [min..max] (max ≤ 9).
  if (max <= 9) {
    const nodes: ASTNode[] = [literal(`${TIER_PREFIX}[${min}-${max}]`)];
    // `Ур\. [1-4]` prefix-matches T10–T14 → exclude ALL 2-digit tiers
    // (none of them is inside a ≤9 range). Only needed when the range
    // includes the leading digit of existing 2-digit tiers (digit 1).
    if (min <= Math.floor(WAYSTONE_MAX_TIER / 10)) {
      nodes.push(exclude(literal(`Ур\\..*1[0-9]`)));
    }
    return nodes;
  }

  // Two-digit range, same decade (10..16 → decade digit 1).
  if (min >= 10) {
    return [literal(`${TIER_PREFIX}1[${min % 10}-${max % 10}]`)];
  }

  // Cross-decade range: min ≤ 9 < max.
  // Path D (top-level `|`, `.*` instead of the literal space inside each
  // alternative — spaces in `|`-alternatives are a BROKEN shape in-game).
  const positive = `Ур\\..*[${min}-9]|Ур\\..*1[0-${max % 10}]`;
  // FP guard: the single-digit alternative `Ур\..*[min-9]` also matches the
  // second digit of 2-digit tiers — every tier above max must be excluded.
  return [literal(positive), exclude(literal(`Ур\\..*1[${(max % 10) + 1}-9]`))];
}

/**
 * Build the item-grade (rarity) condition for the selected grades.
 *
 * - 0 selected  → undefined (no condition)
 * - 1 selected  → LITERAL fragment (e.g. `"ть: в"`)
 * - 2–3 selected→ single LITERAL with a CYRILLIC char class of the grade
 *                 letters (e.g. `"ть: [вр]"` for Magic OR Rare) — one quoted
 *                 group, no `|`, no `()` — the safest verified shape.
 */
export function buildWaystoneRarityNode(selected: ReadonlySet<WaystoneRarityId>): ASTNode | undefined {
  const ids = WAYSTONE_RARITY_IDS.filter(id => selected.has(id));
  if (ids.length === 0) return undefined;
  if (ids.length === 1) {
    return literal(WAYSTONE_RARITY_FRAGMENTS[ids[0]]);
  }
  const letters = ids.map(id => WAYSTONE_RARITY_FRAGMENTS[id].slice(-1));
  return literal(`ть: [${letters.join('')}]`);
}
