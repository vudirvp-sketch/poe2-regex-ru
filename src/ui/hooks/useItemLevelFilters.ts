/**
 * useItemLevelFilters — iter 189 shared hook for the item-level «Предмет»
 * block (item level ≥ + required character level ≥; min-only by design —
 * see item-level-conditions.ts «WHY MIN-ONLY»).
 *
 * Encapsulates the whole page-wiring pattern that WaystonePage established
 * in iter 184, so ring / amulet / belt / vendor pages don't have to copy it:
 *
 *   const useStore = useFilterStore('ring');
 *   const itemLevelFilters = useItemLevelFilters(useStore);
 *   ...
 *   useCategoryPage({ categoryId: 'ring', filterStore: useStore,
 *                     extraAstNodes: itemLevelFilters.nodes });
 *   ...
 *   <CategoryControlPanel extraControls={<ItemParamsControl {...itemLevelFilters} />} />
 *
 * What it does (per WaystonePage's iter 184 comments):
 * - lazy-inits local state from the URL-restored filterStore extraState
 *   (so shared links / reloads keep the fields);
 * - writes state back to extraState on every change AND calls syncToUrl()
 *   directly (iter 184 pitfall: useCategoryPage's own URL-sync effect only
 *   re-runs on ITS deps — changing ONLY an item-level condition changed no
 *   dep, so syncToUrl never fired and the state was lost on reload);
 * - builds the extraAstNodes array (reversed RANGE nodes — see
 *   item-level-conditions.ts).
 */
import { useState, useMemo, useEffect, useRef } from 'react';
import { syncToUrl } from '@store/url-sync';
import type { FilterStoreHook } from '@ui/hooks/useCategoryPage';
import type { ASTNode } from '@shared/types';
import {
  buildItemLevelNode,
  buildCharLevelNode,
  parseItemLevelInput,
  parseCharLevelInput,
  ITEM_LEVEL_MAX,
  CHAR_LEVEL_MAX,
} from '@ui/components/item-level-conditions';

/** extraState keys — stable per category, serialized into the share URL. */
const K_ILVL = 'itemLevelMin';
const K_REQ = 'charLevelMin';

function readNumberState(store: FilterStoreHook, key: string, lo: number, hi: number): number | null {
  const v = store.getState().getExtraState(key);
  return typeof v === 'number' && v >= lo && v <= hi ? v : null;
}

export interface ItemLevelFilters {
  itemLevelMin: number | null;
  charLevelMin: number | null;
  setItemLevelMin: (v: number | null) => void;
  setCharLevelMin: (v: number | null) => void;
  /** AND-composed extra AST nodes (0–2). Pass to useCategoryPage. */
  nodes: ASTNode[];
}

export function useItemLevelFilters(storeHook: FilterStoreHook): ItemLevelFilters {
  const [itemLevelMin, setItemLevelMinState] = useState<number | null>(() =>
    readNumberState(storeHook, K_ILVL, 1, ITEM_LEVEL_MAX));
  const [charLevelMin, setCharLevelMinState] = useState<number | null>(() =>
    readNumberState(storeHook, K_REQ, 1, CHAR_LEVEL_MAX));

  // Inputs parse + clamp through the shared helpers (NaN/empty → null).
  const setItemLevelMin = (v: number | null) =>
    setItemLevelMinState(v === null ? null : parseItemLevelInput(String(v)));
  const setCharLevelMin = (v: number | null) =>
    setCharLevelMinState(v === null ? null : parseCharLevelInput(String(v)));

  // AST nodes: item-level RANGE + char-level RANGE (undefined → skipped).
  const nodes = useMemo<ASTNode[]>(() => {
    const result: ASTNode[] = [];
    const ilvlNode = buildItemLevelNode(itemLevelMin);
    if (ilvlNode) result.push(ilvlNode);
    const charNode = buildCharLevelNode(charLevelMin);
    if (charNode) result.push(charNode);
    return result;
  }, [itemLevelMin, charLevelMin]);

  // One-way write-back: local state → extraState + URL (WaystonePage iter 184
  // pattern — see file header for why syncToUrl is called manually here).
  const syncReadyRef = useRef(false);
  useEffect(() => {
    if (!syncReadyRef.current) {
      syncReadyRef.current = true;
      return;
    }
    storeHook.getState().setExtraState(K_ILVL, itemLevelMin);
    storeHook.getState().setExtraState(K_REQ, charLevelMin);
    syncToUrl(storeHook.getState());
  }, [itemLevelMin, charLevelMin, storeHook]);

  return {
    itemLevelMin, charLevelMin,
    setItemLevelMin, setCharLevelMin,
    nodes,
  };
}
