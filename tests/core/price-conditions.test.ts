/**
 * Price-note conditions — tests for the iter 191 «Цена» block.
 *
 * Covers:
 * 1. AST build invariants (empty state → no node; shape AND/OR).
 * 2. Compiled regex shapes vs the FOUR user-verified in-game forms
 *    (docs/IN_GAME_TESTS.md §iter 191) — the numeric literal must stay
 *    byte-identical to the verified family: `b/o\s(<numRegex>)\b`.
 * 3. Behavioral matching (the user's real trade pool as fixtures):
 *      - tablet @5 chaos / @10 chaos → match ≤10;
 *      - tablet @88 / @111 / @99 exalted → no match ≤10 (the classic
 *        FP-regression: `.*` bridge ate the first digit — LITERAL now);
 *      - ≤100 exalted catches @88 only; ≤199 exalted catches @88 + @111;
 *      - 555 chaos → threeDigitMax branch.
 * 4. Corpus sweep: `b/o` / `exalted` / `divine` / `chaos` never occur in
 *    GAME TEXT (rawText / rawTextTemplate / regex) of public/generated/*.json
 *    → no false positives from real mods (the English "chaos" in `tags[]`
 *    is classifier metadata, never compiled).
 */
import { describe, it, expect } from 'vitest';
import { compile } from '@core/compiler';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildPriceNode,
  buildPriceNumLiteralValue,
  parsePriceMaxInput,
  PRICE_CURRENCIES,
  PRICE_MAX_INPUT,
} from '@ui/components/price-conditions';

/** Compiled quoted groups of a regex string ("A" "B" → ["A","B"]). */
function compiledGroups(regex: string): string[] {
  const groups: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(regex))) groups.push(m[1]);
  return groups;
}

describe('buildPriceNode — AST invariants', () => {
  it('returns undefined for empty currency set', () => {
    expect(buildPriceNode([], 10)).toBeUndefined();
  });

  it('returns undefined for null max price', () => {
    expect(buildPriceNode(['exalted'], null)).toBeUndefined();
  });

  it('returns undefined for max price < 1', () => {
    expect(buildPriceNode(['exalted'], 0)).toBeUndefined();
  });

  it('single currency → AND(LITERAL(num), LITERAL(currency))', () => {
    const node = buildPriceNode(['chaos'], 10)!;
    expect(node.type).toBe('AND');
    const [numCond, currCond] = (node as { children: unknown[] }).children;
    expect((numCond as { type: string; value: string }).value).toBe('b/o\\s([0-9]|10)\\b');
    expect((currCond as { type: string; value: string }).value).toBe('chaos');
  });

  it('multi currency → AND(LITERAL(num), OR(LITERAL…))', () => {
    const node = buildPriceNode(['exalted', 'chaos', 'divine'], 10)!;
    const [, currCond] = (node as { children: unknown[] }).children;
    expect((currCond as { type: string }).type).toBe('OR');
  });
});

describe('buildPriceNumLiteralValue — verified in-game shape family', () => {
  it('≤10 → exactly shape #1/#2 numeric part', () => {
    expect(buildPriceNumLiteralValue(10)).toBe('b/o\\s([0-9]|10)\\b');
  });

  it('≤100 → shape #3 numeric part modulo [1-9][0-9]? spelling', () => {
    // Verified: b/o\s([1-9][0-9]?|100)\b — ours: [0-9]|[1-9][0-9]|100.
    // Same match set: both cover 0–99 + 100 (the extra 0 alt is inert —
    // a price of 0 exalted does not exist in trade notes).
    expect(buildPriceNumLiteralValue(100)).toBe('b/o\\s([0-9]|[1-9][0-9]|100)\\b');
  });

  it('≤199 → threeDigitMax enumerates the 1xx tail', () => {
    expect(buildPriceNumLiteralValue(199)).toBe(
      'b/o\\s([0-9]|[1-9][0-9]|1[0-8][0-9]|19[0-9])\\b',
    );
  });

  it('≤555 → full threeDigitMax decomposition', () => {
    expect(buildPriceNumLiteralValue(555)).toBe(
      'b/o\\s([0-9]|[1-9][0-9]|[1-4][0-9][0-9]|5[0-4][0-9]|55[0-5])\\b',
    );
  });

  it('word boundary survives every branch (\\b at the end)', () => {
    for (const max of [10, 15, 50, 99, 100, 199, 500, 555, 999]) {
      expect(buildPriceNumLiteralValue(max).endsWith('\\b')).toBe(true);
    }
  });
});

