import type { ASTNode, Locale } from '@shared/types';
import { generateNumberRegex, generateMaxNumberRegex, generateEnumeratedRangeRegex, MAX_ENUMERATE_RANGE } from './number-regex';

export interface CompileOptions {
  locale?: Locale;
  round10?: boolean;
}

/**
 * Compile an AST node into a PoE2 regex string.
 *
 * Key rules (verified in-game):
 * - AND children each get their own quoted group. Space between = AND.
 * - OR children share a single quoted group, separated by |.
 * - RANGE + suffix combines with .* inside a single quoted group.
 * - RANGE + prefix: prefix is only used for dual-number mods ("От ## до ## ...")
 *   to anchor the number to the correct position within the same block.
 *   Since .* does NOT cross block boundaries, prefix is not needed for single-number mods.
 * - RANGE + anchorStart: adds ^ before the number pattern to prevent range notation FP.
 *   Verified in-game (Phase 9b): ^ anchors to start of mod block in PoE2 search.
 *   This prevents matching secondary numbers inside range notation like "(27-50)".
 *   Only set when rawTextTemplate starts with ## or [+-]## (number at position 0).
 * - RANGE + anchorEnd: inserts a string (typically '%') after the number pattern,
 *   before .*suffix. Verified in-game (Phase 9c): suffix anchoring prevents FP
 *   because numbers in range notation (e.g. 27 from (27-50)) are NOT followed by %.
 *   ⚠️ FN risk: items where actual roll has range notation (e.g. 27(22-27)%)
 *   have '(' after the roll, not '%' — suffix anchoring would miss these.
 *   Used ONLY when anchorStart=false (for +##% mods where ^ cannot be used).
 * - RANGE + signPrefix: adds \+ or - before the number pattern (Phase 12).
 *   '+' → \+ (literal + must be escaped in PoE2 regex dialect).
 *   '-' → - (literal - is not special, no escaping needed).
 *   Provides implicit anchoring: range notation numbers never have +/- before them,
 *   so signPrefix prevents FP from secondary numbers like 27 in (27-50).
 *   When combined with anchorStart, order is: ^ + sign + numRegex (e.g. ^\+(2[7-9]|30)).
 * - EXCLUDE prefix ! must be INSIDE the quoted group: "!A" not !"A"
 * - EXCLUDE(OR([...])) compiles to "!A|B|C" — negation of any alternative
 *
 * Min+max RANGE (min ≤ x ≤ max) compilation strategy (Phase 9):
 *
 * 1. ENUMERATION (preferred): For narrow ranges (≤ MAX_ENUMERATE_RANGE values),
 *    RANGE(min, max, suffix) compiles to a SINGLE quoted group with all valid
 *    values enumerated: "(27|28|29|30).*suffix". This is immune to false positives
 *    from secondary numbers in range notation like "26(26-50)%...suffix".
 *    VERIFIED IN-GAME: enumeration works correctly (Phase 9 tests 1-3).
 *
 * 2. AND FALLBACK: For wide ranges (> MAX_ENUMERATE_RANGE), RANGE(min, max)
 *    is expanded into AND(RANGE(min, ∅, suffix), RANGE(∅, max, suffix)),
 *    producing two AND-joined quoted groups: "≥min.*suffix" "≤max.*suffix".
 *    KNOWN LIMITATION: If item text contains range notation with a secondary
 *    number, each quoted group may match a different number, creating false
 *    positives. This is acceptable for wide ranges where the user typically
 *    wants a broad filter.
 *
 * round10 is ALWAYS disabled for enumerated ranges — enumeration is inherently
 * precise, so rounding would only widen the range unnecessarily.
 */

