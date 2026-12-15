/**
 * iter 189 — shared item-level «Предмет» conditions.
 *
 * Covers:
 * 1. buildItemLevelNode / buildCharLevelNode — compiled regex shapes
 *    (reversed RANGE, Path D distribution, no `(A|B)` after the .* bridge).
 * 2. Behaviour simulation with matchPoE2RegexItem against REAL game lines
 *    (the user's in-game Ctrl+C capture — upload/«Класс предмета Пояса.txt»):
 *      «Требуется: Уровень 56» / «Уровень предмета: 77»
 *    …including FP guards (mod lines that must NOT trigger the conditions).
 * 3. Input parsing/clamping helpers.
 *
 * In-game verification of the «Требуется: Уровень N» / «Уровень предмета: N»
 * block indexing is RESOLVED (KI#189-1, user-tested 2026-12-15 —
 * docs/IN_GAME_TESTS.md §iter 189, T-IL1..T-IL4 ALL PASSED) — both blocks
 * ARE indexed by the game search. Because no item with level ≥100 exists
 * (user-verified), the builders pass valueCap=99 and the dead `\d{3,}`
 * (100+) alternative is dropped (iter 190) — asserted below.
 *
 * NOTE: no ≤ (max) tests — a max bound is intentionally not expressible in
 * this dialect (single-digit alternative `.*[0-9]` matches every item, no end
 * anchor exists — see item-level-conditions.ts «WHY MIN-ONLY»).
 */
import { describe, it, expect } from 'vitest';
import { and, literal } from '@core/ast';
import { compile } from '@core/compiler';
import { optimize } from '@core/optimizer';
import { matchPoE2RegexItem, type GameItemText } from '@core/poe2-regex-matcher';
import {
  buildItemLevelNode,
  buildCharLevelNode,
  parseItemLevelInput,
  parseCharLevelInput,
  ITEM_LEVEL_MAX,
  CHAR_LEVEL_MAX,
} from '@ui/components/item-level-conditions';
import type { ASTNode } from '@shared/types';

// round10 = false (the page default) — exact threshold patterns.
function compileNodes(nodes: ASTNode[]): string {
  const ast = nodes.length === 1 ? nodes[0] : and(...nodes);
  return compile(optimize(ast), { round10: false });
}

// ─── 1. Builder shapes ─────────────────────────────────────────────────────

