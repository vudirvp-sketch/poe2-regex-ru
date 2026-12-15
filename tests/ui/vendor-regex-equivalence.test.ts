/**
 * Vendor regex output verification tests.
 *
 * Verifies that buildAstFromSelections (via useCategoryPage pipeline)
 * produces correct regex output for vendor property selections.
 *
 * Known differences from legacy buildVendorRegex:
 *
 * 1. NUMERIC REVERSED PATTERN (BUG FIX):
 *    buildAstFromSelections produces the CORRECT reversed pattern "suffix.*number"
 *    for numeric vendor properties, while buildVendorRegex produced the incorrect
 *    "number.*suffix". In PoE2, property lines like "Уровень предмета: 50" have
 *    text BEFORE the number, so the regex must use reversed pattern for forward-only .*
 *
 * 2. AND MODE SEMANTICS (BEHAVIOR CHANGE):
 *    Legacy: AND mode put all wanted non-numeric properties in a single OR group,
 *    meaning ANY selected property must match (AND + OR hybrid).
 *    New: AND mode treats each property as a separate AND condition, meaning
 *    ALL selected properties must match (true AND). This is consistent with
 *    how category pages (amulet, ring, etc.) work.
 *    OR mode is unchanged: ANY selected property matches.
 *
 * For single-property selections and OR mode, output is identical to legacy.
 */
import { describe, it, expect } from 'vitest';
import { buildVendorCategoryData } from '@data/vendor-adapter';
import { buildAstFromSelections } from '@ui/hooks/useCategoryPage';
import { compile } from '@core/compiler';
import { optimize } from '@core/optimizer';
import type { SearchLogic } from '@shared/types';
import { literal, and } from '@core/ast';
import { buildItemLevelNode, buildCharLevelNode } from '@ui/components/item-level-conditions';

const LOCALE = 'ru' as const;
const vendorData = buildVendorCategoryData();

// iter 189: compile raw extraAstNodes (the shared item-level block) exactly
// the way useCategoryPage composes them: optimize + compile.
function compileViaAstNodes(nodes: import('@shared/types').ASTNode[]): string {
  // Mirror useRegexBuilder: single node stays bare, several get AND-wrapped.
  const ast = nodes.length === 1 ? nodes[0] : and(...nodes);
  const optimized = optimize(ast);
  return compile(optimized, { round10: true });
}

function compileViaAstPipeline(
  selectedIds: Set<string>,
  excludedIds: Set<string>,
  perTokenRanges: Record<string, { min?: number; max?: number; filterSlotIndex?: number }>,
  searchLogic: SearchLogic,
  round10: boolean,
): string {
  const tokens = vendorData.tokens.filter(t => selectedIds.has(t.id));
  const ast = buildAstFromSelections(tokens, excludedIds, null, null, round10, LOCALE, perTokenRanges, searchLogic);
  if (!ast) return '';
  const optimized = optimize(ast, vendorData.optimizationTable);
  return compile(optimized, { round10 });
}