/**
 * Normalize the AST for compilation.
 *
 * For RANGE(min, max) nodes:
 * - Narrow range (≤ MAX_ENUMERATE_RANGE values): keep as-is.
 *   compileInner will use enumeration for precise matching.
 * - Wide range (> MAX_ENUMERATE_RANGE values): expand into
 *   AND(RANGE(min, ∅, suffix), RANGE(∅, max, suffix)).
 *   This falls back to two AND-joined quoted groups with known limitations.
 *
 * Nested AND nodes are flattened so the parent AND directly contains
 * the expanded children (avoiding double-quoting during compilation).
 *
 * iter 44 — AND-in-OR with EXCLUDE: when an AND child of OR has the shape
 * AND(LITERAL("X"), EXCLUDE(OR(LITERAL, ...))), transform it into a single
 * LITERAL with negative lookahead — AVOIDS nested quotes that PoE2 cannot parse.
 *
 * iter 46 — REFINED: format changed from `X(?!.*A)(?!.*B)` (forward-only,
 * FP when exclude value precedes suffix in same block — e.g. minion block
 * «Приспешники имеют повышение скорости атаки») to `^(?!.*A)(?!.*B).*X`
 * (bidirectional: ^-anchor at block start + .* inside lookahead covers the
 * WHOLE block before and after the suffix position).
 *
 * iter 46 in-game verified (см. docs/IN_GAME_TESTS.md):
 * - Test A PASS: `"^(?!.*Приспеш).*повышение скорости атаки"` — minions NOT matched
 * - Test B PASS: `"^(?!.*Приспеш).*повышение скорости атаки|перезарядки умений"` —
 *   ^ works in OR-context (applies to first alt only, doesn't leak to second)
 * - Test C confirms root cause: old forward-only format `X(?!.*Приспеш)|Y` STILL FP
 *
 * iter 49 — EXTENDED to multi-LITERAL AND (closes Pitfall 11 / Known Issue #4):
 * AND(LITERAL_ctx, LITERAL_regex, EXCLUDE(...)) — common shape produced by
 * `buildLiteralNode` when token has BOTH `regexPrefixContext` AND `regexExclude`.
 * Without the transform, this AND compiles to nested quotes (`"ctx" "regex" "!A|B"`)
 * inside OR, which PoE2 cannot parse. Now merges LITERALs via `.*` bridges into
 * `^(?!…).*ctx.*regex` (same-block semantic — correct for minion mods where the
 * prefix context word and the suffix are in the SAME mod block).
 *
 * iter 108 — EXTENDED to AND(LITERAL...) WITHOUT EXCLUDE:
 * Common shape for tokens with `regexPrefixContext` but NO `regexExclude`
 * (e.g., tablet.mod_by2ufv «...провал, вплоть до 100%» with ctx="провал,"
 * and regex="вплоть"). Without the transform, the AND compiles to `"ctx" "regex"`
 * (cross-block AND of two quoted groups), which inside the outer OR quote produces
 * BROKEN nested quotes — PoE2 returns zero matches (rule B0). Merges LITERALs via
 * `.*` bridges into `LITERAL("ctx.*regex")` (same-block AND). This is MORE correct
 * semantically than the previous cross-block AND, which was the original intent of
 * `regexPrefixContext` (a context word stem from the SAME mod block as the regex).
 *
 * Restrictions (conservative, both iter 49 and iter 108):
 * - iter 108: AND must have ≥2 LITERAL children + 0 EXCLUDE children
 *   (single-LITERAL AND → unwrapped to plain LITERAL defensively)
 * - iter 49: AND must have ≥1 LITERAL child + EXACTLY ONE EXCLUDE child
 * - All non-LITERAL children must be the single EXCLUDE (no RANGE, no nested AND)
 * - EXCLUDE's child must be LITERAL or OR(LITERAL, ...)
 */
