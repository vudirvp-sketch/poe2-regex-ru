/**
 * usePriceFilter — iter 191 shared hook for the «Цена» block.
 *
 * Same page-wiring contract as useItemLevelFilters (iter 189):
 *
 *   const useStore = useFilterStore('tablet');
 *   const priceFilter = usePriceFilter(useStore);
 *   ...
 *   useCategoryPage({ categoryId: 'tablet', filterStore: useStore,
 *                     extraAstNodes: [...priceFilter.nodes, ...otherNodes] });
 *   ...
 *   <PriceControl {...priceFilter} />
 *
 * What it does (the iter 184/189 write-back pattern):
 * - lazy-inits local state from the URL-restored filterStore extraState
 *   (shared links / reloads keep the fields);
 * - writes state back to extraState AND calls syncToUrl() manually
 *   (iter 184 pitfall — useCategoryPage's URL-sync effect only re-runs on
 *   its own deps, so a price-only change must sync explicitly);
 * - builds the extraAstNodes array (see price-conditions.ts for the regex).
 *
 * Scope: every category tab EXCEPT timeless-jewel (atlas search bar, not
 * the item search) and vendor (no trade note on vendor goods).
 */
import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { syncToUrl } from '@store/url-sync';
import type { FilterStoreHook } from '@ui/hooks/useCategoryPage';
import type { ASTNode } from '@shared/types';
import {
  buildPriceNode,
  parsePriceMaxInput,
  PRICE_CURRENCIES,
  PRICE_MAX_INPUT,
  type PriceCurrency,
} from '@ui/components/price-conditions';

/** extraState keys — stable per category, serialized into the share URL. */
const K_CURRENCIES = 'priceCurrencies';
const K_MAX = 'priceMax';

/** Currency display order (first = the league's usual trade currency). */
export const CURRENCY_LABELS: Record<PriceCurrency, string> = {
  exalted: 'Экз.',
  chaos: 'Хаос',
  divine: 'Бож.',
};

/** Read the URL-restored currency set from the store's extraState. */
function readCurrencies(storeHook: FilterStoreHook): Set<PriceCurrency> {
  const v = storeHook.getState().getExtraState(K_CURRENCIES);
  if (Array.isArray(v)) {
    const valid = v.filter((c): c is PriceCurrency =>
      (PRICE_CURRENCIES as readonly string[]).includes(c));
    return new Set(valid);
  }
  return new Set();
}

/** Read the URL-restored max price from the store's extraState. */
function readMaxPrice(storeHook: FilterStoreHook): number | null {
  const v = storeHook.getState().getExtraState(K_MAX);
  return typeof v === 'number' && v >= 1 && v <= PRICE_MAX_INPUT ? v : null;
}

export interface PriceFilter {
  currencies: Set<PriceCurrency>;
  maxPrice: number | null;
  toggleCurrency: (c: PriceCurrency) => void;
  setMaxPrice: (v: number | null) => void;
  /** AND-composed extra AST node (0–1). Pass to useCategoryPage. */
  nodes: ASTNode[];
}

export function usePriceFilter(storeHook: FilterStoreHook): PriceFilter {
  const [currencies, setCurrencies] = useState<Set<PriceCurrency>>(() =>
    readCurrencies(storeHook));
  const [maxPrice, setMaxPriceState] = useState<number | null>(() =>
    readMaxPrice(storeHook));

  const toggleCurrency = useCallback((c: PriceCurrency) => {
    setCurrencies(prev => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c); else next.add(c);
      return next;
    });
  }, []);

  // Inputs parse + clamp through the shared helper (NaN/empty → null).
  const setMaxPrice = useCallback((v: number | null) => {
    setMaxPriceState(v === null ? null : parsePriceMaxInput(String(v)));
  }, []);

  // AST nodes (undefined → empty array — no condition).
  const nodes = useMemo<ASTNode[]>(() => {
    const node = buildPriceNode([...currencies], maxPrice);
    return node ? [node] : [];
  }, [currencies, maxPrice]);

  // One-way write-back: local state → extraState + URL (iter 184 pattern —
  // see useItemLevelFilters for why syncToUrl is called manually).
  const syncReadyRef = useRef(false);
  useEffect(() => {
    if (!syncReadyRef.current) {
      syncReadyRef.current = true;
      return;
    }
    storeHook.getState().setExtraState(K_CURRENCIES, [...currencies]);
    storeHook.getState().setExtraState(K_MAX, maxPrice);
    syncToUrl(storeHook.getState());
  }, [currencies, maxPrice, storeHook]);

  return { currencies, maxPrice, toggleCurrency, setMaxPrice, nodes };
}