describe('Vendor regex: buildAstFromSelections output verification', () => {
  describe('single non-numeric properties', () => {
    it('quality → "качеств"', () => {
      const result = compileViaAstPipeline(new Set(['atr-quality']), new Set(), {}, 'and', true);
      expect(result).toBe('"качеств"');
    });

    it('fire resistance → "огню"', () => {
      const result = compileViaAstPipeline(new Set(['res-fire']), new Set(), {}, 'and', true);
      expect(result).toBe('"огню"');
    });

    it('movement speed 30% (boot implicit, ^-anchored pattern)', () => {
      // iter 185: real boot implicit is «30% повышение скорости передвижения»
      // (no parens — the old PoE1-style «30)%» matched nothing in-game).
      const result = compileViaAstPipeline(new Set(['30ms']), new Set(), {}, 'and', true);
      expect(result).toBe('"^30%.*передвижени"');
    });
  });

  describe('AND mode: multiple non-numeric properties', () => {
    it('two properties: separate AND-joined groups (true AND)', () => {
      // New behavior: each property is a separate AND condition
      // Legacy would have been: "качеств|гнёзд" (OR group)
      // New: "качеств" "гнёзд" (AND groups)
      const result = compileViaAstPipeline(
        new Set(['atr-quality', 'atr-sockets']), new Set(), {}, 'and', true
      );
      expect(result).toBe('"качеств" "гнёзд"');
    });

    it('mixed want + exclude', () => {
      const selectedIds = new Set(['atr-quality', 'res-fire']);
      const excludedIds = new Set(['res-fire']);
      const result = compileViaAstPipeline(selectedIds, excludedIds, {}, 'and', true);
      expect(result).toContain('качеств');
      expect(result).toContain('!');
      expect(result).toContain('огню');
    });
  });

  describe('OR mode: matches ANY property', () => {
    it('two properties: single OR group', () => {
      const result = compileViaAstPipeline(
        new Set(['res-fire', 'res-cold']), new Set(), {}, 'or', true
      );
      expect(result).toBe('"огню|холоду"');
    });

    it('three properties: OR group', () => {
      const result = compileViaAstPipeline(
        new Set(['res-fire', 'res-cold', 'res-lightning']), new Set(), {}, 'or', true
      );
      expect(result).toBe('"огню|холоду|молни"');
    });

    it('quality + fire res: OR', () => {
      const result = compileViaAstPipeline(
        new Set(['atr-quality', 'res-fire']), new Set(), {}, 'or', true
      );
      expect(result).toBe('"качеств|огню"');
    });
  });

  describe('exclude patterns', () => {
    it('single excluded property', () => {
      const selectedIds = new Set(['res-fire']);
      const excludedIds = new Set(['res-fire']);
      const result = compileViaAstPipeline(selectedIds, excludedIds, {}, 'and', true);
      expect(result).toBe('"!огню"');
    });

    it('multiple excluded properties: EXCLUDE(OR)', () => {
      const selectedIds = new Set(['res-fire', 'res-cold']);
      const excludedIds = new Set(['res-fire', 'res-cold']);
      const result = compileViaAstPipeline(selectedIds, excludedIds, {}, 'and', true);
      expect(result).toBe('"!огню|холоду"');
    });
  });

  describe('item-level conditions — reversed pattern (iter 189 shared block)', () => {
    // iter 189: the old numeric chips («atr-itemlevel» / «atr-charlevel»)
    // were replaced by the shared «Предмет» panel block. Its regex shapes are
    // built by src/ui/components/item-level-conditions.ts and composed into
    // the page AST as extraAstNodes — these tests verify the SAME reversed
    // "suffix.*number" shapes (Path D, no parens after .*) the chips had.
    // Min-only by design: a ≤ bound is not expressible (see the module header).
    it('item level ≥50 — produces reversed "suffix.*number"', () => {
      // In PoE2: "Уровень предмета: 50" → text BEFORE number
      // iter 125 FIX: (A|B|...) after .* bridge is ignored in-game.
      // iter 190: valueCap=99 drops the dead `\d{3,}` alternative; a
      // round-decade threshold (≥50) then has a SINGLE alternative → no `|`.
      const node = buildItemLevelNode(50);
      expect(node).toBeDefined();
      const result = compileViaAstNodes([node!]);

      expect(result).toBe('"уровень предмета.*[5-9][0-9]"');
      expect(result).not.toContain('\\d{3,}');
      expect(result).not.toMatch(/уровень предмета\.\*\(/);
    });

    it('required character level ≥30 — produces reversed pattern', () => {
      // «Требуется: Уровень 30» — the iter 189 suffix (the old chip matched
      // «требуемый уровень», a phrase the RU client never shows).
      // iter 190: single alternative for round-decade thresholds (valueCap=99).
      const node = buildCharLevelNode(30);
      expect(node).toBeDefined();
      const result = compileViaAstNodes([node!]);

      expect(result).toBe('"требуется: уровень.*[3-9][0-9]"');
      expect(result).not.toContain('\\d{3,}');
      expect(result).not.toMatch(/требуется: уровень\.\*\(/);
    });

    it('item level + non-numeric vendor chip combined (AND mode)', () => {
      // Mixed composition: the shared block's nodes AND a regular vendor chip
      // (mirrors VendorPage: extraAstNodes + selected chips in one AST).
      const result = compileViaAstNodes([
        buildItemLevelNode(50)!,
        literal('качеств'),
      ]);

      expect(result).toContain('уровень предмета');
      expect(result).toContain('качеств');
      expect(result).toContain('" "');  // Two AND-joined groups
    });

    it('both bounds ≤1/null → no nodes (no regex noise)', () => {
      expect(buildCharLevelNode(null)).toBeUndefined();
      expect(buildCharLevelNode(1)).toBeUndefined();
      expect(buildItemLevelNode(null)).toBeUndefined();
      expect(buildItemLevelNode(1)).toBeUndefined();
    });
  });

  describe('edge cases', () => {
    it('empty selection → empty regex', () => {
      const result = compileViaAstPipeline(new Set(), new Set(), {}, 'and', true);
      expect(result).toBe('');
    });

    it('all 4 resistances in OR mode', () => {
      const selectedIds = new Set(['res-fire', 'res-cold', 'res-lightning', 'res-chaos']);
      const result = compileViaAstPipeline(selectedIds, new Set(), {}, 'or', true);
      // Optimizer truncates "хаосу" → "хаос" (verified safe in TRUNCATED_TAILS_SAFE)
      expect(result).toBe('"огню|холоду|молни|хаос"');
    });
  });
});