function normalizeAst(node: ASTNode): ASTNode {
  switch (node.type) {
    case 'AND': {
      // Normalize each child, then flatten any resulting AND nodes
      const flatChildren: ASTNode[] = [];
      for (const child of node.children) {
        const normalized = normalizeAst(child);
        if (normalized.type === 'AND') {
          // Splice the inner AND's children into the parent
          flatChildren.push(...normalized.children);
        } else {
          flatChildren.push(normalized);
        }
      }
      return { ...node, children: flatChildren };
    }
    case 'OR': {
      // Normalize each child, then apply AND-in-OR transforms:
      //  - iter 49: AND(LITERAL..., EXCLUDE(...)) → LITERAL("^(?!…).*ctx.*Z")
      //  - iter 108: AND(LITERAL...) without EXCLUDE → LITERAL("A.*B.*...")
      // Both transforms avoid nested quotes inside the outer OR-quoted group,
      // which PoE2 cannot parse (rule B0: zero matches between quoted groups).
      const normalizedChildren = node.children.map(normalizeAst);
      const transformedChildren = normalizedChildren.map(child => {
        if (child.type !== 'AND') return child;

        const literalChildren = child.children.filter(
          (c): c is Extract<ASTNode, { type: 'LITERAL' }> => c.type === 'LITERAL'
        );
        const excludeChildren = child.children.filter(
          (c): c is Extract<ASTNode, { type: 'EXCLUDE' }> => c.type === 'EXCLUDE'
        );

        // ─── iter 108: AND(LITERAL...) without EXCLUDE ───────────────────
        // Common shape for tokens with `regexPrefixContext` but no `regexExclude`
        // (e.g., tablet.mod_by2ufv «...провал, вплоть до 100%» with ctx="провал,"
        // and regex="вплоть"). Without this transform, the AND compiles to
        // `"ctx" "regex"` (cross-block AND of two quoted groups), which inside
        // the outer OR quote produces BROKEN nested quotes — PoE2 returns zero
        // matches (rule B0). Merge via `.*` bridge into a single LITERAL:
        //   AND(LITERAL("ctx"), LITERAL("regex")) → LITERAL("ctx.*regex")
        // Semantics: same-block AND (both substrings must appear in ONE block).
        // This is actually MORE correct than the previous cross-block AND,
        // which was the original intent of `regexPrefixContext` (a context
        // word stem from the SAME mod block as the regex suffix).
        //
        // Requires: ≥2 LITERALs + 0 EXCLUDEs + all children are LITERAL
        // (no RANGE, no nested AND, no MULTI_RANGE — those are left untouched).
        // Single-LITERAL AND (shouldn't happen but defensive) → unwrap to plain
        // LITERAL to avoid `"X"` nested-quote issue inside OR.
        if (excludeChildren.length === 0) {
          if (literalChildren.length === child.children.length) {
            if (literalChildren.length === 1) {
              // AND([LITERAL]) — unwrap to plain LITERAL
              return literalChildren[0];
            }
            if (literalChildren.length >= 2) {
              // iter 108: merge LITERALs via `.*` bridge
              const mergedLiterals = literalChildren.map(l => l.value).join('.*');
              const firstLiteralWithId = literalChildren.find(l => l.tokenId);
              const mergedLiteral: ASTNode = {
                type: 'LITERAL',
                value: mergedLiterals,
                ...(firstLiteralWithId?.tokenId ? { tokenId: firstLiteralWithId.tokenId } : {}),
              };
              return mergedLiteral;
            }
          }
          // AND with no EXCLUDE but with non-LITERAL children (RANGE/MULTI_RANGE/
          // nested AND) — leave untouched (conservative).
          return child;
        }

        // ─── iter 49: AND(LITERAL..., EXCLUDE(...)) — original branch ─────
        // Detect: AND(LITERAL..., EXCLUDE(LITERAL | OR(LITERAL, ...)))
        // (closes Pitfall 11 / Known Issue #4 — AND(regexPrefixContext, regex, EXCLUDE)).
        // Require: ≥1 LITERAL + exactly 1 EXCLUDE + all other children are LITERAL/EXCLUDE
        // (no RANGE, no nested AND, no MULTI_RANGE — those are left untouched)
        if (literalChildren.length === 0) return child;
        if (excludeChildren.length !== 1) return child;
        if (literalChildren.length + excludeChildren.length !== child.children.length) return child;

        const excludeChild = excludeChildren[0];

        // Collect exclude values
        const exNode = excludeChild.child;
        let excludeValues: string[];
        if (exNode.type === 'LITERAL') {
          excludeValues = [exNode.value];
        } else if (exNode.type === 'OR') {
          // All children must be LITERAL
          const allLiteral = exNode.children.every(c => c.type === 'LITERAL');
          if (!allLiteral) return child;
          excludeValues = exNode.children.map(c => (c as Extract<ASTNode, { type: 'LITERAL' }>).value);
        } else {
          // Complex shape (RANGE, AND, nested) — leave untouched
          return child;
        }

        if (excludeValues.length === 0) return child;

        // Build anchored lookahead: ^(?!.*A)(?!.*B).*literal1.*literal2.*...
        // iter 46: ^-anchor at block start + .* inside lookahead = bidirectional exclude.
        // The previous format `X(?!.*A)(?!.*B)` was forward-only — failed when
        // exclude value preceded the suffix in the same block (FP with
        // «Приспеш…повышение скорости атаки» minion affix). In-game verified iter 46.
        // `^` works in OR-context: applies only to first alternative, doesn't leak.
        //
        // iter 49: multi-LITERAL merge via `.*` bridges. The regexPrefixContext
        // (e.g., "имеют") is typically a word stem from the SAME mod block as the
        // suffix (e.g., "Приспешники имеют … повышение скорости атаки"), so the
        // `.*` bridge correctly enforces same-block matching. The order of
        // LITERALs is preserved (context first, then suffix) to match the natural
        // word order in the mod block.
        const lookaheads = excludeValues.map(v => `(?!.*${v})`).join('');
        const mergedLiterals = literalChildren.map(l => l.value).join('.*');
        const mergedValue = `^${lookaheads}.*${mergedLiterals}`;

        // Preserve tokenId from the first LITERAL that has one
        // (regex LITERAL carries tokenId; regexPrefixContext LITERAL typically does not)
        const firstLiteralWithId = literalChildren.find(l => l.tokenId);
        const mergedLiteral: ASTNode = {
          type: 'LITERAL',
          value: mergedValue,
          ...(firstLiteralWithId?.tokenId ? { tokenId: firstLiteralWithId.tokenId } : {}),
        };
        return mergedLiteral;
      });

      return { ...node, children: transformedChildren };
    }
    case 'MIXED_OR': {
      // iter 158: MIXED_OR is an OR-group inside an AND-context.
      // Normalize like OR (apply AND-in-OR transforms to avoid nested quotes),
      // then preserve the `options` field so the compiler can apply KI#45
      // mitigation (anchorFirstAltOnly: strip `^` from non-first alternatives).
      const normalizedChildren = node.children.map(normalizeAst);
      // Reuse the same AND-in-OR transform logic as OR case above by routing
      // through a temporary OR node and then re-wrapping as MIXED_OR.
      const tempOr: ASTNode = { type: 'OR', children: normalizedChildren };
      const orNormalized = normalizeAst(tempOr);
      const finalChildren = orNormalized.type === 'OR' ? orNormalized.children : [orNormalized];
      if (node.options) {
        return { type: 'MIXED_OR', children: finalChildren, options: node.options };
      }
      return { type: 'MIXED_OR', children: finalChildren };
    }
    case 'EXCLUDE': {
      return { ...node, child: normalizeAst(node.child) };
    }
    case 'RANGE': {
      if (node.min !== undefined && node.max !== undefined) {
        // Threshold mode: compile RANGE(min, max) as ≥min only (single quoted group)
        // This is an approximation that overmatches (drops max constraint) but
        // produces shorter regex with no FP from range notation.
        // Verified in-game: threshold patterns have NO FP from range notation.
        if (node.threshold) {
          // Convert to ≥min only (drop max, keep threshold=false to avoid recursion)
          return { type: 'RANGE', min: node.min, max: undefined, suffix: node.suffix, prefix: node.prefix, exact: node.exact, anchorStart: node.anchorStart, anchorEnd: node.anchorEnd, reversed: node.reversed, colonAnchor: node.colonAnchor, signPrefix: node.signPrefix, valueCap: node.valueCap };
        }
        const range = node.max - node.min + 1;
        if (range <= MAX_ENUMERATE_RANGE) {
          // Narrow range: keep as RANGE(min, max) for enumeration in compileInner
          return node;
        }
        // Wide range: expand to AND(min, max) fallback
        return {
          type: 'AND',
          children: [
            { type: 'RANGE', min: node.min, max: undefined, suffix: node.suffix, prefix: node.prefix, exact: node.exact, anchorStart: node.anchorStart, anchorEnd: node.anchorEnd, reversed: node.reversed, colonAnchor: node.colonAnchor, signPrefix: node.signPrefix, valueCap: node.valueCap },
            { type: 'RANGE', min: undefined, max: node.max, suffix: node.suffix, prefix: node.prefix, exact: node.exact, anchorStart: node.anchorStart, anchorEnd: node.anchorEnd, reversed: node.reversed, colonAnchor: node.colonAnchor, signPrefix: node.signPrefix, valueCap: node.valueCap },
          ],
        };
      }
      return node;
    }
    case 'MULTI_RANGE': {
      // Handle threshold mode for MULTI_RANGE: drop max in each slot
      if (node.threshold) {
        const thresholdedSlots = node.slots.map(slot => ({
          ...slot,
          max: undefined, // Drop max — threshold mode: ≥min only
        }));
        return { ...node, slots: thresholdedSlots };
      }
      // For each slot with both min and max:
      // - Narrow range (≤ MAX_ENUMERATE_RANGE): keep as-is for enumeration
      // - Wide range: drop max (threshold-like approximation within single group)
      //   We can't expand into AND like RANGE because MULTI_RANGE must stay as one group.
      const adjustedSlots = node.slots.map(slot => {
        if (slot.min !== undefined && slot.max !== undefined) {
          const range = slot.max - slot.min + 1;
          if (range > MAX_ENUMERATE_RANGE) {
            // Wide range within a single group: approximate as ≥min
            return { ...slot, max: undefined };
          }
        }
        return slot;
      });
      return { ...node, slots: adjustedSlots };
    }
    default:
      return node;
  }
}

