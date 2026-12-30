import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildAstFromSelections } from '@ui/hooks/category-ast-utils';
import { compile } from '@core/compiler';
import { matchPoE2RegexItem } from '@core/poe2-regex-matcher';
import type { GameToken } from '@shared/types';

/**
 * iter 200 — data-driven numeric-filter sweep across every generated category.
 *
 * For every integral non-implicit ranged token in all 11 generated files the
 * test compiles the four numeric filter shapes (no-filter / min-only at the
 * affix's own minimum / max-only at its maximum / min–max over the family
 * range) and matches each against a synthetic in-game rendering of the token's
 * own line, built the way the RU client renders a rolled mod (user-verified
 * 2026-12-30, Ctrl+C): «value(min-max)» with a plain hyphen, e.g.
 * «39(30-40)% увеличение количества … путевых камней».
 *
 * Invariants:
 *  - no-filter matches its own rendering (the literal regex is roll-safe);
 *  - min@lo matches — min-only must not require the phrase twice (F-12) or
 *    drop the colon of a «…дают: ##%» prefix (iter 200 colon FN);
 *  - max@hi matches;
 *  - max@hi does NOT match a hi+1 roll — the max-only enumeration must not
 *    contain a bare single-digit alternative that matches the roll's leading
 *    digit (in-game verified FP, tests №10/№11 2026-12-30), nor match the
 *    range digits «(min-max)»;
 *  - minmax@hi matches.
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

/** Replace the token's poe2db range span with the in-game rolled rendering. */
function renderInGame(token: GameToken, roll: number, lo: number, hi: number): string {
  return token.rawText.ru.replace(
    /\(?[+-]?\d+(?:\.\d+)?[—–-][+-]?\d+(?:\.\d+)?\)?/,
    `${roll}(${lo}-${hi})`
  );
}

function compileSelection(token: GameToken, min: number | null, max: number | null): string {
  const ast = buildAstFromSelections([token], new Set(), min, max, false, 'ru', {}, 'and');
  return ast ? compile(ast) : '';
}

describe('iter 200: numeric filters match the in-game «value(min-max)» rendering of every ranged token', () => {
  const failures: string[] = [];
  let checked = 0;

  for (const file of FILES) {
    for (const token of loadTokens(file)) {
      if (!token.ranges?.length) continue;
      if (token.affix === 'implicit') continue;
      const slot = token.ranges[0];
      if (slot.length !== 2) continue;
      const [lo, hi] = [Math.min(slot[0], slot[1]), Math.max(slot[0], slot[1])];
      if (!Number.isInteger(lo) || !Number.isInteger(hi)) continue; // fractional families
      if (hi <= 0) continue; // negative-only affixes: not numerically filterable by design

      const check = (kind: string, rx: string, roll: number, expected: boolean) => {
        const line = renderInGame(token, roll, lo, hi);
        const got = rx ? matchPoE2RegexItem(rx, { mods: [line] }) : false;
        if (!rx || got !== expected) {
          failures.push(`${kind} ${file}:${token.id} rx="${rx}" line="${line}"`);
        }
      };

      const noFilter = compileSelection(token, null, null);
      check('no-filter', noFilter, lo, true);

      const minOnly = compileSelection(token, lo, null);
      check('min@lo', minOnly, lo, true);

      const maxOnly = compileSelection(token, null, hi);
      check('max@hi', maxOnly, hi, true);
      if (hi < 99) check('maxFP@hi+1', maxOnly, hi + 1, false);

      const minMax = compileSelection(token, lo, hi);
      check('minmax@hi', minMax, hi, true);

      checked++;
    }
  }

  it('sweeps a substantial token set', () => {
    expect(checked).toBeGreaterThan(500);
  });

  it('every token passes every invariant', () => {
    if (failures.length > 0) {
      throw new Error(`numeric-filter sweep failures (${failures.length}):\n  ${failures.slice(0, 30).join('\n  ')}`);
    }
    expect(failures).toEqual([]);
  });
});
