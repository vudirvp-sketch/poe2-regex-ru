/**
 * Shared item-level conditions (iter 189).
 *
 * Two REUSABLE item-level (non-affix) conditions for jewellery/vendor category
 * pages — the same mechanism as `waystone-item-conditions.ts` (iter 184), but
 * for the two property lines EVERY gear item has (source: the user's in-game
 * Ctrl+C capture, upload/«Класс предмета Пояса.txt»):
 *
 *   «Требуется: Уровень 56»   ← required CHARACTER level block
 *   «Уровень предмета: 77»    ← item level block
 *
 * ─── REGEX SHAPES ──────────────────────────────────────────────────────────
 * Both lines are "text BEFORE number", so the conditions compile as REVERSED
 * RANGE nodes (suffix + `.*` + number pattern) — the exact shape family the
 * existing vendor chips («Ур. предмета ≥N», tests/core/vendor-patterns.test.ts)
 * and the in-game-verified Path D alternatives use:
 *
 *   `"уровень предмета.*7[5-9]|уровень предмета.*[8-9][0-9]"`
 *
 * - `.*` eats the ": " delimiter (reversed ranges never use a literal space
 *   before the number inside an alternative — the `.*` bridge does it).
 * - Top-level `|` inside ONE quoted group with multi-word literal prefixes is
 *   a PRODUCTION-VERIFIED shape (327 Path D opt-table entries, e.g.
 *   «силе и.*интеллекту|…» — see docs/ETL_GUIDE.md §12).
 *
 * ─── IN-GAME VERIFICATION (KI#189-1 — RESOLVED 2026-12-15) ──────────────
 * User-verified in-game (docs/IN_GAME_TESTS.md §iter 189, T-IL1..T-IL4):
 *   - `"уровень предмета.*[7-9][0-9]"` → works (block IS indexed);
 *   - `"требуется: уровень.*[6-9][0-9]"` → works (block IS indexed);
 *   - `"уровень предмета.*[7-9][0-9]" "сопротивлени"` → works (AND composition);
 *   - no item with level ≥100 exists in the game → the `\d{3,}` (100+)
 *     alternative can never match. Both builders therefore pass
 *     GAME_LEVEL_CAP=99 (valueCap) so the compiler DROPS the dead
 *     `\d{3,}` alternative — identical in-game match set, up to ~26 chars
 *     shorter per condition.
 *
 * ─── WHY MIN-ONLY (≥), NO ≤ BOUND ──────────────────────────────────────────
 * A ≤max condition compiles to a single-digit alternative `.*[0-9]` (covers
 * 0–9), which matches EVERY item — «Уровень предмета: 77» contains a "7"
 * substring, so `уровень предмета.*[0-9]` is always true. There is no
 * end-of-block anchor in the PoE2 dialect (`$` is unreliable — docs/IN_GAME_TESTS),
 * so the trailing digits cannot be pinned. A ≤ filter on item level is
 * therefore not expressible — the UI intentionally exposes min-only fields
 * (same as the pre-iter-189 vendor chips).
 *
 * ─── FP ANALYSIS (корпус public/generated/*.json, 2026-12-15) ──────────────
 * - «уровень предмета» (any case form): 0 matches in ALL category corpora —
 *   the phrase exists only in the item-level property block, never in mod
 *   text (plural «предметов» never contains «предмета»).
 * - «требуется» (any form): 0 matches. The only «требуем*» hit is
 *   «дани, требуемой для откладывания наград» (tablet) — different word form,
 *   cannot collide with «требуется: уровень».
 *
 * ─── PENDING IN-GAME VERIFICATION (KI#189-1) ────────────────────────────────
 * Whether the game search engine indexes the «Требуется: Уровень N» and
 * «Уровень предмета: N» blocks is USER-PENDING — test plan T-IL1..T-IL3 in
 * docs/IN_GAME_TESTS.md §iter 189 (same status as the vendor chips since
 * iter 185). If a block turns out to be non-indexed, the corresponding
 * builder returns [] and only the UI tooltip needs a wording update.
 */
import { range } from '@core/ast';
import type { ASTNode } from '@shared/types';

/**
 * Upper bound for the item level input. The current game cap is ~86–90
 * depending on patch; 100 keeps the input future-proof and matches the
 * character-level cap.
 */
export const ITEM_LEVEL_MAX = 100;

/** Upper bound for the required character level input (game cap: 100). */
export const CHAR_LEVEL_MAX = 100;

/**
 * Domain cap for BOTH level conditions (iter 190). User-verified in-game
 * (2026-12-15): no item with level ≥100 exists, so the `\d{3,}` alternative
 * is dead weight — valueCap tells generateNumberRegex to drop it. If a future
 * patch raises level caps above 99, raise this constant (or remove it) and the
 * `\d{3,}` alternative returns.
 */
const GAME_LEVEL_CAP = 99;

/**
 * Suffix for the item-level condition. Matches the property line
 * «Уровень предмета: 77» — the `.*` bridge eats ": ".
 */
const ITEM_LEVEL_SUFFIX = 'уровень предмета';

/**
 * Suffix for the required-character-level condition. Matches
 * «Требуется: Уровень 56» — the colon lives INSIDE the suffix, the `.*`
 * bridge eats the space before the number.
 */
const CHAR_LEVEL_SUFFIX = 'требуется: уровень';

/** Clamp a raw input value to [1, ITEM_LEVEL_MAX]; empty/NaN → null. */
export function parseItemLevelInput(raw: string): number | null {
  if (raw === '') return null;
  const v = parseInt(raw, 10);
  if (isNaN(v)) return null;
  return Math.max(1, Math.min(ITEM_LEVEL_MAX, v));
}

/** Clamp a raw input value to [1, CHAR_LEVEL_MAX]; empty/NaN → null. */
export function parseCharLevelInput(raw: string): number | null {
  if (raw === '') return null;
  const v = parseInt(raw, 10);
  if (isNaN(v)) return null;
  return Math.max(1, Math.min(CHAR_LEVEL_MAX, v));
}

/**
 * Build the item-level condition node: «Уровень предмета: N» ≥ min.
 *
 * null or ≤ 1 → undefined (no restriction — every item qualifies, no regex
 * noise).
 */
export function buildItemLevelNode(min: number | null): ASTNode | undefined {
  if (min === null || min <= 1) return undefined;
  // Reversed RANGE: suffix .* numberPattern (see file header for the shape).
  // valueCap=99 drops the dead \d{3,} alternative (no item level ≥100).
  return range(min, undefined, ITEM_LEVEL_SUFFIX, undefined, undefined, false, undefined, true, undefined, undefined, undefined, GAME_LEVEL_CAP);
}

/**
 * Build the required-character-level condition node:
 * «Требуется: Уровень N» ≥ min.
 *
 * null or ≤ 1 → undefined (no restriction).
 */
export function buildCharLevelNode(min: number | null): ASTNode | undefined {
  if (min === null || min <= 1) return undefined;
  return range(min, undefined, CHAR_LEVEL_SUFFIX, undefined, undefined, false, undefined, true, undefined, undefined, undefined, GAME_LEVEL_CAP);
}