/**
 * Distribute a prefix and suffix into each alternative of a top-level alternation.
 *
 * BACKGROUND (iter 125 fix):
 * PoE2 in-game regex engine ignores `(A|B|C)` content when `()` appears AFTER
 * a `.*` bridge + literal prefix — it matches the prefix broadly, causing FP.
 * Root cause of iter 125 bug: reversed implicit RANGE
 *   `"едкость.*\+(2[5-9]|[3-9][0-9]|\d{3,})"`
 * matched +15% in-game because the `(2[5-9]|...)` part was silently ignored,
 * leaving the broad `едкость.*\+` prefix to match any "+N" after "едкость".
 *
 * Verified in-game patterns where `()` WORKS:
 * - `(A|B|C)` alone (entire quoted group) — ✅
 * - `(A|B|C)%.*suffix` (`()` at start of quoted group, followed by `%`) — ✅ T2
 * - `prefix (A|B|C)%.*suffix` (`()` after literal prefix + space) — ✅ iter 15
 * - `^(A|B|C).*suffix` (`()` after `^` anchor) — ✅ Phase 9b
 *
 * Verified in-game pattern where `()` is BROKEN:
 * - `prefix.*literal(A|B|C)` (`()` at END after `.*` bridge + literal) — ❌ iter 125
 *
 * WORKAROUND (this function):
 * Convert `prefix(A|B|C)suffix` → `prefixAsuffix|prefixBsuffix|prefixCsuffix`
 * using top-level `|` (Path D — verified in-game up to 9 alternatives).
 *
 * Examples:
 *   distributeAlternation('едкость.*\\+', '(2[5-9]|[3-9][0-9]|\\d{3,})', '')
 *     → 'едкость.*\\+2[5-9]|едкость.*\\+[3-9][0-9]|едкость.*\\+\\d{3,}'
 *   distributeAlternation('едкость.*\\+', '(2[5-9]|[3-9][0-9]|\\d{3,})', '%')
 *     → 'едкость.*\\+2[5-9]%|едкость.*\\+[3-9][0-9]%|едкость.*\\+\\d{3,}%'
 *   distributeAlternation('prefix', 'simple[0-9]', '')
 *     → 'prefixsimple[0-9]'  (no alternation, no distribution)
 *
 * @param prefix - Text before the alternation (e.g., 'едкость.*\\+')
 * @param numRegex - The numeric regex, possibly wrapped in (A|B|...)
 * @param endAnchor - Text after the alternation (e.g., '%' or '')
 * @returns Distributed regex with top-level | (or unchanged if no alternation)
 */
