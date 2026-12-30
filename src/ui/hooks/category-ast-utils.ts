/**
 * category-ast-utils — Pure helpers for building AST from filter selections.
 *
 * Extracted from useCategoryPage.ts (iter 78, Bug #8 Phase 1) to reduce the
 * hook file size and isolate the AST construction logic from React state.
 *
 * All functions in this file are PURE (no React, no side effects) and can be
 * unit-tested in isolation. They are re-exported from useCategoryPage.ts for
 * backward compatibility with existing tests and imports.
 *
 * Key exports:
 *   - buildAstFromSelections: Main entry — converts selected tokens + filter
 *     state into an ASTNode tree (handles ranged/non-ranged, want/exclude,
 *     AND/OR family logic, multi-slot range groups, suppressed excludes).
 *   - pushLiteralsWithFamilyLogic: Family-grouping helper for literal nodes.
 *   - applyRuntimeYofication: Post-compile yofication with char budget check.
 *   - buildMixedAstFromSelections (iter 158): MIXED-mode builder — produces
 *     `"MUST1" "MUST2" "OPT1|OPT2"` AST with KI#45/KI#46 mitigations.
 *   - truncateMixedOrLiterals (iter 158): KI#46 mitigation helper — shortens
 *     LITERAL values in MIXED_OR children to fit the 250-char budget.
 */
import type { GameToken, ASTNode, Locale, SearchLogic, MixedOrOptions } from '@shared/types';
import type { TokenRangeOverride, SlotRangeOverride } from '@store/filter-store';
import { and, or, mixedOr, exclude, literal, range, multiRange } from '@core/ast';
import { MAX_ENUMERATE_RANGE } from '@core/number-regex';
import { applyYofication } from '@strategies/locale';

// ─── Effective range computation ───

// ─── Slot position mapping (iter 201) ───

/**
 * Map each entry of token.ranges to its SLOT index — the position of the
 * placeholder among ALL placeholders of the template (both `#` values and
 * `##` ranges), left to right.
 *
 * iter 201 FIX (mixed-token slot alignment): before, slot k was simply the
 * k-th `##` (`ranges[k]` ↔ chip input k). For a mixed template like
 * «Добавляет от # до ## урона …» the only `##` (the roll) sits at the SECOND
 * placeholder, but was force-mapped to slot 0 («1е»). Consequences (found on a
 * real stash pool, in-game 2026-12-30): a «1е» family filter AND-ed a
 * semantically wrong «до ≥N» group (the mixed member's roll) onto the
 * dual-## members, and «2е» filters never covered the mixed member at all.
 * With position-based slots the mixed token's roll maps to «2е», dual-##
 * tokens keep slots 0/1 unchanged, and values-only (# only) tokens keep the
 * old all-placeholder indexing.
 */
