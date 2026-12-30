import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildAstFromSelections, rangeSlotIndices } from '@ui/hooks/category-ast-utils';
import { compile } from '@core/compiler';
import { matchPoE2RegexItem } from '@core/poe2-regex-matcher';
import type { GameToken } from '@shared/types';

/**
 * iter 200 — data-driven numeric-filter sweep across every generated category.
 * iter 201 — extended to BOTH numeric-filter entry paths and to every SLOT:
 *
 * For every integral non-implicit ranged token in all 11 generated files the
 * test compiles the numeric filter shapes and matches each against a
 * synthetic in-game rendering of the token's own line, built the way the RU
 * client renders a rolled mod (user-verified 2026-12-30, Ctrl+C):
 * «value(min-max)» with a plain hyphen, e.g. «39(30-40)% увеличение
 * количества … путевых камней».
 *
 * Paths swept (iter 201):
 *  - GLOBAL min/max (CategoryControlPanel fields → filterSlotIndex 0);
 *  - CHIP min/max (FilterChip «1е/2е» inputs → per-token slotOverrides) —
 *    iter 201 regression net: the chip path sets exact=true and the iter
 *    199/200 max-clamp used to skip exact groups, so «до N» via a chip kept
 *    the bare-`[0-9]` FP (in-game confirmed 2026-12-30: «до 22» highlighted
 *    a 23 roll). The chip path must now compile byte-identically clamped.
 *
 * Slots swept (iter 201): slots are POSITION-based (see rangeSlotIndices in
 * category-ast-utils) — a mixed «от # до ##» token owns only slot 1 and is
 * swept there; dual-## tokens are swept in both slots.
 *
 * Invariants per (token, slot, path):
 *  - min@lo matches — min-only must not require the phrase twice (F-12) or
 *    drop the colon of a «…дают: ##%» prefix (iter 200 colon FN);
 *  - max@hi matches;
 *  - max@hi does NOT match a hi+1 roll — the max-only enumeration must not
 *    contain a bare single-digit alternative that matches the roll's leading
 *    digit (in-game verified FP, tests №10/№11 2026-12-30), nor match the
 *    range digits «(min-max)»;
 *  - minmax@hi matches (global path, slot 0).
 *
 * Excluded BY DESIGN (documented in docs/IN_GAME_TESTS.md §iter 200):
 *  - implicit tokens (own reversed single-value form);
 *  - fractional-range tokens (digit-prefix matching is inherently
 *    approximate — see F-03 flask-charge families);
 *  - negative-only affixes («(-4—-3)% максимум сопротивлений игроков») — the
 *    UI rejects negative numeric input and anyHasRange requires > 0, so
 *    numeric filtering is not offered for them.
 */
const generatedDir = join(__dirname, '..', '..', 'public', 'generated');
const FILES = [
  'waystone.json', 'waystone-desecrated.json', 'tablet.json', 'relic.json',
  'jewel.json', 'jewel-desecrated.json', 'jewel-corrupted.json', 'jewel-time-lost.json',
  'belt.json', 'ring.json', 'amulet.json',
];

const loadTokens = (file: string): GameToken[] =>
  JSON.parse(readFileSync(join(generatedDir, file), 'utf8')).tokens as GameToken[];

/** Replace the token's k-th poe2db range span with the in-game rolled rendering. */
function renderInGame(token: GameToken, roll: number, lo: number, hi: number, spanIndex = 0): string {
  let n = -1;
  return token.rawText.ru.replace(
    /\(?[+-]?\d+(?:\.\d+)?[—–-][+-]?\d+(?:\.\d+)?\)?/g,
    m => { n++; return n === spanIndex ? `${roll}(${lo}-${hi})` : m; }
  );
}

function compileGlobal(token: GameToken, min: number | null, max: number | null): string {
  const ast = buildAstFromSelections([token], new Set(), min, max, false, 'ru', {}, 'and');
  return ast ? compile(ast) : '';
}

/** iter 201: the FilterChip path — per-token slotOverrides on the token itself. */
function compileChip(token: GameToken, slotIndex: number, min: number | null, max: number | null): string {
  const slotOverrides: Record<number, { min?: number; max?: number }> = {};
  if (min !== null) slotOverrides[slotIndex] = { ...slotOverrides[slotIndex], min };
  if (max !== null) slotOverrides[slotIndex] = { ...slotOverrides[slotIndex], max };
  const ast = buildAstFromSelections(
    [token], new Set(), null, null, false, 'ru',
    { [token.id]: { slotOverrides } }, 'and'
  );
  return ast ? compile(ast) : '';
}

describe('iter 200/201: numeric filters match the in-game «value(min-max)» rendering of every ranged token (global + chip paths, every slot)', () => {
  const failures: string[] = [];
  let checked = 0;

  for (const file of FILES) {
    for (const token of loadTokens(file)) {
      if (!token.ranges?.length) continue;
      if (token.affix === 'implicit') continue;
      const slotPositions = rangeSlotIndices(token, 'ru');
      for (let k = 0; k < token.ranges.length; k++) {
        const slotIndex = slotPositions[k] ?? k;
        const raw = token.ranges[k];
        if (raw.length !== 2) continue;
        const [lo, hi] = [Math.min(raw[0], raw[1]), Math.max(raw[0], raw[1])];
        if (!Number.isInteger(lo) || !Number.isInteger(hi)) continue; // fractional families
        if (hi <= 0) continue; // negative-only affixes: not numerically filterable by design
        if (hi >= 99) continue; // clamp FP check needs a hi+1 roll inside 2 digits

        const check = (kind: string, rx: string, roll: number, expected: boolean) => {
          const line = renderInGame(token, roll, lo, hi, k);
          const got = rx ? matchPoE2RegexItem(rx, { mods: [line] }) : false;
          if (!rx || got !== expected) {
            failures.push(`${kind} ${file}:${token.id} slot${slotIndex} rx="${rx}" line="${line}"`);
          }
        };

        // Chip path (per-token slotOverrides) — every owned slot
        const chipMin = compileChip(token, slotIndex, lo, null);
        check('chip-min@lo', chipMin, lo, true);

        const chipMax = compileChip(token, slotIndex, null, hi);
        check('chip-max@hi', chipMax, hi, true);
        check('chip-maxFP@hi+1', chipMax, hi + 1, false);

        // Global path — slot 0 only (filterSlotIndex 0)
        if (slotIndex === 0) {
          const minOnly = compileGlobal(token, lo, null);
          check('min@lo', minOnly, lo, true);

          const maxOnly = compileGlobal(token, null, hi);
          check('max@hi', maxOnly, hi, true);
          check('maxFP@hi+1', maxOnly, hi + 1, false);

          const minMax = compileGlobal(token, lo, hi);
          check('minmax@hi', minMax, hi, true);
        }

        checked++;
      }
    }
  }

  it('sweeps a substantial token set', () => {
    expect(checked).toBeGreaterThan(500);
  });

  it('every token/slot/path passes every invariant', () => {
    if (failures.length > 0) {
      throw new Error(`numeric-filter sweep failures (${failures.length}):\n  ${failures.slice(0, 30).join('\n  ')}`);
    }
    expect(failures).toEqual([]);
  });
});