/**
 * iter 200 FIX: strip a group wrapper that scopes NOTHING — `([0-9])`, `(0)`,
 * `([0-5])`. A group without a top-level `|` adds no semantics, but in the
 * PoE2 engine `(` and `)` are literal characters wherever they do not scope
 * an alternation, so `suffix.*([0-9])` demands literal parentheses around the
 * number that the in-game line «…: 0.52(0.5-0.55)» never has in that position.
 * Multi-alternative wrappers `(a|b)` are kept — the scoping is real there.
 */
function stripRedundantParens(numRegex: string): string {
  if (!numRegex.startsWith('(') || !numRegex.endsWith(')')) return numRegex;
  // The outer parens must wrap the ENTIRE expression (not a sub-group).
  let depth = 0;
  for (let i = 0; i < numRegex.length; i++) {
    const c = numRegex[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0 && i !== numRegex.length - 1) return numRegex;
    }
  }
  const inner = numRegex.slice(1, -1);
  // A top-level `|` inside means the wrapper scopes a real alternation.
  let d = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '(') d++;
    else if (c === ')') d--;
    else if (c === '|' && d === 0) return numRegex;
  }
  return inner;
}

/**
 * iter 201: split a "(a|b|c)" regex into its top-level alternatives; null
 * when the string is not a group or has no top-level `|`.
 */
function splitTopLevelAlternatives(s: string): string[] | null {
  if (!s.startsWith('(') || !s.endsWith(')')) return null;
  const inner = s.slice(1, -1);
  let depth = 0;
  const cuts: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '\\') { i++; continue; }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '|' && depth === 0) cuts.push(i);
  }
  if (cuts.length === 0) return null;
  const alts: string[] = [];
  let prev = 0;
  for (const cut of cuts) {
    alts.push(inner.substring(prev, cut));
    prev = cut + 1;
  }
  alts.push(inner.substring(prev));
  return alts.length > 1 && alts.every(a => a.length > 0) ? alts : null;
}

/**
 * iter 201: an end-anchored alternation group must be DISTRIBUTED into
 * top-level alternatives. The in-game engine does not backtrack inside
 * `(A|B|C)`: a shorter alternative that partially matches a longer roll
 * (e.g. `[0-9]` matching the leading «1» of a 100 roll) makes the whole
 * group fail once the `[(%]` anchor rejects the partial match — an FN on
 * legit rolls. Top-level `|` alternatives are independent (the Path-D
 * shape verified in-game, up to 9 alternatives), so each alternative
 * carries its own anchor and tail and the trap disappears. Applied only to
 * the new iter-201 `[(%]` anchor; existing `%`-anchored shapes stay as-is.
 */
function anchoredAlternation(head: string, numRegex: string, endAnchor: string, tail: string): string {
  if (endAnchor !== '[(%]') return `${head}${numRegex}${endAnchor}${tail}`;
  const alts = splitTopLevelAlternatives(numRegex);
  if (!alts) return `${head}${numRegex}${endAnchor}${tail}`;
  return alts.map(a => `${head}${a}${endAnchor}${tail}`).join('|');
}