export function rangeSlotIndices(token: GameToken, locale: Locale): number[] {
  const template = token.rawTextTemplate[locale];
  const n = token.ranges.length;
  if (!template) return Array.from({ length: n }, (_, i) => i);
  const result: number[] = [];
  let pos = 0;
  for (const m of template.matchAll(/#+/g)) {
    if (m[0].length >= 2) result.push(pos); // this ## is a range slot at position pos
    pos++;
  }
  // ETL anomaly (fewer ## than ranges): fall back to identity mapping
  while (result.length < n) result.push(result.length);
  return result.slice(0, n);
}

/**
 * The ranges entry [lo, hi] of a token that lives at the given SLOT index
 * (position-based, see rangeSlotIndices), or undefined when this token has no
 * range at that slot (e.g. a mixed «от # до ##» token has no slot-0 range).
 */
export function rangeForSlot(token: GameToken, locale: Locale, slotIndex: number): number[] | undefined {
  const k = rangeSlotIndices(token, locale).indexOf(slotIndex);
  return k === -1 ? undefined : token.ranges[k];
}

/**
 * Get effective min/max for a token: per-token override > global fallback.
 * For multi-placeholder tokens (hasMultiPlaceholder), uses filterSlotIndex
 * from the per-token override to select the correct range slot.
 *
 * When slotOverrides is set, returns the override for each slot independently.
 * Callers should check hasSlotOverrides first and use getEffectiveRangePerSlot instead.
 */
export function getEffectiveRange(
  token: GameToken,
  globalMin: number | null,
  globalMax: number | null,
  perTokenRanges: Record<string, TokenRangeOverride>
): { min: number | null; max: number | null; filterSlotIndex: number } {
  const override = perTokenRanges[token.id];
  const filterSlotIndex = override?.filterSlotIndex ?? 0;

  if (override) {
    return {
      min: override.min ?? globalMin,
      max: override.max ?? globalMax,
      filterSlotIndex,
    };
  }
  return { min: globalMin, max: globalMax, filterSlotIndex: 0 };
}

/**
 * Get effective range for each slot in a multi-placeholder token.
 * Returns an array of { slotIndex, min, max } for each slot that has a range override.
 * Falls back to single-slot mode when slotOverrides is not set.
 *
 * iter 201: slot indices are POSITION-based (see rangeSlotIndices) — a mixed
 * «от # до ##» token's only range maps to slot 1 («2е»), and it reports NO
 * slot-0 range, so a slot-0 (global or «1е» chip) filter does not constrain it.
 */
export function getEffectiveRangePerSlot(
  token: GameToken,
  globalMin: number | null,
  globalMax: number | null,
  perTokenRanges: Record<string, TokenRangeOverride>,
  locale: Locale = 'ru'
): Array<{ slotIndex: number; min: number | null; max: number | null }> {
  const override = perTokenRanges[token.id];

  if (!override?.slotOverrides || Object.keys(override.slotOverrides).length === 0) {
    // Fallback to single-slot mode
    const effective = getEffectiveRange(token, globalMin, globalMax, perTokenRanges);
    if (effective.min === null && effective.max === null) return [];
    // iter 201: the fallback slot must be a slot THIS token actually has a
    // range at — a mixed «от # до ##» token has no slot-0 range, so a global
    // (slot-0) min/max must not constrain it (it becomes an unconstrained
    // literal via the orphaned-ranged-token path instead). Values-only
    // tokens (no ranges at all) keep the old forced-override behavior.
    if (token.ranges.length > 0 && rangeForSlot(token, locale, effective.filterSlotIndex) === undefined) return [];
    return [{ slotIndex: effective.filterSlotIndex, min: effective.min, max: effective.max }];
  }

  // Dual-slot mode: return overrides for each slot
  const result: Array<{ slotIndex: number; min: number | null; max: number | null }> = [];
  const slotPositions = rangeSlotIndices(token, locale);
  const slotCount = token.ranges.length;

  for (let i = 0; i < slotCount; i++) {
    const slotIndex = slotPositions[i] ?? i;
    const slotOverride: SlotRangeOverride = override.slotOverrides[slotIndex] ?? {};
    const slotMin = slotOverride.min ?? (slotIndex === (override.filterSlotIndex ?? 0) ? override.min : null) ?? globalMin;
    const slotMax = slotOverride.max ?? (slotIndex === (override.filterSlotIndex ?? 0) ? override.max : null) ?? globalMax;
    if (slotMin !== null || slotMax !== null) {
      result.push({ slotIndex, min: slotMin, max: slotMax });
    }
  }

  return result;
}

// ─── Prefix extraction ───

/**
 * Get the regex prefix for a specific placeholder slot in a multi-placeholder token.
 *
 * For slot 0: returns the existing token.regexPrefix (text before first ##).
 * When regexPrefix is empty and the template has text before ## (middle-number
 * patterns, types 3/9), extracts a runtime prefix from rawTextTemplate.
 *
 * For slot N>0: extracts the text between placeholder N-1 and N from rawTextTemplate,
 *   trimmed to the last 2-3 words.
 *
 * Middle-number support: "Монстры с ##% шансом..." → prefix="Монстры с"
 * This anchors the number within the block, reducing range notation FP.
 *
 * Example: "От ## до ## урона от молнии"
 *   slot 0 → "От" (text before first ##)
 *   slot 1 → "до" (text between first and second ##)
 *
 * Example: "##% повышение брони, ##% увеличение урона от атак"
 *   slot 0 → "" (nothing before first ##)
 *   slot 1 → "повышение брони" (text between first and second ##)
 */
export function getPrefixForSlot(
  token: GameToken,
  locale: Locale,
  filterSlotIndex: number
): string {
  // Slot 0: use the precomputed prefix first
  if (filterSlotIndex === 0) {
    const precomputed = token.regexPrefix[locale] ?? '';
    if (precomputed) return precomputed;
  }

  // Middle-number pattern (types 3 and 9): if regexPrefix is empty but the
  // template has text BEFORE the first ##, extract it as a runtime prefix.
  // This provides additional anchoring for range notation FP prevention:
  // "prefix N.*suffix" is more specific than "N.*suffix".
  // E.g. "Монстры с ##% шансом..." → prefix="Монстры с"
  const template = token.rawTextTemplate[locale];
  if (!template) return '';

  // If template starts with ## or [+-]##, number is at position 0 → no prefix
  if (/^[+-]?#+/.test(template)) return '';

  // iter 200 FIX (mixed fixed+ranged tokens): `ranges[k]` aligns with the
  // k-th RANGED placeholder (##) — a fixed value is a single `#` and is NOT
  // a range slot. «Добавляет от # до ## урона от холода к атакам» has its
  // only range at the SECOND placeholder; the old code anchored the text
  // before the FIRST placeholder («Добавляет от»), pointing the number
  // filter at the FIXED 1 instead of the roll → numeric filters never
  // matched. Walk all placeholders and anchor on the k-th ##: the prefix
  // is the text between the PREVIOUS placeholder (of any kind) and it.
  //
  // iter 201 REFINEMENT (position-based slots, see rangeSlotIndices): slot k
  // is the k-th placeholder of ANY kind when no ## follows, and the ## AT
  // POSITION k otherwise — for dual-## templates this is identical to the
  // iter-200 k-th-## indexing, but the mixed «от # до ##» template now
  // resolves its roll to slot 1 («2е»), consistent with the effective-slot
  // mapping. A values-only template (# only, numeric filter forced via a
  // per-token override) keeps the old all-placeholder indexing.
  const placeholders = [...template.matchAll(/#+/g)];
  const target = placeholders[filterSlotIndex];
  if (!target) return '';
  // The slot points at a FIXED value placeholder of a mixed template — not a
  // ranged slot, no number prefix (never requested after the iter 201
  // effective-slot mapping; kept as a guard).
  if (target[0].length < 2 && placeholders.some(m => m[0].length >= 2)) return '';

  const targetIndex = target.index ?? 0;
  const prev = [...placeholders].reverse().find(m => (m.index ?? 0) + m[0].length <= targetIndex);
  const prevEnd = prev ? (prev.index ?? 0) + prev[0].length : 0;

  let prefix = template.substring(prevEnd, targetIndex).trim();

  // iter 200 FIX (middle-number colon FN): keep a trailing colon of the
  // pre-number text — «Значимые пассивные умения в радиусе также дают: ##%…»
  // or with a sign «…дают: +##% к сопротивлению огню». The compiled form is
  // `PREFIX [sign]NUM…` and the in-game line has «дают: 2(2-3)%» /
  // «дают: +6(5-7)%». Dropping the colon (the generic trailing-punctuation
  // strip below) would demand «дают 2» — never matches → numeric filters
  // highlighted nothing.
  const hasColonTail = /:\s*[+-]?$/.test(prefix);

  // Remove trailing non-letter characters (like '+', '(', etc.)
  prefix = prefix.replace(/[^a-zA-Zа-яА-ЯёЁ]+$/, '');

  // If the prefix is too short (< 2 chars), it's not useful for anchoring
  if (prefix.length < 2) return '';

  // Take the last 2-3 words for a short prefix
  const words = prefix.split(/\s+/);
  if (words.length > 3) {
    prefix = words.slice(-3).join(' ');
    if (prefix.length > 25) {
      const twoWords = words.slice(-2).join(' ');
      if (twoWords.length >= 2) prefix = twoWords;
    }
  }

  return hasColonTail ? `${prefix}:` : prefix;
}

/**
 * Detect the sign prefix (+/-) before the number placeholder in a token's template.
 *
 * Scans the rawTextTemplate for the first ## placeholder and checks if it's
 * immediately preceded by '+' or '-'. Returns:
 * - '+' if template has +## (e.g. "+##% к сопротивлению молнии")
 * - '-' if template has -## (e.g. "-##% максимум сопротивлений")
 * - undefined if no sign before ## (e.g. "##% увеличение урона")
 *
 * The sign is detected from the character immediately before the first ##.
 * This handles all positions: start (+##%), middle ("текст: +##%"), end ("текст +##").
 */
export function getSignPrefix(
  token: GameToken,
  locale: Locale,
  filterSlotIndex = 0
): '+' | '-' | undefined {
  const template = token.rawTextTemplate[locale];
  if (!template) return undefined;

  // iter 201: position-aware — the sign of the placeholder AT this slot
  // (slot = position among all placeholders, see rangeSlotIndices). The sign
  // of ANOTHER slot's placeholder can no longer leak into this one (iter 200
  // indexed the k-th SIGNED ##, which mis-assigned signs in templates where
  // an unsigned ## precedes a signed one).
  let slot = -1;
  for (const m of template.matchAll(/#+/g)) {
    slot++;
    if (slot !== filterSlotIndex) continue;
    const idx = m.index ?? 0;
    if (idx === 0) return undefined;
    const prev = template[idx - 1];
    return prev === '+' ? '+' : prev === '-' ? '-' : undefined;
  }

  return undefined;
}

// ─── Literal node construction ───

/**
 * Build a literal AST node for a token, wrapping with context/exclude as needed.
 * Shared by non-ranged and orphaned ranged token handling.
 * @param isExcluded - Whether this token is in the per-mod "exclude" set
 * @param suppressedExcludes - Exclude patterns to suppress because they conflict
 *   with other selected tokens (e.g., " интел" should be suppressed when
 *   "к интеллекту" is also selected). These patterns are removed from the
 *   regexExclude list to prevent the EXCLUDE node from blocking items that
 *   the user explicitly wants.
 */
export function buildLiteralNode(
  token: GameToken,
  locale: Locale,
  isExcluded: boolean,
  suppressedExcludes?: Set<string>
): ASTNode {
  const baseLiteral = literal(token.regex[locale], token.id);

  // If this token is excluded by user, no need for FP-prevention wrapping
  if (isExcluded) return baseLiteral;

  // If this token has a prefix context, wrap in AND with context LITERAL:
  // AND(LITERAL(context), LITERAL(regex)) compiles to "context" "regex"
  const prefixContext = token.regexPrefixContext?.[locale];
  const contextNode = prefixContext
    ? and(literal(prefixContext), baseLiteral)
    : baseLiteral;

  // If this token has exclusion patterns, wrap in AND with EXCLUDE nodes
  // Filter out suppressed excludes that conflict with other selected tokens
  const excludes = token.regexExclude?.[locale];
  const filteredExcludes = excludes?.filter(e => !suppressedExcludes?.has(e)) ?? [];
  if (filteredExcludes.length > 0) {
    if (filteredExcludes.length === 1) {
      return and(contextNode, exclude(literal(filteredExcludes[0])));
    } else {
      const excludeOrNode = exclude(or(...filteredExcludes.map(pattern => literal(pattern))));
      return and(contextNode, excludeOrNode);
    }
  }
  return contextNode;
}

/**
 * Push literal nodes into andChildren/orChildren respecting AND/OR family logic.
 *
 * - isExcluded: all nodes go into EXCLUDE(OR(...))
 * - OR mode: all nodes go into orChildren (single OR group)
 * - AND mode: group by familyKey, OR within family, AND across families.
 *   Same-family tokens (different tiers) → OR (any tier matches).
 *   Different-family tokens → AND (all selected mods must be present).
 *
 * @param tokens - Tokens corresponding 1:1 to nodes (for familyKey lookup)
 * @param nodes  - AST nodes corresponding 1:1 to tokens
 * @param isExcluded - Whether these tokens are in the "exclude" set
 */
export function pushLiteralsWithFamilyLogic(
  tokens: GameToken[],
  nodes: ASTNode[],
  locale: Locale,
  searchLogic: SearchLogic,
  isExcluded: boolean,
  andChildren: ASTNode[],
  orChildren: ASTNode[]
): void {
  if (nodes.length === 0) return;

  if (isExcluded) {
    andChildren.push(exclude(or(...nodes)));
    return;
  }

  if (searchLogic === 'or') {
    orChildren.push(...nodes);
    return;
  }

  // AND mode: group by familyKey, OR within family, AND across families
  const familyGroups = new Map<string, ASTNode[]>();
  for (let i = 0; i < nodes.length; i++) {
    const family = tokens[i].familyKey[locale];
    if (!familyGroups.has(family)) {
      familyGroups.set(family, []);
    }
    familyGroups.get(family)!.push(nodes[i]);
  }

  for (const [, familyNodes] of familyGroups) {
    if (familyNodes.length === 1) {
      andChildren.push(familyNodes[0]);
    } else {
      // Same family, different tiers → OR (any tier matches)
      andChildren.push(or(...familyNodes));
    }
  }
}

/**
 * Compute exclude patterns that should be suppressed because they conflict
 * with other selected "want" tokens.
 *
 * When a token has regexExclude patterns (e.g., "к ловкости" excludes " интел"
 * to prevent matching items with "к интеллекту"), those excludes become wrong
 * if the user also selected the conflicting token. In OR mode, the exclude
 * would block items the user explicitly wants. In AND mode, the exclude would
 * prevent matching items that have both attributes.
 *
 * This function checks each exclude pattern against the rawText and regex
 * of all other selected want tokens. If a pattern is a substring of any
 * other token's text, it is added to the suppressed set.
 */
export function computeSuppressedExcludes(
  wantTokens: GameToken[],
  locale: Locale
): Set<string> {
  const suppressed = new Set<string>();

  for (let i = 0; i < wantTokens.length; i++) {
    const excludes = wantTokens[i].regexExclude?.[locale];
    if (!excludes || excludes.length === 0) continue;

    for (const pattern of excludes) {
      // Check if this exclude pattern matches any OTHER want token's text
      for (let j = 0; j < wantTokens.length; j++) {
        if (i === j) continue;
        const otherRegex = wantTokens[j].regex[locale] ?? '';
        const otherRawText = wantTokens[j].rawText[locale] ?? '';
        if (otherRegex.includes(pattern) || otherRawText.includes(pattern)) {
          suppressed.add(pattern);
          break; // No need to check more tokens for this pattern
        }
      }
    }
  }

  return suppressed;
}

// ─── Main AST builder ───

/**
 * Build an AST from the user's filter selections.
 *
 * Logic:
 * - Tokens in selectedIds but NOT in excludedIds → "want" mods (LITERAL/OR/AND groups)
 * - Tokens in excludedIds → EXCLUDE(OR group) (unwanted mods)
 * - Ranged tokens with min/max set → RANGE(min, max, suffix)
 *   (compiler normalizes RANGE(min,max) into AND(RANGE(min), RANGE(undefined,max)))
 * - AND mode: group by familyKey, OR within family, AND across families.
 *   Same-family tokens (different tiers) → OR (any tier matches).
 *   Different-family tokens → AND (all selected mods must be present).
 * - OR mode: all tokens go into one OR group (any mod matches).
 * - All combined with AND
 */
export function buildAstFromSelections(
  selectedTokens: GameToken[],
  excludedIds: Set<string>,
  minValue: number | null,
  maxValue: number | null,
  _round10: boolean,
  locale: Locale,
  perTokenRanges: Record<string, TokenRangeOverride>,
  searchLogic: SearchLogic = 'and',
  thresholdEnabled: boolean = false
): ASTNode | null {
  if (selectedTokens.length === 0) return null;

  // Compute suppressed excludes: patterns that conflict with other selected want tokens.
  // This prevents exclude patterns from blocking items the user explicitly wants.
  const allWantTokens = selectedTokens.filter(t => !excludedIds.has(t.id));
  const suppressedExcludes = computeSuppressedExcludes(allWantTokens, locale);

  // Separate tokens into: ranged (have numeric ranges/values) and non-ranged
  // Also separate by exclude status (per-mod want/exclude)
  const rangedTokens: GameToken[] = [];
  const nonRangedTokens: GameToken[] = [];

  for (const token of selectedTokens) {
    if ((token.ranges.length > 0 || token.values.length > 0) && token.regex[locale]) {
      rangedTokens.push(token);
    } else {
      nonRangedTokens.push(token);
    }
  }

  const andChildren: ASTNode[] = [];
  const orChildren: ASTNode[] = []; // For OR logic: all items go into one OR group
  const excludedRangeChildren: ASTNode[] = []; // For excluded ranged tokens: wrapped in EXCLUDE(OR) at the end

  // ─── iter 201 FIX (mixed values-only + ranged families) ───
  // Propagate perTokenRanges across family groups BEFORE the literal path:
  // FilterChip stores range overrides only on the first ranged member of a
  // family group; other members with the same familyKey need the same
  // override (hoisted here from the ranged block below so the literal path
  // can see which families carry an ACTIVE numeric filter).
  const propagatedRanges: Record<string, TokenRangeOverride> = { ...perTokenRanges };
  {
    const familyGroups = new Map<string, GameToken[]>();
    for (const token of rangedTokens) {
      const family = token.familyKey[locale];
      if (!familyGroups.has(family)) familyGroups.set(family, []);
      familyGroups.get(family)!.push(token);
    }
    for (const [, members] of familyGroups) {
      const overrideMember = members.find(t => perTokenRanges[t.id]);
      if (overrideMember) {
        const override = perTokenRanges[overrideMember.id];
        for (const member of members) {
          if (!propagatedRanges[member.id]) {
            propagatedRanges[member.id] = override;
          }
        }
      }
    }
  }

  // Families whose ranged members carry an active numeric filter. Their
  // values-only members (fixed-value tiers, e.g. relic «Боссы наносят
  // уменьшенный на 5% урон» inside a family whose other tiers are ranged
  // (7—6)/(10—8)) must NOT contribute their value-pinned literal: the
  // literal is AND-ed as a MUST, contains the fixed number («…на 5») and
  // can never match another tier's roll — a hard FN on the whole family
  // (found on a real Tapestry relic pool 2026-12-30; the pattern also
  // exists pre-iter-201 in two tablet families). The numeric filter can
  // not express «fixed 5 satisfies ≥4», so the fixed tier is dropped
  // whenever the family filter is active — documented, slight undermatch
  // for min ≤ fixed-value cases. Excluded members keep their literals.
  const filteredFamilyKeys = new Set<string>();
  if (minValue !== null || maxValue !== null || Object.keys(perTokenRanges).length > 0) {
    for (const token of rangedTokens) {
      const key = `${token.familyKey[locale]}::${token.affix}`;
      if (filteredFamilyKeys.has(key)) continue;
      const slots = getEffectiveRangePerSlot(token, minValue, maxValue, propagatedRanges, locale);
      if (slots.some(s => (s.min !== null && s.min > 0) || (s.max !== null && s.max > 0))) {
        filteredFamilyKeys.add(key);
      }
    }
  }

  // Handle non-ranged tokens — split by exclude status
  if (nonRangedTokens.length > 0) {
    const isDroppedValuesOnly = (t: GameToken) =>
      t.ranges.length === 0
      && filteredFamilyKeys.has(`${t.familyKey[locale]}::${t.affix}`);
    const wantTokens = nonRangedTokens.filter(t => !excludedIds.has(t.id) && !isDroppedValuesOnly(t));
    const exclTokens = nonRangedTokens.filter(t => excludedIds.has(t.id));

    if (wantTokens.length > 0) {
      const literals = wantTokens.map(t => buildLiteralNode(t, locale, false, suppressedExcludes));
      pushLiteralsWithFamilyLogic(wantTokens, literals, locale, searchLogic, false, andChildren, orChildren);
    }
    if (exclTokens.length > 0) {
      const literals = exclTokens.map(t => buildLiteralNode(t, locale, true));
      pushLiteralsWithFamilyLogic(exclTokens, literals, locale, searchLogic, true, andChildren, orChildren);
    }
  }

  // Handle ranged tokens with per-token or global numeric ranges
  if (rangedTokens.length > 0) {
    // iter 201: propagatedRanges is hoisted above the literal path (see the
    // mixed values-only + ranged families fix) — reuse it here.
    // Determine if ANY token has an effective min/max (including slot overrides)
    const tokensWithSlots = rangedTokens.map(token => ({
      token,
      slots: getEffectiveRangePerSlot(token, minValue, maxValue, propagatedRanges, locale),
    }));

    const anyHasRange = tokensWithSlots.some(
      ({ slots }) => slots.some(s => (s.min !== null && s.min > 0) || (s.max !== null && s.max > 0))
    );

    if (anyHasRange) {
      // Track which tokens are handled by range groups (have effective min/max)
      const handledTokenIds = new Set<string>();

      // Group ranged tokens by (prefix, min, max, exact, slotIndex, isExcluded)
      // — NOT by suffix.
      //
      // iter 188 (AND/OR ranged fix): the group key additionally includes the
      // token's familyKey in "want" groups when searchLogic is NOT 'or'.
      // Why: the old key merged tokens from DIFFERENT mod families that happen
      // to share the same numeric range into a single RANGE node with
      // OR-joined suffixes — hard-coding OR semantics and making the AND mode
      // toggle produce byte-identical regex ("AND silently degraded to OR").
      // With familyKey in the key, AND mode keeps one RANGE group per mod
      // family (same-family tiers still merge — OR within family), which are
      // then AND-joined as separate quoted groups, matching the semantics of
      // the literal path (pushLiteralsWithFamilyLogic):
      //   AND across families, OR within a family.
      // OR mode and excluded tokens intentionally keep the old merge: a single
      // OR group is exactly what those states mean.
      const rangeGroups = new Map<string, {
        suffixes: string[];
        prefix: string;
        min: number | undefined;
        max: number | undefined;
        exact: boolean;
        slotIndex: number;
        tokens: GameToken[];
        isExcluded: boolean;
        signPrefix: '+' | '-' | undefined;
      }>();
      // ═══════════════════════════════════════════════════
      // MULTI_RANGE: Dual-number mods with 2+ filtered slots
      // ═══════════════════════════════════════════════════
      // For dual-number mods (e.g., "Добавляет от X до Y физического урона к атакам"),
      // when the user sets filters on BOTH slots, we create a single MULTI_RANGE node
      // that compiles to ONE quoted group: "Добавляет от ([6-9]|\d{2,}).*до (1[2-9]|\d{3,}).*урона к атакам"
      //
      // This is more reliable than AND-ing two separate quoted groups because:
      // 1. Both numbers must match in the SAME block (no cross-block matching)
      // 2. The regex is shorter (one group vs two)
      // 3. No risk of each quoted group matching a different mod line
      //
      // We also fix broken suffixes from ETL: some multi-placeholder tokens have
      // suffixes containing range notation like "4—20) физического урона к атакам".
      // We detect and repair these by extracting the suffix from the template instead.
      const multiRangeTokens = new Set<string>(); // token IDs handled by MULTI_RANGE

      // Group multi-slot tokens by (suffix, slot0_data, slot1_data, exact, isExcluded)
      // This allows merging tokens with the same combined pattern
      const multiRangeGroups = new Map<string, {
        suffix: string;
        slots: Array<{ min?: number; max?: number; prefix: string; slotIndex: number; anchorEnd?: string }>;
        exact: boolean;
        isExcluded: boolean;
        tokens: GameToken[];
      }>();

      for (const { token, slots } of tokensWithSlots) {
        if (!token.hasMultiPlaceholder) continue;
        if (slots.length < 2) continue; // Need 2+ slots for MULTI_RANGE

        const isExcluded = excludedIds.has(token.id);
        const isPerToken = !!propagatedRanges[token.id];

        // Repair broken suffix: if suffix contains ')' or '—', it's from ETL bug
        // Extract clean suffix from the template instead
        let suffix = token.regex[locale];
        if (suffix.includes(')') || suffix.includes('—')) {
          const template = token.rawTextTemplate[locale];
          const parts = template.split(/#+/);
          const lastPart = parts[parts.length - 1].replace(/^[^a-zA-Zа-яА-ЯёЁ]*/, '').trim();
          if (lastPart && !lastPart.includes(')') && !lastPart.includes('—')) {
            suffix = lastPart;
          }
        }

        // Build slot data for MULTI_RANGE
        const multiSlots: Array<{ min?: number; max?: number; prefix: string; slotIndex: number; anchorEnd?: string }> = [];
        for (const slot of slots) {
          const hasMin = slot.min !== null && slot.min > 0;
          const hasMax = slot.max !== null && slot.max > 0;
          if (!hasMin && !hasMax) continue;

          const prefix = getPrefixForSlot(token, locale, slot.slotIndex);
          multiSlots.push({
            min: hasMin ? slot.min! : undefined,
            max: hasMax ? slot.max! : undefined,
            prefix,
            slotIndex: slot.slotIndex,
          });
        }

        if (multiSlots.length < 2) continue; // Still need 2+ effective slots

        // Group key: combine suffix + slot data for merging.
        // iter 188: in AND mode, "want" groups additionally split by familyKey
        // so dual-number mods from different families stay separate AND-joined
        // quoted groups (consistent with the single-slot RANGE path above).
        // In practice the suffix is already part of the key, so this only
        // matters for the exotic case of identical suffixes across families.
        const mrFamilyScope = searchLogic !== 'or' && !isExcluded ? token.familyKey[locale] : '';
        const slotKey = multiSlots.map(s => `s${s.slotIndex}::${s.prefix}::${s.min ?? ''}::${s.max ?? ''}`).join('||');
        const groupKey = `${suffix}::${slotKey}::${isPerToken}::${isExcluded ? 'excl' : 'want'}::fam${mrFamilyScope}`;

        const existing = multiRangeGroups.get(groupKey);
        if (existing) {
          existing.tokens.push(token);
        } else {
          multiRangeGroups.set(groupKey, {
            suffix,
            slots: multiSlots,
            exact: isPerToken,
            isExcluded,
            tokens: [token],
          });
        }

        multiRangeTokens.add(token.id);
      }

      // Create MULTI_RANGE nodes
      for (const [, group] of multiRangeGroups) {
        // iter 201 FIX (max-side hardening, MULTI_RANGE branch): apply the
        // same enumMin clamp as the RANGE path below to every max-only slot —
        // enumerate from the family's minimum roll instead of 0, so the
        // alternation has no bare single-digit alternative that FP-matches a
        // longer roll's leading digit (in-game verified FP class, RU client
        // tests №10/№11 2026-12-30; chip path confirmed in-game 30.12.2026).
        // Every slot with a max (clamped max-only OR user min+max) whose
        // family roll is integral also gets the per-slot «[(%]» end anchor —
        // the rolled affix always renders «value(min-max)», so a shorter
        // alternative can no longer FP-match a longer roll's leading digits
        // inside the dual-number chain.
        for (const ms of group.slots) {
          if (ms.max === undefined) continue;
          let familyMin: number | null = null;
          for (const t of group.tokens) {
            const r = rangeForSlot(t, locale, ms.slotIndex);
            if (!r || r.length !== 2 || !Number.isInteger(r[0]) || !Number.isInteger(r[1])) {
              familyMin = null;
              break;
            }
            const lo = Math.min(r[0], r[1]);
            familyMin = familyMin === null ? lo : Math.min(familyMin, lo);
          }
          if (familyMin === null) continue;
          ms.anchorEnd = '[(%]';
          if (ms.min === undefined) {
            const enumMin = Math.min(familyMin, ms.max);
            if (ms.max - enumMin + 1 <= MAX_ENUMERATE_RANGE) {
              ms.min = enumMin;
            }
          }
        }

        const mrNode = multiRange(group.slots, group.suffix, group.exact || undefined, thresholdEnabled || undefined);

        // Wrap with prefix context and exclude nodes (same as RANGE)
        let nodeWithExcludes: ASTNode = mrNode;
        if (!group.isExcluded) {
          const contexts = [...new Set(
            group.tokens.map(t => t.regexPrefixContext?.[locale] ?? '').filter(c => c.length > 0)
          )];
          if (contexts.length === 1) {
            nodeWithExcludes = and(literal(contexts[0]), nodeWithExcludes);
          }

          const allExcludes: string[] = [];
          for (const token of group.tokens) {
            const excludes = token.regexExclude?.[locale];
            if (excludes) {
              for (const pattern of excludes) {
                if (!allExcludes.includes(pattern) && !suppressedExcludes.has(pattern)) {
                  allExcludes.push(pattern);
                }
              }
            }
          }
          if (allExcludes.length > 0) {
            if (allExcludes.length === 1) {
              nodeWithExcludes = and(mrNode, exclude(literal(allExcludes[0])));
            } else {
              const excludeOrNode = exclude(or(...allExcludes.map(pattern => literal(pattern))));
              nodeWithExcludes = and(mrNode, excludeOrNode);
            }
          }
        }

        if (group.isExcluded) {
          excludedRangeChildren.push(nodeWithExcludes);
        } else if (searchLogic === 'or') {
          orChildren.push(nodeWithExcludes);
        } else {
          andChildren.push(nodeWithExcludes);
        }
      }

      // ═══════════════════════════════════════════════════
      // RANGE: Single-slot and single-placeholder tokens
      // ═══════════════════════════════════════════════════
      // For tokens with only ONE filtered slot (including multi-placeholder tokens
      // where only one slot has a filter), use the existing RANGE node approach.

      for (const { token, slots } of tokensWithSlots) {
        // Skip tokens already handled by MULTI_RANGE
        if (multiRangeTokens.has(token.id)) {
          handledTokenIds.add(token.id);
          continue;
        }

        const suffix = token.regex[locale];
        const isPerToken = !!propagatedRanges[token.id];
        const isExcluded = excludedIds.has(token.id);

        let tokenHasEffectiveSlot = false;
        for (const slot of slots) {
          const hasMin = slot.min !== null && slot.min > 0;
          const hasMax = slot.max !== null && slot.max > 0;
          if (!hasMin && !hasMax) continue;

          tokenHasEffectiveSlot = true;
          const prefix = getPrefixForSlot(token, locale, slot.slotIndex);

          // Detect sign prefix from rawTextTemplate: +## or -## before the
          // slot's own ranged placeholder (iter 200: slot-aware)
          const signPrefix = getSignPrefix(token, locale, slot.slotIndex);

          // Group by (prefix, min, max, exact, slotIndex, isExcluded, signPrefix)
          // — NOT by suffix. In AND mode, "want" groups additionally split by
          // familyKey (see the rangeGroups declaration comment above).
          const familyScope = searchLogic !== 'or' && !isExcluded ? token.familyKey[locale] : '';
          const groupKey = `${prefix}::${hasMin ? slot.min : ''}::${hasMax ? slot.max : ''}::${isPerToken}::slot${slot.slotIndex}::${isExcluded ? 'excl' : 'want'}::sign${signPrefix ?? ''}::fam${familyScope}`;

          const existing = rangeGroups.get(groupKey);
          if (existing) {
            existing.tokens.push(token);
            // Add suffix if not already in the group
            if (!existing.suffixes.includes(suffix)) {
              existing.suffixes.push(suffix);
            }
          } else {
            rangeGroups.set(groupKey, {
              suffixes: [suffix],
              prefix: prefix,
              min: hasMin ? slot.min! : undefined,
              max: hasMax ? slot.max! : undefined,
              exact: isPerToken,
              slotIndex: slot.slotIndex,
              tokens: [token],
              isExcluded,
              signPrefix,
            });
          }
        }
        if (tokenHasEffectiveSlot) {
          handledTokenIds.add(token.id);
        }
      }

      // For each unique (prefix, min, max, exact, isExcluded) group, create a RANGE node
      // with OR-joined suffixes if multiple unique suffixes exist
      for (const [, group] of rangeGroups) {
        // Join multiple suffixes with | — compiler will wrap in () when needed
        const suffixStr = group.suffixes.length > 1
          ? group.suffixes.join('|')
          : group.suffixes[0];

        // Determine anchorStart: true when rawTextTemplate starts with ## or [+-]##
        // With signPrefix, the number is still at position 0 — just with a sign before it
        const numberAtStart = group.tokens.some(t => {
          const template = t.rawTextTemplate[locale];
          return template && /^[+-]?##/.test(template);
        });

        const isImplicit = group.tokens.some(t => t.affix === 'implicit');

        const numberAtEnd = !numberAtStart && group.tokens.some(t => {
          const template = t.rawTextTemplate[locale];
          return template && /##\s*$/.test(template);
        });

        // iter 199 FIX (in-game verified 2026-12-30, audit §12): middle-number
        // tokens whose ETL regex lives in the PRE-number text — the template's
        // post-number text does NOT contain it (e.g. «Меткость монстров
        // повышена на ##%», regex «меткость монстров повышена на»). The normal
        // form `PREFIX NUM.*SUFFIX` requires the phrase TWICE → never matches
        // (FN on any min/max). Compile such groups as reversed — `SUFFIX.*NUM` —
        // with the end anchor `[(%]`: the RU client renders a rolled mod as
        // «value(min-max)» («47(40-50)%»), so the rolled value is followed by
        // `(`; the anchor also blocks FP from the range digits. `[(%]` verified
        // in-game 2026-12-30 (tests №14/№15).
        const suffixLivesInPreNumber = !numberAtStart && !numberAtEnd && !isImplicit
          && group.suffixes.every(suffix => {
            const suffixLower = suffix.toLowerCase();
            return group.tokens.some(t => {
              const template = t.rawTextTemplate[locale];
              if (!template) return false;
              const firstHash = template.indexOf('#');
              if (firstHash <= 0) return false;
              const lastHash = template.lastIndexOf('#');
              const pre = template.substring(0, firstHash).toLowerCase();
              const post = template.substring(lastHash + 1).toLowerCase();
              return !post.includes(suffixLower) && pre.includes(suffixLower);
            });
          });
        const isReversed = isImplicit || numberAtEnd || suffixLivesInPreNumber;

        // iter 125 FIX: extend anchorEnd detection to reversed implicits
        // ending in `##%` (e.g., "Редкость предметов: +##%"). Previously only
        // `##%` at START of template was detected (numberFollowedByPercent).
        // For reversed implicits ending in `##%`, adding `%` as endAnchor:
        //   1. Anchors each Path-D alternative to `%` (FP prevention)
        //   2. Prevents matching numbers in range notation (no `%` after them)
        // Example: `едкость.*\+2[5-9]%` is more precise than `едкость.*\+2[5-9]`.
        const numberFollowedByPercent = group.tokens.some(t => {
          const template = t.rawTextTemplate[locale];
          return template && /^[+]?##%/.test(template);
        });
        const numberEndsWithPercent = group.tokens.some(t => {
          const template = t.rawTextTemplate[locale];
          return template && /[+-]?##%\s*$/.test(template);
        });
        // iter 201: `let` — the max-only clamp below may upgrade the anchor
        // to '[(%]' (see the iter 201 note there).
        let anchorEndValue = suffixLivesInPreNumber
          ? '[(%]'
          : (!numberAtStart && (numberFollowedByPercent || (isReversed && numberEndsWithPercent))) ? '%' : undefined;

        const colonAnchor = !isImplicit && isReversed && !anchorEndValue && group.tokens.some(t => {
          const template = t.rawTextTemplate[locale];
          return template && /:\s*##\s*$/.test(template);
        });

        // iter 199 (F-12 companion fix): for these reversed groups the ETL regex
        // is the pre-number text and may END with the sign itself («Приспешники
        // имеют +»). Keep it out of the suffix — the compiler emits the sign
        // before the number pattern, so `SUFFIX.*\+NUM` must not demand a second
        // «+» that the item line doesn't have.
        let effectiveSuffix = suffixStr;
        if (suffixLivesInPreNumber) {
          effectiveSuffix = suffixStr
            .split('|')
            .map(part => part.replace(/[+\s]+$/, '').trim())
            .filter(part => part.length > 0)
            .join('|');
        }

        // iter 200 FIX (colon-reversed FN): the colonAnchor path makes the
        // compiler emit `: ` between `.*` and the number pattern. When the ETL
        // suffix itself ends with a colon («святой воды в начале испытания:»),
        // the compiled form would demand TWO colons —
        // `…испытания:.*: 30` — which the in-game line
        // «Дарует святой воды в начале испытания: 35(30-39)» never has →
        // numeric filters matched nothing. Strip the trailing colon from every
        // suffix alternative (the `: ` anchor re-supplies it exactly once).
        if (colonAnchor) {
          effectiveSuffix = effectiveSuffix
            .split('|')
            .map(part => part.replace(/[:\s]+$/, '').trim())
            .filter(part => part.length > 0)
            .join('|');
        }

        // iter 199 FIX (in-game verified 2026-12-30 — tests «№12»/«№13» on a real
        // tablet), extended in iter 200: a max-only pattern like
        // `^([0-9]|[1-2][0-9]|30).*suffix` wrongly highlights 2-digit rolls
        // («39(30-40)% …») because the single-digit alternative `[0-9]` matches
        // the leading digit of the roll. The same FP exists in every other
        // anchor shape — middle-number («Монстры наносят ([0-9]|10).*от огня»),
        // F-12-reversed («…ворения.*[0-9][(%]») and colon-reversed
        // («…испытания.*: [0-9]»). When only max is set and every token's own
        // affix range in this slot is integral, the enumeration starts at the
        // family's minimum roll instead of 0 — the exact enumeration has no
        // bare single-digit alternative. A max below the family minimum
        // enumerates just `max` itself (matches nothing — semantically right:
        // no item of this family can satisfy «≤ max»).
        // iter 200: `anchorEndValue === '%'`-anchored groups are excluded —
        // the `%` after the number already blocks every FP source (nothing else
        // in «35(30-40)%» precedes a `%` except the roll). Implicit groups keep
        // their own form. Fractional rolls and enumerations wider than
        // MAX_ENUMERATE_RANGE fall back to the compact `generateMaxNumberRegex`.
        //
        // iter 201 FIX (chip path): the clamp previously required
        // `!group.exact` — a value typed into the per-mod chip input sets a
        // per-token override (exact=true), so the clamp silently skipped it
        // and «до N» via a chip kept the bare-`[0-9]` FP (confirmed in-game
        // 2026-12-30: «до 22» highlighted a 23 roll). exact only disables
        // round10 rounding and is no reason to skip the clamp; the chip path
        // now compiles byte-identically to the global min/max path.
        if (group.max !== undefined && group.min === undefined
            && !group.isExcluded && !isImplicit
            && anchorEndValue !== '%') {
          let familyMin: number | null = null;
          for (const t of group.tokens) {
            const slot = rangeForSlot(t, locale, group.slotIndex);
            if (!slot || slot.length !== 2
                || !Number.isInteger(slot[0]) || !Number.isInteger(slot[1])) {
              familyMin = null;
              break;
            }
            const lo = Math.min(slot[0], slot[1]);
            familyMin = familyMin === null ? lo : Math.min(familyMin, lo);
          }
          if (familyMin !== null) {
            const enumMin = Math.min(familyMin, group.max);
            if (group.max - enumMin + 1 <= MAX_ENUMERATE_RANGE) {
              group.min = enumMin;
            }
            // iter 201: the rolled affix always renders as «value(min-max)» —
            // anchor the max-only number to `[(%]` so a shorter alternative
            // (single-digit in a merged family like ring «до N», or a 2-digit
            // alternative against a 3-digit roll) can no longer FP-match the
            // roll's leading digits. `[(%]` is the in-game verified form
            // (RU client tests №14/№15 2026-12-30). Set whenever familyMin is
            // integral (even when the enumeration is too wide to clamp), so
            // the compact ≤N fallback is hardened too.
            anchorEndValue = '[(%]';
          }
        }

        const rangeNode = range(group.min, group.max, effectiveSuffix, group.prefix || undefined, group.exact || undefined, isReversed ? false : (numberAtStart || undefined), anchorEndValue, isReversed || undefined, colonAnchor || undefined, thresholdEnabled || undefined, group.signPrefix);

        // Wrap RANGE with prefix context and exclude nodes
        let nodeWithExcludes: ASTNode = rangeNode;
        if (!group.isExcluded) {
          // Add prefix context if available (only when all tokens share the same context)
          const contexts = [...new Set(
            group.tokens.map(t => t.regexPrefixContext?.[locale] ?? '').filter(c => c.length > 0)
          )];
          if (contexts.length === 1) {
            nodeWithExcludes = and(literal(contexts[0]), nodeWithExcludes);
          }

          // Collect unique exclude patterns from all tokens in this range group
          // Filter out suppressed excludes that conflict with other selected tokens
          const allExcludes: string[] = [];
          for (const token of group.tokens) {
            const excludes = token.regexExclude?.[locale];
            if (excludes) {
              for (const pattern of excludes) {
                if (!allExcludes.includes(pattern) && !suppressedExcludes.has(pattern)) {
                  allExcludes.push(pattern);
                }
              }
            }
          }
          if (allExcludes.length > 0) {
            if (allExcludes.length === 1) {
              nodeWithExcludes = and(rangeNode, exclude(literal(allExcludes[0])));
            } else {
              const excludeOrNode = exclude(or(...allExcludes.map(pattern => literal(pattern))));
              nodeWithExcludes = and(rangeNode, excludeOrNode);
            }
          }
        }
        // When isExcluded: nodeWithExcludes stays as raw rangeNode.
        // It will be collected into orChildren and wrapped in EXCLUDE(OR) at the end.

        if (group.isExcluded) {
          excludedRangeChildren.push(nodeWithExcludes);
        } else if (searchLogic === 'or') {
          orChildren.push(nodeWithExcludes);
        } else {
          andChildren.push(nodeWithExcludes);
        }
      }

      // Handle orphaned ranged tokens (have ranges but no effective min/max).
      // These tokens are not covered by any range group — treat as LITERAL suffix.
      // iter 201: values-only members (ranges=[], values≠[]) of a family whose
      // ranged members carry an active filter are DROPPED, not literalized —
      // their ETL regex pins the fixed value («…уменьшенный на 5») and a MUST
      // literal like that can never match another tier's roll (hard FN).
      const orphanedTokens = rangedTokens.filter(t => !handledTokenIds.has(t.id));
      if (orphanedTokens.length > 0) {
        const wantOrphans = orphanedTokens.filter(t =>
          !excludedIds.has(t.id)
          && !(t.ranges.length === 0 && filteredFamilyKeys.has(`${t.familyKey[locale]}::${t.affix}`))
        );
        const exclOrphans = orphanedTokens.filter(t => excludedIds.has(t.id));

        if (wantOrphans.length > 0) {
          const uniqueSuffixOrphans = [...new Map(wantOrphans.map(t => [t.regex[locale], t])).values()];
          const orphanLiterals = uniqueSuffixOrphans.map(t => buildLiteralNode(t, locale, false, suppressedExcludes));
          pushLiteralsWithFamilyLogic(uniqueSuffixOrphans, orphanLiterals, locale, searchLogic, false, andChildren, orChildren);
        }
        if (exclOrphans.length > 0) {
          const uniqueSuffixOrphans = [...new Map(exclOrphans.map(t => [t.regex[locale], t])).values()];
          const orphanLiterals = uniqueSuffixOrphans.map(t => buildLiteralNode(t, locale, true));
          pushLiteralsWithFamilyLogic(uniqueSuffixOrphans, orphanLiterals, locale, searchLogic, true, andChildren, orChildren);
        }
      }
    } else {
      // No effective min/max: just use the family suffix regex as LITERAL
      const wantRanged = rangedTokens.filter(t => !excludedIds.has(t.id));
      const exclRanged = rangedTokens.filter(t => excludedIds.has(t.id));

      if (wantRanged.length > 0) {
        const uniqueSuffixTokens = [...new Map(wantRanged.map(t => [t.regex[locale], t])).values()];
        const literals = uniqueSuffixTokens.map(t => buildLiteralNode(t, locale, false, suppressedExcludes));
        pushLiteralsWithFamilyLogic(uniqueSuffixTokens, literals, locale, searchLogic, false, andChildren, orChildren);
      }
      if (exclRanged.length > 0) {
        const uniqueSuffixTokens = [...new Map(exclRanged.map(t => [t.regex[locale], t])).values()];
        const literals = uniqueSuffixTokens.map(t => buildLiteralNode(t, locale, true));
        pushLiteralsWithFamilyLogic(uniqueSuffixTokens, literals, locale, searchLogic, true, andChildren, orChildren);
      }
    }
  }

  // Combine orChildren into andChildren
  if (orChildren.length > 0) {
    if (searchLogic === 'or') {
      // OR mode: all selected mods go into a single OR group
      if (orChildren.length === 1) {
        andChildren.push(orChildren[0]);
      } else {
        andChildren.push(or(...orChildren));
      }
    } else {
      // AND mode: orChildren should have been pushed to andChildren individually,
      // but if any ended up here, handle them
      for (const child of orChildren) {
        andChildren.push(child);
      }
    }
  }

  // Wrap excluded ranged tokens in EXCLUDE(OR(...))
  if (excludedRangeChildren.length > 0) {
    const excludedOrNode = excludedRangeChildren.length === 1
      ? excludedRangeChildren[0]
      : or(...excludedRangeChildren);
    andChildren.push(exclude(excludedOrNode));
  }

  if (andChildren.length === 0) return null;
  if (andChildren.length === 1) return andChildren[0];
  return and(...andChildren);
}

// ─── Runtime yofication ───

/**
 * Apply yofication to the compiled regex string.
 * Checks character budget and applies [её] replacements where allowed.
 *
 * IMPORTANT: After optimizer Phase 2, the original token.regex[locale] may not
 * appear verbatim in the compiled regex (e.g., if the optimizer replaced multiple
 * tokens with a shared substring from the optimization table). In that case,
 * yofication silently skips those tokens — this is correct behavior because:
 * 1. The optimization table entries don't track yofication positions
 * 2. The game treats 'е' and 'ё' as equivalent in search, so yofication is
 *    a "nice to have" that improves matching accuracy but is not required
 * 3. Silently skipping is safer than applying yofication at wrong positions
 *
 * To improve robustness, this function tries to find token regexes in the
 * compiled string using both exact match and substring fallback.
 */
export function applyRuntimeYofication(
  regex: string,
  tokens: GameToken[],
  locale: Locale
): string {
  // Collect all yofication positions from selected tokens
  // that appear in the regex string
  const allPositions: number[] = [];

  for (const token of tokens) {
    if (!token.hasYofication || token.yoficationPositions.length === 0) continue;

    const tokenRegex = token.regex[locale];
    if (!tokenRegex) continue;

    // Find occurrences of the token regex in the compiled regex
    // Try exact match first, then try progressively shorter substrings
    // (in case the optimizer modified the token regex)
    const candidates = [tokenRegex];
    // If token regex has spaces or special chars, try shorter suffixes
    if (tokenRegex.length > 5) {
      // Try last N chars (most likely to be unique suffix)
      for (let len = Math.min(tokenRegex.length - 1, 8); len >= 4; len--) {
        candidates.push(tokenRegex.slice(-len));
      }
    }

    for (const candidate of candidates) {
      let searchFrom = 0;
      while (true) {
        const idx = regex.indexOf(candidate, searchFrom);
        if (idx === -1) break;

        // Map yofication positions from token regex to compiled regex positions
        // Only apply positions that fall within the matched candidate range
        const offsetInToken = tokenRegex.length - candidate.length;
        for (const pos of token.yoficationPositions) {
          // Adjust position relative to the candidate substring
          const adjustedPos = pos - offsetInToken;
          if (adjustedPos >= 0 && adjustedPos < candidate.length) {
            const mappedPos = idx + adjustedPos;
            // Check that the character at this position is 'е' or 'ё'
            const ch = regex[mappedPos];
            if (ch === 'е' || ch === 'ё' || ch === 'Е' || ch === 'Ё') {
              if (!allPositions.includes(mappedPos)) {
                allPositions.push(mappedPos);
              }
            }
          }
        }

        searchFrom = idx + 1;
      }
    }
  }

  if (allPositions.length === 0) return regex;

  // Sort positions in ascending order
  allPositions.sort((a, b) => a - b);

  // Apply yofication with character budget check
  const MAX_CHARS = 250;
  const canAfford = (extraChars: number) => (regex.length + extraChars) <= MAX_CHARS;

  return applyYofication(regex, allPositions, canAfford);
}

// ─── iter 158: MIXED-mode AST builder + truncation helper ─────────────────────
//
// MIXED mode = verified combined AND+OR pattern (iter 157, KI#44 closed):
//   `"MUST1" "MUST2" "OPT1|OPT2|OPT3"`
//
// In-game-verified rules baked into the builder:
//  - MUST tokens → each becomes its own quoted group (AND across blocks)
//  - OPT tokens → all collected into a single MIXED_OR quoted group
//  - Multiple OPT groups supported (T6): `"MUST" "OPT1|OPT2" "OPT3|OPT4"`
//    — caller splits optTokens into groups before calling, OR builds multiple
//    MIXED_OR nodes and ANDs them together (this builder takes a single
//    optTokens array; for multiple groups, call it once per group and AND
//    the results manually).
//  - Excluded tokens → `!` item-wide negation (T7): `"!BAD" "MUST" "OPT1|OPT2"`
//  - Ranged OPT tokens → reuse reversed-RANGE logic from MUST path (T9 reversed)
//  - KI#45 mitigation: MIXED_OR is built with `anchorFirstAltOnly: true`,
//    so the compiler strips `^` from non-first alternatives.
//  - KI#46 mitigation: caller can run `truncateMixedOrLiterals` after building
//    if the compiled regex exceeds the 250-char limit.

/**
 * KI#46 mitigation: shorten LITERAL values inside MIXED_OR children.
 *
 * Walks the AST, finds MIXED_OR nodes, and for each LITERAL child, truncates
 * `value` to at most `maxLen` chars. Preserves the start of the string (the
 * most distinctive part of Russian mod names — verified in-game T8).
 *
 * Truncation strategy:
 *  - If value.length ≤ maxLen → unchanged.
 *  - Otherwise → keep first `maxLen` chars. No ellipsis (game doesn't accept
 *    Unicode escapes for `…`, and `...` wastes 3 chars).
 *
 * Non-LITERAL children (RANGE, MULTI_RANGE, AND, OR, EXCLUDE) are left
 * untouched — they cannot be safely shortened without breaking semantics.
 *
 * The function is PURE: returns a new AST, does not mutate the input.
 *
 * @param ast - The AST to transform (typically the output of buildMixedAstFromSelections)
 * @param maxLen - Max chars per LITERAL value (default 12 — covers most Russian
 *                mod-family stems like «сопротивлен», «к критичес», «пробивает»)
 * @returns New AST with truncated LITERAL values in MIXED_OR nodes
 */
export function truncateMixedOrLiterals(ast: ASTNode, maxLen: number = 12): ASTNode {
  function walk(node: ASTNode): ASTNode {
    switch (node.type) {
      case 'AND': {
        return { ...node, children: node.children.map(walk) };
      }
      case 'OR': {
        return { ...node, children: node.children.map(walk) };
      }
      case 'MIXED_OR': {
        const newChildren = node.children.map(child => {
          if (child.type === 'LITERAL' && child.value.length > maxLen) {
            const truncated: ASTNode = {
              type: 'LITERAL',
              value: child.value.slice(0, maxLen),
              ...(child.tokenId ? { tokenId: child.tokenId } : {}),
            };
            return truncated;
          }
          return walk(child);
        });
        if (node.options) {
          return { type: 'MIXED_OR', children: newChildren, options: node.options };
        }
        return { type: 'MIXED_OR', children: newChildren };
      }
      case 'EXCLUDE': {
        return { ...node, child: walk(node.child) };
      }
      case 'LITERAL':
      case 'RANGE':
      case 'MULTI_RANGE':
        return node;
    }
  }
  return walk(ast);
}

/**
 * Build an AST for MIXED mode (iter 158).
 *
 * Output shape (verified in-game iter 157, KI#44 closed):
 *   `"MUST1" "MUST2" "OPT1|OPT2|OPT3"`
 *   `"!BAD" "MUST1" "OPT1|OPT2"`       (with excluded tokens)
 *   `"MUST1" "MUST2" "10.*suffix|20.*suffix"`  (with ranged OPT tokens)
 *
 * Differences from `buildAstFromSelections`:
 *  - MUST tokens go into the AND-context as separate quoted groups (NOT into
 *    an OR group based on family logic — MIXED mode treats each MUST as a
 *    strict requirement, even if they're the same family at different tiers).
 *  - OPT tokens all go into a single MIXED_OR quoted group with
 *    `anchorFirstAltOnly: true` (KI#45 mitigation).
 *  - Ranged OPT tokens reuse the same reversed-RANGE logic as MUST tokens
 *    (T9 reversed): the compiler handles reversed RANGE inside MIXED_OR
 *    identically to OR (since MIXED_OR is OR + post-process).
 *  - Excluded tokens → `!BAD` item-wide negation as the FIRST AND child
 *    (T7 verified).
 *
 * @param mustTokens - Tokens that MUST appear on the item (each becomes its
 *                    own quoted group, AND across blocks).
 * @param optTokens  - Tokens where at least one must appear (collected into
 *                    a single MIXED_OR quoted group). Family-grouping inside
 *                    OPT is the caller's responsibility — typically the user
 *                    explicitly picks one or two OPT alternatives per family.
 * @param excludedIds - Set of token IDs that should be excluded via `!`.
 *                     These tokens are NOT emitted as MUST or OPT — they
 *                     become `!BAD` instead. May include IDs whose tokens
 *                     are passed via `excludeTokens` (pure-exclude path,
 *                     iter 162 KI#49 fix) or are also in mustTokens/optTokens.
 * @param minValue - Global min for ranged tokens (null = no min).
 * @param maxValue - Global max for ranged tokens (null = no max).
 * @param _round10 - Round10 flag (currently unused, kept for API symmetry).
 * @param locale   - Locale ('ru').
 * @param perTokenRanges - Per-token range overrides (same format as
 *                        buildAstFromSelections).
 * @param thresholdEnabled - When true with both min+max, compile RANGE as
 *                          ≥min only (shorter regex, drops max constraint).
 * @param excludeTokens - iter 162 (KI#49): tokens that are in `excludedIds`
 *                        but NOT in `mustTokens`/`optTokens` (pure-exclude
 *                        selections). Before iter 162, `excludedTokens`
 *                        was computed by filtering must/opt against
 *                        excludedIds — so a pure-exclude token (only in
 *                        excludedIds) was silently dropped from `!BAD`.
 *                        Defaults to `[]` for backward compatibility with
 *                        existing tests that include BAD tokens inside
 *                        mustTokens/optTokens (legacy workaround).
 * @returns ASTNode (AND root with [excludes?, ...musts, MIXED_OR]) or null
 *          if both mustTokens and optTokens are empty after exclude filtering.
 */
export function buildMixedAstFromSelections(
  mustTokens: GameToken[],
  optTokens: GameToken[],
  excludedIds: Set<string>,
  minValue: number | null,
  maxValue: number | null,
  _round10: boolean,
  locale: Locale,
  perTokenRanges: Record<string, TokenRangeOverride>,
  thresholdEnabled: boolean = false,
  excludeTokens: GameToken[] = []
): ASTNode | null {
  // Filter out excluded tokens from MUST/OPT — they go into the !BAD group.
  const mustWant = mustTokens.filter(t => !excludedIds.has(t.id));
  const optWant = optTokens.filter(t => !excludedIds.has(t.id));
  // iter 162 (KI#49): combine three sources of excluded tokens, deduped by ID:
  //   1. Tokens in mustTokens that are also in excludedIds (legacy path —
  //      tests that include BAD in mustTokens still work).
  //   2. Tokens in optTokens that are also in excludedIds (legacy path).
  //   3. Tokens passed explicitly via excludeTokens (pure-exclude path —
  //      the real call site in useRegexBuilder uses this for tokens that are
  //      ONLY in excludedIds, never in mustTokens/optTokens).
  // Before iter 162, source (3) was missing — pure-exclude selections were
  // silently dropped from the `!BAD` block, breaking T3 of the MIXED test plan.
  const seenExcludeIds = new Set<string>();
  const excludedTokens: GameToken[] = [];
  for (const t of [
    ...mustTokens.filter(t => excludedIds.has(t.id)),
    ...optTokens.filter(t => excludedIds.has(t.id)),
    ...excludeTokens,
  ]) {
    if (!seenExcludeIds.has(t.id)) {
      seenExcludeIds.add(t.id);
      excludedTokens.push(t);
    }
  }

  if (mustWant.length === 0 && optWant.length === 0 && excludedTokens.length === 0) {
    return null;
  }

  // Note: we delegate to buildAstFromSelections for both MUST and OPT paths,
  // which computes its own suppressedExcludes from its own selectedTokens.
  // This means cross-suppression (a MUST token's regexExclude being suppressed
  // because it matches an OPT token's text) is NOT applied — a known limitation
  // of this builder. For the common case (MUST and OPT are from different
  // families), this is fine; the edge case is documented as KI#47.
  const andChildren: ASTNode[] = [];

  // 1. Excluded tokens → "!BAD1|BAD2" as the FIRST AND child (T7 verified).
  //    All excluded tokens share a single quoted negation group.
  if (excludedTokens.length > 0) {
    const exclLiterals = excludedTokens.map(t => buildLiteralNode(t, locale, true));
    if (exclLiterals.length === 1) {
      andChildren.push(exclude(exclLiterals[0]));
    } else {
      // Wrap multiple excludes in EXCLUDE(OR(...)) — compiles to "!A|B|C".
      andChildren.push(exclude(or(...exclLiterals)));
    }
  }

  // 2. MUST tokens — each becomes its own quoted group (AND across blocks).
  //    Family-grouping is NOT applied in MIXED mode: each MUST is a strict
  //    requirement, even if it's the same family at a different tier.
  //    Ranged MUST tokens reuse the same logic as buildAstFromSelections
  //    (reversed RANGE, MULTI_RANGE for dual-slot, prefix context, excludes).
  //    To keep this builder simple and avoid duplicating the ~300-line range
  //    grouping logic, we delegate MUST ranged tokens to buildAstFromSelections
  //    with searchLogic='and' and extract the resulting children.
  if (mustWant.length > 0) {
    const mustAst = buildAstFromSelections(
      mustWant,
      new Set<string>(),  // No excludes here — handled separately above
      minValue,
      maxValue,
      _round10,
      locale,
      perTokenRanges,
      'and',  // AND mode — each MUST is a strict requirement
      thresholdEnabled
    );
    if (mustAst) {
      // Flatten the AND root into individual children (each becomes a quoted
      // group when compiled by the parent AND context).
      if (mustAst.type === 'AND') {
        andChildren.push(...mustAst.children);
      } else {
        andChildren.push(mustAst);
      }
    }
  }

  // 3. OPT tokens — collected into a single MIXED_OR with anchorFirstAltOnly.
  //    For ranged OPT tokens, we use the same buildAstFromSelections logic
  //    (searchLogic='or') to get the reversed-RANGE behavior, then unwrap
  //    the OR node and re-wrap as MIXED_OR.
  if (optWant.length > 0) {
    const optAst = buildAstFromSelections(
      optWant,
      new Set<string>(),
      minValue,
      maxValue,
      _round10,
      locale,
      perTokenRanges,
      'or',  // OR mode — all OPT alts in a single quoted group
      thresholdEnabled
    );
    if (optAst) {
      // optAst is typically OR([...]) — unwrap and re-wrap as MIXED_OR.
      // If it's a single LITERAL/RANGE (only one OPT token), still wrap.
      let optChildren: ASTNode[];
      if (optAst.type === 'OR') {
        optChildren = optAst.children;
      } else {
        optChildren = [optAst];
      }
      const mixedOrOptions: MixedOrOptions = { anchorFirstAltOnly: true };
      andChildren.push(mixedOr(optChildren, mixedOrOptions));
    }
  }

  if (andChildren.length === 0) return null;
  if (andChildren.length === 1) return andChildren[0];
  return and(...andChildren);
}
