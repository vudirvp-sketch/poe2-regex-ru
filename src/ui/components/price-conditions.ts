/**
 * Price-note conditions (iter 191) — «Цена» block for trade-tab searches.
 *
 * SOURCE (user-verified in-game, 2026-12-20 — docs/IN_GAME_TESTS.md §iter 191):
 * The RU client writes the player-set price note block in ENGLISH even in the
 * Russian locale (Ctrl+C capture, upload/«текста3 — копия.txt»):
 *
 *   «Примечание: ~b/o 111 exalted»   ← note type b/o, currency exalted
 *   «Примечание: ~b/o 5 chaos»       ← chaos
 *   «Примечание: ~b/o 20 divine»     ← divine
 *
 * FOUR shapes VERIFIED IN-GAME on the user's real trade pool (8 items):
 *   #1 `"плитка" "обычный" "b/o\s([0-9]|10)\b chaos"`            → @5c + @10c ✅
 *   #2 `"плитка" "обычный" "b/o\s([0-9]|10)\b (exalted|chaos|divine)"` → @5c + @10c ✅
 *   #3 `"плитка" "обычный" "b/o\s([1-9][0-9]?|100)\b exalted"`   → @88e ✅
 *   #4 `"b/o\s([1-9][0-9]?|1[0-9][0-9])\b exalted"`              → @88e + @111e ✅
 *
 * ─── REGEX SHAPE (why LITERAL, not RANGE) ──────────────────────────────────
 * The price line is «text BEFORE number», so the first instinct — a REVERSED
 * RANGE node (suffix + `.*` bridge + number pattern) — is WRONG here:
 *
 *   `"b/o\s.*[0-9]\b"` on «~b/o 88 exalted» — the greedy `.*` backtracks,
 *   `[0-9]` eats the SECOND "8" and `\b` passes → false positive on 88!
 *   (Regression-proven in tests: the distributed-alternative form of a
 *   reversed RANGE FP's on every price whose LAST digit is 0–9 — i.e. all.)
 *
 * The VERIFIED in-game shapes have NO bridge: the number group sits DIRECTLY
 * after `b/o\s`. Therefore the numeric condition is built as a single
 * LITERAL whose value is the exact verified pattern:
 *
 *   `b/o\s` + generateMaxNumberRegex(max) + `\b`
 *   → `b/o\s([0-9]|10)\b`            (max=10)
 *   → `b/o\s([0-9]|[1-9][0-9]|100)\b` (max=100 — shape #3 modulo the
 *      `[1-9][0-9]?`↔`[1-9][0-9]`+`[0-9]` spelling, same match set)
 *
 * - `b/o\s` eats «~b/o » (`~` and the space stay before the group — the
 *   group anchors to the digits right after the whitespace).
 * - `\b` after the group is CRITICAL (user-verified): without it `b/o\s10`
 *   also matches `b/o\s100` / `b/o\s1000` (substring).
 * - The currency word is a separate AND-ed LITERAL (`"chaos"`): the note
 *   line contains BOTH the number and the currency in the SAME line, so
 *   AND-composition matches the same block (the universal engine shape).
 *
 * ─── WHY MIN (≥) IS NOT OFFERED ────────────────────────────────────────────
 * «Price ≥ N» is useless as a trade filter (nobody hunts EXPENSIVE items);
 * a max-only input keeps the UI to one field, mirroring generateMaxNumberRegex.
 *
 * ─── FP ANALYSIS (corpus public/generated/*.json, 2026-12-20) ───────────────
 * `b/o` / `exalted` / `divine` / `chaos` do not occur in any GAME TEXT field
 * (rawText / rawTextTemplate / regex) of any category corpus. The English
 * word "chaos" appears only in the machine `tags[]` array (damage-classifier
 * metadata, e.g. `['damage','chaos']`) — tags never reach the compiled regex,
 * so no false positives from real mods (swept by tests/core/price-conditions.test.ts).
 *
 * ─── VALUE CAP ──────────────────────────────────────────────────────────────
 * No cap: trade prices legitimately run 100–999+ (the user's own pool has
 * `~b/o 555 chaos`). generateMaxNumberRegex handles 3+ digits natively
 * (threeDigitMax).
 */
import { and, or, literal } from '@core/ast';
import { generateMaxNumberRegex } from '@core/number-regex';
import type { ASTNode } from '@shared/types';

/** Trade-note currencies the RU client can write (verified set). */
export const PRICE_CURRENCIES = ['exalted', 'chaos', 'divine'] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

/** Upper bound for the max-price input (3 digits — matches threeDigitMax). */
export const PRICE_MAX_INPUT = 999;

/** Clamp a raw price input to [1, PRICE_MAX_INPUT]; empty/NaN → null. */
export function parsePriceMaxInput(raw: string): number | null {
  if (raw === '') return null;
  const v = parseInt(raw, 10);
  if (isNaN(v)) return null;
  return Math.max(1, Math.min(PRICE_MAX_INPUT, v));
}

/**
 * The numeric price condition as a single LITERAL value:
 * `b/o\s` + generateMaxNumberRegex(max) + `\b` — the EXACT user-verified
 * in-game shape family (see file header, shapes #1–#4).
 *
 * Exported for tests: the literal value must stay byte-identical to the
 * verified forms or the in-game guarantee is off.
 */
export function buildPriceNumLiteralValue(maxPrice: number): string {
  const numRegex = generateMaxNumberRegex(String(maxPrice), false);
  return `b/o\\s${numRegex}\\b`;
}

/**
 * Build the price condition: «Примечание: ~b/o N <currency(s)» with N ≤ max.
 *
 * State → AST:
 * - currencies = []     → no condition (undefined)
 * - maxPrice = null     → undefined («only priced items» would be a bare
 *   `"b/o"` matching every priced item — pointless noise; requiring
 *   maxPrice ≥ 1 keeps the filter meaningful).
 * - currencies = [c]    → AND(LITERAL(`b/o\s(num)\b`), LITERAL(c))
 * - currencies = 2–3    → AND(LITERAL(...), OR(LITERAL(c1), c2, c3)) —
 *   the OR compiles to `"exalted|chaos|divine"` (single words, verified
 *   currency group from shape #2).
 */
export function buildPriceNode(
  currencies: readonly PriceCurrency[],
  maxPrice: number | null,
): ASTNode | undefined {
  if (currencies.length === 0 || maxPrice === null || maxPrice < 1) return undefined;
  const numCondition = literal(buildPriceNumLiteralValue(maxPrice));
  if (currencies.length === 1) {
    return and(numCondition, literal(currencies[0]));
  }
  return and(numCondition, or(...currencies.map(c => literal(c))));
}