function distributeAlternation(prefix: string, numRegex: string, endAnchor: string): string {
  // iter 200: a wrapper without a top-level `|` scopes nothing — strip it
  // before anything else, so `([0-9])` never reaches the in-game regex.
  numRegex = stripRedundantParens(numRegex);
  // Only distribute if numRegex is wrapped in OUTER parens with top-level |
  if (!numRegex.startsWith('(') || !numRegex.endsWith(')')) {
    return `${prefix}${numRegex}${endAnchor}`;
  }

  // Verify the outer parens wrap the ENTIRE expression (not a sub-group).
  // Walks the string tracking paren depth — if depth hits 0 before the end,
  // the outer parens are NOT the wrapper (e.g., "(A)B" or "A(B|C)D").
  let depth = 0;
  let isOuter = true;
  for (let i = 0; i < numRegex.length; i++) {
    const c = numRegex[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0 && i !== numRegex.length - 1) {
        isOuter = false;
        break;
      }
    }
  }
  if (!isOuter) {
    return `${prefix}${numRegex}${endAnchor}`;
  }

  // Strip outer parens and split by top-level | (depth 0)
  const inner = numRegex.slice(1, -1);
  const alternatives: string[] = [];
  let current = '';
  depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (c === '|' && depth === 0) {
      alternatives.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  if (current) alternatives.push(current);

  // No alternatives (shouldn't happen) or single alternative — no distribution
  if (alternatives.length <= 1) {
    return `${prefix}${numRegex}${endAnchor}`;
  }

  // Distribute prefix and endAnchor into each alternative (Path D)
  return alternatives.map(alt => `${prefix}${alt}${endAnchor}`).join('|');
}