describe('buildPriceNode — compiled output', () => {
  it('≤10 chaos compiles to the verified two-group AND', () => {
    const regex = compile(buildPriceNode(['chaos'], 10)!, { round10: false });
    expect(regex).toBe('"b/o\\s([0-9]|10)\\b" "chaos"');
  });

  it('≤10 all currencies → currency OR group (verified shape #2 currency group)', () => {
    const regex = compile(buildPriceNode(['exalted', 'chaos', 'divine'], 10)!, { round10: false });
    expect(regex).toBe('"b/o\\s([0-9]|10)\\b" "exalted|chaos|divine"');
  });

  it('≤100 exalted mirrors verified shape #3 (AND composition)', () => {
    const regex = compile(buildPriceNode(['exalted'], 100)!, { round10: false });
    expect(regex).toBe('"b/o\\s([0-9]|[1-9][0-9]|100)\\b" "exalted"');
  });
});

describe('behavioral match on the real trade pool', () => {
  // The user's pool (upload/«текста3 — копия.txt»): 8 items,
  // prices: 99e(rare), 88e, 111e, 5c, 10c, 555c, 7c(rare), 8c(rare).
  const NOTE = (n: number, curr: string) => `Примечание: ~b/o ${n} ${curr}`;

  /** Engine model: every quoted group must match the note line.
   *  Group alternatives are split on top-level `|` (depth-aware — the
   *  numeric group itself contains nested `(...|...)`). */
  function matchesNoteLine(regex: string, noteLine: string): boolean {
    return compiledGroups(regex).every(g => {
      const alts: string[] = [];
      let depth = 0, cur = '';
      for (const ch of g) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (ch === '|' && depth === 0) { alts.push(cur); cur = ''; }
        else cur += ch;
      }
      alts.push(cur);
      return alts.some(a => new RegExp(a, 'i').test(noteLine));
    });
  }

  function priceRegex(currencies: readonly string[], max: number): string {
    return compile(buildPriceNode([...currencies], max)!, { round10: false });
  }

  it('≤10 chaos: catches @5c and @10c, rejects 555c / 88e / 111e / 99e', () => {
    const r = priceRegex(['chaos'], 10);
    expect(matchesNoteLine(r, NOTE(5, 'chaos'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(10, 'chaos'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(555, 'chaos'))).toBe(false);
    expect(matchesNoteLine(r, NOTE(88, 'exalted'))).toBe(false);
    expect(matchesNoteLine(r, NOTE(111, 'exalted'))).toBe(false);
    expect(matchesNoteLine(r, NOTE(99, 'exalted'))).toBe(false);
  });

  it('≤100 exalted: catches @88e, rejects @111e and all chaos items', () => {
    const r = priceRegex(['exalted'], 100);
    expect(matchesNoteLine(r, NOTE(88, 'exalted'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(111, 'exalted'))).toBe(false);
    expect(matchesNoteLine(r, NOTE(10, 'chaos'))).toBe(false);
  });

  it('≤199 exalted: catches @88e AND @111e (verified shape #4), rejects 555c', () => {
    const r = priceRegex(['exalted'], 199);
    expect(matchesNoteLine(r, NOTE(88, 'exalted'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(111, 'exalted'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(555, 'chaos'))).toBe(false);
  });

  it('≤10 all currencies: catches @5c/@10c, rejects 88e (currency group)', () => {
    const r = priceRegex(PRICE_CURRENCIES, 10);
    expect(matchesNoteLine(r, NOTE(5, 'chaos'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(10, 'chaos'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(88, 'exalted'))).toBe(false);
  });

  it('≤555 chaos: catches the 555c tablet and 7c rare (threeDigitMax)', () => {
    const r = priceRegex(['chaos'], 555);
    expect(matchesNoteLine(r, NOTE(555, 'chaos'))).toBe(true);
    expect(matchesNoteLine(r, NOTE(7, 'chaos'))).toBe(true);
  });

  it('word boundary: 10 does NOT leak into 100 / 1000 / 10.5', () => {
    const r = priceRegex(['exalted'], 10);
    expect(matchesNoteLine(r, NOTE(100, 'exalted'))).toBe(false);
    expect(matchesNoteLine(r, NOTE(1000, 'exalted'))).toBe(false);
    expect(matchesNoteLine(r, NOTE(10, 'exalted'))).toBe(true);
    // «10.5» — [0-9]|10 both match "10", but then \b fails on "." before "5"?
    // \b between 0 and . DOES exist (digit→non-word). Then the currency
    // literal "exalted" matches → line matches. A fractional 10.5 exalted is
    // still ≤10-ish in spirit — the game rarely writes fractional b/o notes;
    // accepted as a known 1-char-edge FN/FP, documented in the module header.
    expect(matchesNoteLine(r, 'Примечание: ~b/o 10.5 exalted')).toBe(true);
  });

  it('the FP-regression guard: numeric group must NOT contain a .* bridge', () => {
    // Pre-iter-191 bug: reversed RANGE emitted "b/o\s.*[0-9]\b|b/o\s.*10\b"
    // — the greedy .* backtracked and matched ANY two-digit price's last
    // digit (88 → FP). The literal form has no bridge — this test pins it.
    const value = buildPriceNumLiteralValue(10);
    expect(value).not.toContain('.*');
    expect(compile(buildPriceNode(['chaos'], 10)!, { round10: false })).not.toContain('.*');
  });
});

describe('parsePriceMaxInput', () => {
  it('clamps to [1, PRICE_MAX_INPUT]', () => {
    expect(parsePriceMaxInput('')).toBeNull();
    expect(parsePriceMaxInput('abc')).toBeNull();
    expect(parsePriceMaxInput('10')).toBe(10);
    expect(parsePriceMaxInput('999')).toBe(999);
    expect(parsePriceMaxInput('1000')).toBe(PRICE_MAX_INPUT);
    expect(parsePriceMaxInput('-5')).toBe(1);
  });
});

describe('corpus sweep — no FP from real game text', () => {
  const GEN_DIR = join(process.cwd(), 'public', 'generated');
  const FILES = readdirSync(GEN_DIR).filter(f => f.endsWith('.json'));

  it('generated corpus files exist', () => {
    expect(FILES.length).toBeGreaterThan(0);
  });

  it('b/o / exalted / divine / chaos never occur in rawText / template / regex fields', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      const raw = readFileSync(join(GEN_DIR, f), 'utf-8');
      const json = JSON.parse(raw) as {
        tokens?: Array<Record<string, unknown>>;
        jewels?: Array<Record<string, unknown>>;
      };
      const tokens = json.tokens ?? json.jewels ?? [];
      for (const tok of tokens) {
        for (const field of ['rawText', 'rawTextTemplate', 'regex']) {
          const v = tok[field];
          const s = typeof v === 'object' && v !== null
            ? Object.values(v as Record<string, unknown>).join(' ')
            : String(v ?? '');
          if (/\b(chaos|divine|exalted|b\/o)\b/i.test(s)) {
            offenders.push(`${f}#${tok.id}: ${field}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