describe('iter 189: buildItemLevelNode — compiled shapes', () => {
  it('null or ≤1 → undefined (no regex noise)', () => {
    expect(buildItemLevelNode(null)).toBeUndefined();
    expect(buildItemLevelNode(1)).toBeUndefined();
  });

  it('≥75 — reversed Path D alternatives in ONE quoted group, NO dead \\d{3,}', () => {
    const rx = compileNodes([buildItemLevelNode(75)!]);
    // iter 190: valueCap=99 drops the `\d{3,}` (100+) alternative — no item
    // with level ≥100 exists (user-verified in-game, T-IL2 note).
    expect(rx).toBe('"уровень предмета.*7[5-9]|уровень предмета.*[8-9][0-9]"');
    // Path D guard: no un-distributed `(A|B)` after the .* bridge (broken shape).
    expect(rx).not.toMatch(/предмета\.\*\(/);
    expect(rx).not.toContain('\\d{3,}');
  });

  it('≥5 — single-digit threshold shape (\\d{2,} kept: covers 10–99)', () => {
    const rx = compileNodes([buildItemLevelNode(5)!]);
    expect(rx).toContain('уровень предмета.*[5-9]|уровень предмета.*\\d{2,}');
    expect(rx).not.toContain('\\d{3,}');
  });

  it('≥90 — single-alternative shape (drop3 path, no outer parens needed)', () => {
    const rx = compileNodes([buildItemLevelNode(90)!]);
    expect(rx).toBe('"уровень предмета.*9[0-9]"');
  });

  it('composes with regular affix literals (AND, separate quoted groups)', () => {
    const rx = compileNodes([buildItemLevelNode(75)!, literal('сопротивлен')]);
    expect(rx).toContain('" "');
    expect(rx).toContain('уровень предмета');
    expect(rx).toContain('сопротивлен');
  });
});

describe('iter 189: buildCharLevelNode — compiled shapes', () => {
  it('null or ≤1 → undefined (every item qualifies)', () => {
    expect(buildCharLevelNode(null)).toBeUndefined();
    expect(buildCharLevelNode(1)).toBeUndefined();
  });

  it('≥60 — «Требуется: Уровень N» reversed pattern', () => {
    const rx = compileNodes([buildCharLevelNode(60)!]);
    expect(rx).toContain('требуется: уровень.*[6-9][0-9]');
    expect(rx).not.toContain('\\d{3,}');
    expect(rx).not.toMatch(/уровень\.\*\(/);
  });
});

describe('iter 189: input clamping helpers', () => {
  it('parseItemLevelInput — empty/NaN → null, clamp to [1, ITEM_LEVEL_MAX]', () => {
    expect(parseItemLevelInput('')).toBeNull();
    expect(parseItemLevelInput('abc')).toBeNull();
    expect(parseItemLevelInput('0')).toBe(1);              // clamped up to 1
    expect(parseItemLevelInput('999')).toBe(ITEM_LEVEL_MAX); // clamped down
    expect(parseItemLevelInput('77')).toBe(77);
  });

  it('parseCharLevelInput — same contract', () => {
    expect(parseCharLevelInput('')).toBeNull();
    expect(parseCharLevelInput('56')).toBe(56);
    expect(parseCharLevelInput('999')).toBe(CHAR_LEVEL_MAX);
  });
});

// ─── 2. Behaviour simulation vs REAL game lines ────────────────────────────

describe('iter 189: item-level conditions vs real game text', () => {
  // Belt «Чумная нить» (Ур. предмета 77, Требуется: Уровень 56) — real capture.
  const belt: GameItemText = {
    mods: [
      'Требуется: Уровень 56',
      'Уровень предмета: 77',
      '+242 к броне',
      '+169 к максимуму здоровья',
      '+36% к сопротивлению огню',
      '+32% к сопротивлению холоду',
    ],
  };
  const lowBelt: GameItemText = {
    mods: ['Требуется: Уровень 12', 'Уровень предмета: 30', '+20 к броне'],
  };

  it('ilvl ≥75 matches the ilvl-77 belt, not the ilvl-30 belt', () => {
    const rx = compileNodes([buildItemLevelNode(75)!]);
    expect(matchPoE2RegexItem(rx, belt)).toBe(true);
    expect(matchPoE2RegexItem(rx, lowBelt)).toBe(false);
  });

  it('char level ≥56 matches «Требуется: Уровень 56»', () => {
    const rx = compileNodes([buildCharLevelNode(56)!]);
    expect(matchPoE2RegexItem(rx, belt)).toBe(true);
    expect(matchPoE2RegexItem(rx, lowBelt)).toBe(false);
  });

  it('char level ≥60 does NOT match «Требуется: Уровень 56»', () => {
    const rx = compileNodes([buildCharLevelNode(60)!]);
    expect(matchPoE2RegexItem(rx, belt)).toBe(false);
  });

  it('FP guard: resistance mods do NOT trigger the item-level condition', () => {
    const rx = compileNodes([buildItemLevelNode(40)!]);
    const resOnly: GameItemText = {
      mods: ['+36% к сопротивлению огню', 'На 77% больше редкости находимых предметов'],
    };
    expect(matchPoE2RegexItem(rx, resOnly)).toBe(false);
  });

  it('FP guard: «Редкость предметов: +14%» does not contain «предмета»', () => {
    const rx = compileNodes([buildCharLevelNode(50)!]);
    const waystoneLike: GameItemText = {
      mods: ['Редкость предметов: +14%', 'Уровень монстров: 65'],
    };
    expect(matchPoE2RegexItem(rx, waystoneLike)).toBe(false);
  });

  it('combined: ilvl ≥75 AND треб. уровень ≥50 AND affix literal', () => {
    const rx = compileNodes([buildItemLevelNode(75)!, buildCharLevelNode(50)!, literal('сопротивлению огню')]);
    expect(matchPoE2RegexItem(rx, belt)).toBe(true);
    expect(matchPoE2RegexItem(rx, lowBelt)).toBe(false);
  });
});