function compileInner(ast: ASTNode, options: CompileOptions): string {
  const { round10 = true } = options;

  switch (ast.type) {
    case 'AND': {
      const compiled = ast.children
        .map(c => compileInner(c, options))
        .filter(s => s.length > 0);
      if (compiled.length === 0) return '';
      if (compiled.length === 1) return `"${compiled[0]}"`;
      return compiled.map(s => `"${s}"`).join(' ');
    }
    case 'OR': {
      const compiled = ast.children
        .map(c => compileInner(c, options))
        .filter(s => s.length > 0);
      if (compiled.length === 0) return '';
      return compiled.join('|');
    }
    case 'MIXED_OR': {
      // iter 158: MIXED_OR compiles like OR (children share a single quoted
      // group separated by `|`), but applies KI#45 mitigation when
      // `options.anchorFirstAltOnly` is true: strip leading `^` from every
      // alternative EXCEPT the first.
      //
      // Background (iter 157 T4): `"MUST" "^X.*P1|^Y.*P2"` matched only items
      // where the first ALT fired — the second ALT's `^Y` required the mod
      // block to START with Y, which is wrong because `^` anchors to start
      // of the WHOLE alternation, not per-ALT. Mitigation: only the first
      // ALT may keep its `^`.
      //
      // The `^` can come from three sources:
      //  1. LITERAL value starting with `^` (rare — usually from manual override)
      //  2. RANGE node with `anchorStart=true` (compiler emits `^` before numRegex)
      //  3. iter 49 transform output `^(?!…).*literal` (from AND-in-OR normalization)
      //
      // We strip the leading `^` post-compilation as a simple, robust solution
      // that covers all three sources without modifying each child's compile path.
      const compiled = ast.children
        .map(c => compileInner(c, options))
        .filter(s => s.length > 0);
      if (compiled.length === 0) return '';

      if (ast.options?.anchorFirstAltOnly) {
        for (let i = 1; i < compiled.length; i++) {
          if (compiled[i].startsWith('^')) {
            compiled[i] = compiled[i].slice(1);
          }
        }
      }
      return compiled.join('|');
    }
    case 'EXCLUDE': {
      // CRITICAL: ! must be INSIDE quotes when combined with |
      // Verified in-game: "!проклят|сопротивлен" works, !"проклят|сопротивлен" does NOT
      const inner = compileInner(ast.child, options);
      if (!inner) return '';
      return `!${inner}`;
    }
    case 'LITERAL': {
      return ast.value;
    }
    case 'RANGE': {
      if (ast.min === undefined && ast.max === undefined) return '';

      // Per-RANGE exact flag overrides global round10:
      // - exact=true  → never round (precise regex for per-token ranges)
      // - exact=false → use global round10 (for global ranges)
      // - exact=undefined → use global round10 (default behavior)
      //
      // EXCEPTION: For enumerated ranges (both min and max), round10 is ALWAYS
      // disabled. Enumeration is inherently precise — rounding would only widen
      // the range unnecessarily (e.g., RANGE(27,30) with round10 → [20,30]).
      const isEnumerated = ast.min !== undefined && ast.max !== undefined;
      const useRound10 = isEnumerated ? false : (ast.exact === true ? false : round10);

      // Compile the suffix: if it contains '|' (OR of multiple suffixes),
      // wrap in () so the '|' is scoped correctly within the quoted group.
      const compiledSuffix = ast.suffix
        ? (ast.suffix.includes('|') ? `(${ast.suffix})` : ast.suffix)
        : undefined;

      // anchorStart: ^ before number pattern (Phase 9b)
      // Not used for reversed ranges (text comes before number, so ^ doesn't apply)
      const anchor = ast.reversed ? '' : (ast.anchorStart ? '^' : '');
      // anchorEnd: string after number pattern (typically '%').
      // For normal: goes between number and .*suffix.
      // For reversed: goes after number at the end of the pattern.
      const endAnchor = ast.anchorEnd ?? '';
      // colonAnchor: ': ' between .* and number pattern for reversed ranges.
      // Prevents FP from range notation in non-% mods like "монстров: 1(1-2)".
      // The ': ' anchors the number to appear right after the colon-space delimiter,
      // which is where the rolled value sits — not in range notation like "(1-2)".
      const colonPrefix = (ast.reversed && ast.colonAnchor) ? ': ' : '';
      // signPrefix: \+ or - before the number pattern (Phase 12)
      // For '+' → \+ (literal + must be escaped in PoE2 regex)
      // For '-' → - (literal - is not a special char, no escaping needed)
      // Provides implicit anchoring: range notation numbers never have +/- before them,
      // so signPrefix prevents FP from secondary numbers like 27 in (27-50).
      const sign = ast.signPrefix === '+' ? '\\+' : ast.signPrefix === '-' ? '-' : '';

      // Both min and max → enumerated range (single quoted group)
      if (isEnumerated) {
        const numRegex = stripRedundantParens(generateEnumeratedRangeRegex(ast.min!, ast.max!) ?? '');
        if (!numRegex) return ''; // Should not happen after normalizeAst check
        if (compiledSuffix) {
          if (ast.reversed) {
            // iter 125 FIX: (A|B|...) after .* bridge is ignored in-game.
            // Distribute prefix into each alternative (Path D) when numRegex
            // is wrapped in outer (A|B|...). No-op for plain regexes.
            const prefixStr = `${compiledSuffix}.*${colonPrefix}${sign}`;
            return distributeAlternation(prefixStr, numRegex, endAnchor);
          }
          if (ast.prefix) return anchoredAlternation(`${ast.prefix} ${sign}`, numRegex, endAnchor, `.*${compiledSuffix}`);
          return anchoredAlternation(`${anchor}${sign}`, numRegex, endAnchor, `.*${compiledSuffix}`);
        }
        if (ast.prefix) return anchoredAlternation(`${ast.prefix} ${sign}`, numRegex, endAnchor, '');
        return anchoredAlternation(`${anchor}${sign}`, numRegex, endAnchor, '');
      }

      // ≥ min: generate regex matching numbers ≥ min
      if (ast.min !== undefined) {
        const minStr = ast.min.toString();
        const numRegex = stripRedundantParens(generateNumberRegex(minStr, useRound10, ast.valueCap));
        if (!numRegex) return '';
        if (compiledSuffix) {
          if (ast.reversed) {
            // iter 125 FIX: (A|B|...) after .* bridge is ignored in-game.
            // Distribute prefix into each alternative (Path D) when numRegex
            // is wrapped in outer (A|B|...). No-op for plain regexes.
            const prefixStr = `${compiledSuffix}.*${colonPrefix}${sign}`;
            return distributeAlternation(prefixStr, numRegex, endAnchor);
          }
          if (ast.prefix) return anchoredAlternation(`${ast.prefix} ${sign}`, numRegex, endAnchor, `.*${compiledSuffix}`);
          return anchoredAlternation(`${anchor}${sign}`, numRegex, endAnchor, `.*${compiledSuffix}`);
        }
        if (ast.prefix) return anchoredAlternation(`${ast.prefix} ${sign}`, numRegex, endAnchor, '');
        return anchoredAlternation(`${anchor}${sign}`, numRegex, endAnchor, '');
      }

      // ≤ max: generate regex matching numbers ≤ max
      if (ast.max !== undefined) {
        const maxStr = ast.max.toString();
        const numRegex = stripRedundantParens(generateMaxNumberRegex(maxStr, useRound10));
        if (!numRegex) return '';
        if (compiledSuffix) {
          if (ast.reversed) {
            // iter 125 FIX: (A|B|...) after .* bridge is ignored in-game.
            // Distribute prefix into each alternative (Path D) when numRegex
            // is wrapped in outer (A|B|...). No-op for plain regexes.
            const prefixStr = `${compiledSuffix}.*${colonPrefix}${sign}`;
            return distributeAlternation(prefixStr, numRegex, endAnchor);
          }
          if (ast.prefix) return anchoredAlternation(`${ast.prefix} ${sign}`, numRegex, endAnchor, `.*${compiledSuffix}`);
          return anchoredAlternation(`${anchor}${sign}`, numRegex, endAnchor, `.*${compiledSuffix}`);
        }
        if (ast.prefix) return anchoredAlternation(`${ast.prefix} ${sign}`, numRegex, endAnchor, '');
        return anchoredAlternation(`${anchor}${sign}`, numRegex, endAnchor, '');
      }

      return '';
    }
    case 'MULTI_RANGE': {
      // MULTI_RANGE compiles to a SINGLE quoted group with all number patterns.
      // Format: "prefix0 numRegex0.*prefix1 numRegex1.*...suffix"
      //
      // This is the correct approach for dual-number mods (e.g., "От X до Y урона")
      // because both numbers must match in the SAME block — unlike AND-ing two
      // separate quoted groups which can match different blocks.
      //
      // Each slot is compiled independently:
      // - Both min and max (narrow range): enumerated range regex
      // - Only min: ≥min regex (generateNumberRegex)
      // - Only max: ≤max regex (generateMaxNumberRegex)

      const parts: string[] = [];

      for (const slot of ast.slots) {
        if (slot.min === undefined && slot.max === undefined) continue;

        // Determine round10 for this slot
        const isEnumerated = slot.min !== undefined && slot.max !== undefined;
        const useRound10 = isEnumerated ? false : (ast.exact === true ? false : round10);

        let numRegex: string;
        if (isEnumerated) {
          const enumResult = generateEnumeratedRangeRegex(slot.min!, slot.max!);
          if (!enumResult) continue;
          numRegex = stripRedundantParens(enumResult);
        } else if (slot.min !== undefined) {
          const result = generateNumberRegex(slot.min.toString(), useRound10);
          if (!result) continue;
          numRegex = stripRedundantParens(result);
        } else {
          // slot.max !== undefined
          const result = generateMaxNumberRegex(slot.max!.toString(), useRound10);
          if (!result) continue;
          numRegex = stripRedundantParens(result);
        }

        // iter 201: per-slot end anchor («[(%]» — the rolled affix always
        // renders as «value(min-max)»). The anchor goes INSIDE each
        // alternative of an alternation group: the in-game engine does not
        // backtrack inside (A|B|C), so an anchor placed AFTER the group
        // would fail the whole group whenever a shorter alternative
        // partially matches a longer roll. With the anchor inside, each
        // alternative is atomic and the alternation itself resolves.
        if (slot.anchorEnd) {
          const alts = splitTopLevelAlternatives(numRegex);
          numRegex = alts
            ? `(${alts.map(a => `${a}${slot.anchorEnd}`).join('|')})`
            : `${numRegex}${slot.anchorEnd}`;
        }

        // Add prefix + number pattern
        // For slot 0: "prefix0 numRegex0"
        // For slot N>0: ".* prefixN numRegexN" (bridge from previous number)
        if (slot.prefix) {
          if (parts.length === 0) {
            parts.push(`${slot.prefix} ${numRegex}`);
          } else {
            parts.push(`${slot.prefix} ${numRegex}`);
          }
        } else {
          parts.push(numRegex);
        }
      }

      if (parts.length === 0) return '';

      // Compile the suffix
      const compiledSuffix = ast.suffix
        ? (ast.suffix.includes('|') ? `(${ast.suffix})` : ast.suffix)
        : '';

      // Combine: "part0.*part1.*...suffix"
      // Between consecutive parts, use .* to bridge across any intermediate text
      // (including range notation like "(6—10)" that might appear between numbers)
      let result = parts[0];
      for (let i = 1; i < parts.length; i++) {
        result += `.*${parts[i]}`;
      }
      if (compiledSuffix) {
        result += `.*${compiledSuffix}`;
      }

      return result;
    }
  }
}

export function compile(ast: ASTNode, options: CompileOptions = {}): string {
  // Normalize: expand RANGE(min, max) into AND(RANGE(min), RANGE(undefined, max))
  // and flatten nested ANDs
  const normalized = normalizeAst(ast);
  const inner = compileInner(normalized, options);
  if (!inner) return '';
  // AND already handles quoting each child; other types need outer quotes
  if (normalized.type === 'AND') return inner;
  // MIXED_OR is treated identically to OR — outer quotes wrap the `|`-joined
  // alternatives into a single quoted group: `"alt1|alt2|alt3"`.
  if (normalized.type === 'MIXED_OR') return `"${inner}"`;
  return `"${inner}"`;
}
