/**
 * TabletPage — Category page for Tablets (Плитки Предтеч).
 *
 * Layout v4 (iter 59): Uses <CategoryLayout> with mobileBar slot —
 * 2-column desktop (controls + ModList on left, sticky RegexOutput + status +
 * ProfilePanel on right), 1-column mobile (status + sidebar below ModList,
 * RegexOutput in sticky bottom-bar via <MobileRegexBar>).
 *
 * Tablet-specific features:
 * - Type filter: full 8-type set (iter 192) — Ритуал / Разлом / Экспедиция /
 *   Делириум / Ваал / Бездна / Заражение / Смотритель (as extra AST nodes,
 *   each matching the tablet kind's implicit line)
 * - Rarity filter: Обычный / Волшебный / Редкий
 * - Uses remaining: numeric input → RANGE node
 *
 * Grouping: groupMode="tablet-type-subblocks" classifies mods by their content
 * type (Ritual, Breach/Разлом, Delirium, Vaal, Expedition, Abyss/Бездна,
 * Irradiated, or Generic) within each prefix/suffix column, using text-based
 * heuristics.
 */
import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useCategoryPage, useFilterStore } from '@ui/hooks/useCategoryPage';
import { ModList } from '@ui/components/ModList';
import { CategoryControlPanel } from '@ui/components/CategoryControlPanel';
import { RegexOutput } from '@ui/components/RegexOutput';
import { ProfilePanel } from '@ui/components/ProfilePanel';
import { PageStateWrapper } from '@ui/components/PageStateWrapper';
import { CategoryLayout } from '@ui/layout/CategoryLayout';
import { StatusPanel } from '@ui/components/StatusPanel';
import { SelectedBasket } from '@ui/components/SelectedBasket';
import { countUniqueFamilyKeys } from '@shared/family-grouper';
// iter 139 (KI#20): favorites now via FavoritesIndicator badge (page header),
// not a separate left-panel chip list (was noise per user feedback).
// Component file kept for backward compat.
// iter 140 (KI#24): FavoritesIndicator added — compact `★ N` badge in the
// page header (next to mod count).
import { FavoritesIndicator } from '@ui/components/FavoritesIndicator';
import { IconLegend } from '@ui/components/IconLegend';
import { MobileRegexBar } from '@ui/components/MobileRegexBar';
import { t } from '@shared/i18n';
import { literal, or, range } from '@core/ast';
import type { ASTNode } from '@shared/types';
// iter 189: shared panel primitives — unified chip toggles + number inputs.
import { ToggleChip, PanelNumberInput, PriceControl } from '@ui/components/panel-controls';
// iter 191: «Цена» block — trade-note price filter (currency + ≤ max).
import { usePriceFilter } from '@ui/hooks/usePriceFilter';

/**
 * Tablet type chips (iter 192): full 8-type set from poe2db's «Плитки Предмет»
 * tab + the user's in-game RU client captures. Each chip adds a literal AST
 * node matching the tablet kind's implicit line:
 * - Разлом     → «Добавляет Потусторонний Разлом на карту»
 * - Экспедиция → «Добавляет калгууранскую экспедицию на карту»
 * - Делириум   → «Добавляет Зеркало Делириума на карту»
 * - Ритуал     → «Добавляет алтари Ритуала на карту»
 * - Заражение  → «Добавляет Заражение на карту»
 * - Бездна     → «Добавляет Бездны на карту»
 * - Ваал       → «Добавляет маяки ваал на карту»
 * - Смотритель → «Усиливает босса карты на карте»
 * The regex fragment matches the implicit text only — e.g. «бездн» matches
 * «Добавляет Бездны на карту» (type line), while «разлом» matches the
 * Потусторонний Разлом implicit. Iter 192 fixes: `breach` chip was labeled
 * «Бездна» (wrong — Breach is «Разлом», Abyss is «Бездна»); Заражение and
 * Смотритель chips were missing; the «Экспедиция temporarily absent» note
 * was stale — the user confirmed Expedition tablets drop in the RU client.
 */
const TABLET_TYPES = [
  { id: 'ritual', label: 'Ритуал', regex: 'ритуал', color: 'text-accent-red' },
  { id: 'breach', label: 'Разлом', regex: 'разлом', color: 'text-accent-purple' },
  { id: 'expedition', label: 'Экспедиция', regex: 'экспедици', color: 'text-accent-teal' },
  { id: 'delirium', label: 'Делириум', regex: 'делир', color: 'text-accent-blue' },
  { id: 'vaal', label: 'Ваал', regex: 'ваал', color: 'text-accent-orange' },
  { id: 'abyss', label: 'Бездна', regex: 'бездн', color: 'text-accent-cyan' },
  { id: 'irradiated', label: 'Заражение', regex: 'заражени', color: 'text-accent-yellow' },
  { id: 'overseer', label: 'Смотритель', regex: 'усиливает босса', color: 'text-accent-yellow-dim' },
] as const;

const RARITY_OPTIONS = [
  { id: 'normal', label: 'Обычный', regex: 'обычн', color: 'text-bright' },
  { id: 'magic', label: 'Волшебный', regex: 'волшебн', color: 'text-accent-blue' },
  { id: 'rare', label: 'Редкий', regex: 'редк', color: 'text-accent-yellow' },
] as const;

export function TabletPage() {
  // iter 79 (Bug #8 Phase 2): call useFilterStore BEFORE local useState so we
  // can lazy-init selectedTypes/selectedRarities/usesMin from the URL-restored
  // extraState. Eliminates the previous `react-hooks/set-state-in-effect` lint error.
  const useStore = useFilterStore('tablet');

  // iter 191: «Цена» block — trade-note price filter (shared hook: extraState
  // lazy-init + write-back + URL sync; see usePriceFilter.ts).
  const priceFilter = usePriceFilter(useStore);

  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(() => {
    const v = useStore.getState().getExtraState('selectedTypes');
    return Array.isArray(v) ? new Set(v as string[]) : new Set();
  });
  const [selectedRarities, setSelectedRarities] = useState<Set<string>>(() => {
    const v = useStore.getState().getExtraState('selectedRarities');
    return Array.isArray(v) ? new Set(v as string[]) : new Set();
  });
  const [usesMin, setUsesMin] = useState<number | null>(() => {
    const v = useStore.getState().getExtraState('usesMin');
    return typeof v === 'number' ? v : null;
  });

  const extraAstNodes = useMemo<ASTNode[]>(() => {
    const nodes: ASTNode[] = [];
    if (selectedTypes.size > 0) {
      const typeLiterals: ASTNode[] = [];
      for (const typeId of selectedTypes) {
        const typeDef = TABLET_TYPES.find(tp => tp.id === typeId);
        if (typeDef) typeLiterals.push(literal(typeDef.regex));
      }
      if (typeLiterals.length === 1) nodes.push(typeLiterals[0]);
      else if (typeLiterals.length > 1) nodes.push(or(...typeLiterals));
    }
    if (selectedRarities.size > 0) {
      const rarityLiterals: ASTNode[] = [];
      for (const rarityId of selectedRarities) {
        const rarityDef = RARITY_OPTIONS.find(r => r.id === rarityId);
        if (rarityDef) rarityLiterals.push(literal(rarityDef.regex));
      }
      if (rarityLiterals.length === 1) nodes.push(rarityLiterals[0]);
      else if (rarityLiterals.length > 1) nodes.push(or(...rarityLiterals));
    }
    if (usesMin !== null && usesMin > 0) {
      nodes.push(range(usesMin, undefined, 'использ'));
    }
    return [...nodes, ...priceFilter.nodes];
  }, [selectedTypes, selectedRarities, usesMin, priceFilter.nodes]);

  const {
    data, loading, error,
    regex, isRegexOverflow, regexParts,
    selectedIds, excludedIds, toggleExclude,
    round10Enabled, setRound10Enabled,
    minValue, setMinValue,
    maxValue, setMaxValue,
    searchText, affixFilter, originFilter,
    toggleTokens, setSearchText, setAffixFilter, setOriginFilter, clearSelections,
    categoryId, filterStore, restoreFilterState,
    perTokenRanges, setTokenRange, clearTokenRange,
    searchLogic, setSearchLogic,
    collapsedTokenIds,
    thresholdEnabled, setThresholdEnabled,
    sortMode, setSortMode,
    collapsedGroups, expandedSubGroups,
    toggleGroupCollapsed, toggleSubGroupExpanded,
    expandAllGroups, collapseAllGroups,
    expandAllSubGroups, collapseAllSubGroups,
    chipExpandState, toggleChipExpand,
    // Phase 3 (iter 135): show-selected-only toggle
    showSelectedOnly, setShowSelectedOnly,
    // Phase 5 (iter 136): favorites (pinned) state + actions
    pinnedIds, togglePinned,
    // iter 159: MIXED-mode 3-state chip (want / opt / exclude)
    optionalIds, toggleOptional,
  } = useCategoryPage({
    categoryId: 'tablet',
    extraAstNodes,
    filterStore: useStore,
  });

  // One-way write-back: local state → filterStore extraState (for URL sync + profile persistence).
  // No setState here — just Zustand `set()` calls — so no `set-state-in-effect` lint error.
  const syncReadyRef = useRef(false);

  useEffect(() => {
    if (!syncReadyRef.current) {
      syncReadyRef.current = true;
      return;
    }
    useStore.getState().setExtraState('selectedTypes', [...selectedTypes]);
    useStore.getState().setExtraState('selectedRarities', [...selectedRarities]);
    useStore.getState().setExtraState('usesMin', usesMin);
  }, [selectedTypes, selectedRarities, usesMin, useStore]);

  const toggleType = (typeId: string) => {
    setSelectedTypes(prev => {
      const next = new Set(prev);
      if (next.has(typeId)) next.delete(typeId); else next.add(typeId);
      return next;
    });
  };

  const toggleRarity = (rarityId: string) => {
    setSelectedRarities(prev => {
      const next = new Set(prev);
      if (next.has(rarityId)) next.delete(rarityId); else next.add(rarityId);
      return next;
    });
  };

  // Phase 5 (iter 136): Family-level pinned toggle.
  // FilterChip's onTogglePinned expects (ids: string[]) => void,
  // but the store's togglePinned takes a single id.
  //
  // iter 141 (KI#28): we now toggle ONLY the first member ID per family,
  // NOT all members. This matches user mental model "1 click = 1 favorite"
  // — pinnedIds.size now equals the number of favorited families, not the
  // total count of individual token IDs (which was confusing: pinning a
  // 5-tier family showed counter = 5 instead of 1). FilterChip's isPinned
  // check (`memberIds.some(id => pinnedIds.has(id))`) still works because
  // the first member is in pinnedIds.
  //
  // Stable reference via useCallback so React.memo on FilterChip
  // doesn't re-render on every page render.
  const handleTogglePinned = useCallback((ids: string[]) => {
    if (ids.length > 0) togglePinned(ids[0]);
  }, [togglePinned]);

  // iter 159: Family-level optional toggle for MIXED mode.
  // Same family-level pattern as handleTogglePinned - the store's
  // toggleOptional takes ids[], so we pass the whole array (it handles
  // bulk toggle internally). No first-id-only restriction like pinned
  // because optionalIds is meant to track individual OPT picks per family.
  const handleToggleOptional = useCallback((ids: string[]) => {
    toggleOptional(ids);
  }, [toggleOptional]);

  return (
    <PageStateWrapper loading={loading} error={error} data={data}>
      {(data) => {
        // iter 161: include optionalIds in active set (MIXED mode)
        const allActiveTokens = data.tokens.filter(tok => selectedIds.has(tok.id) || excludedIds.has(tok.id) || optionalIds.has(tok.id));
        const wantTokens = data.tokens.filter(tok => selectedIds.has(tok.id));
        const excludeTokens = data.tokens.filter(tok => excludedIds.has(tok.id));
        const optionalTokens = data.tokens.filter(tok => optionalIds.has(tok.id));
        // iter 181 (KI#55): pinned tokens (favorites) — needed by the
        // show-selected-only toggle. See RingPage.tsx for full rationale.
        const pinnedTokens = data.tokens.filter(tok => pinnedIds.has(tok.id));
        // iter 161: counters show family-group (affix) count, not token count.
        const wantGroupCount = countUniqueFamilyKeys(wantTokens);
        const excludeGroupCount = countUniqueFamilyKeys(excludeTokens);
        const optionalGroupCount = countUniqueFamilyKeys(optionalTokens);
        const pinnedGroupCount = countUniqueFamilyKeys(pinnedTokens);
        const activeGroupCount = countUniqueFamilyKeys(allActiveTokens);
        const hasRangedTokens = allActiveTokens.some(tok => tok.ranges.length > 0);
        const rangedSuffixes = [...new Set(
          allActiveTokens.filter(tok => tok.ranges.length > 0).map(tok => tok.regex.ru)
        )];

        return (
          <CategoryLayout
            header={
              <div className="flex items-center justify-between gap-2">
                <h2 className="poe-panel-header--inline text-xl font-bold flex items-center gap-2" style={{ color: 'var(--poe-gold)' }}>
                  <img src={`${import.meta.env.BASE_URL}icons/tablet.png`} alt="" width={24} height={24} className="object-contain" />
                  {t('tablet.title')}
                </h2>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-dim">{data.tokens.length} {t('mods_word')}</span>
                  <FavoritesIndicator
                    pinnedIds={pinnedIds}
                    data={data}
                    categoryId={categoryId}
                    perTokenRanges={perTokenRanges}
                    onToggleTokens={toggleTokens}
                    onTogglePinned={togglePinned}
                    onSetTokenRange={setTokenRange}
                  />
                </div>
              </div>
            }
            controls={
              <CategoryControlPanel
                searchLogic={searchLogic}
                setSearchLogic={setSearchLogic}
                hasRangedTokens={hasRangedTokens}
                minValue={minValue}
                setMinValue={setMinValue}
                maxValue={maxValue}
                setMaxValue={setMaxValue}
                rangedSuffixes={rangedSuffixes}
                round10Enabled={round10Enabled}
                setRound10Enabled={setRound10Enabled}
                thresholdEnabled={thresholdEnabled}
                setThresholdEnabled={setThresholdEnabled}
                sortMode={sortMode}
                setSortMode={setSortMode}
                showSortMode
                excludedCount={excludeGroupCount}
                activeTokenCount={activeGroupCount}
                optionalCount={optionalGroupCount}
                // Phase 3 (iter 135): show-selected-only toggle
                showSelectedOnly={showSelectedOnly}
                onSetShowSelectedOnly={setShowSelectedOnly}
                selectedCount={wantGroupCount}
                // iter 181 (KI#55): pinned family-group count — without this
                // the toggle stays disabled when only favorites (⭐) are set.
                pinnedCount={pinnedGroupCount}
                extraControls={
                  // iter 189 (panel standardization): tablet type/rarity/uses
                  // conditions use the SAME ToggleChip/PanelNumberInput
                  // primitives as waystone's «Предмет» group and the shared
                  // ItemParamsControl — was a hand-rolled div with
                  // differently-shaped chips (rounded, px-1.5) that made each
                  // tab's panel look subtly different.
                  <>
                    {/* Tablet type buttons — iter 192: full 8-type set,
                     * matches each tablet kind's implicit line. */}
                    {TABLET_TYPES.map(typeDef => (
                      <ToggleChip
                        key={typeDef.id}
                        active={selectedTypes.has(typeDef.id)}
                        onClick={() => toggleType(typeDef.id)}
                        activeColorClass={typeDef.color}
                      >
                        {typeDef.label}
                      </ToggleChip>
                    ))}

                    {/* Rarity buttons */}
                    <span className="text-[12px] text-dim">{t('tablet.rarity_label')}</span>
                    {RARITY_OPTIONS.map(rarityDef => (
                      <ToggleChip
                        key={rarityDef.id}
                        active={selectedRarities.has(rarityDef.id)}
                        onClick={() => toggleRarity(rarityDef.id)}
                        activeColorClass={rarityDef.color}
                      >
                        {rarityDef.label}
                      </ToggleChip>
                    ))}

                    {/* Uses remaining */}
                    <label className="flex items-center gap-1" title={t('tablet.uses_tooltip')}>
                      <span className="text-[12px] text-dim">{t('tablet.uses_label')}</span>
                      <PanelNumberInput
                        value={usesMin}
                        onChange={(v) => setUsesMin(v)}
                        min={1}
                        max={30}
                        placeholder="≥N"
                        ariaLabel={t('tablet.uses_label')}
                      />
                      <span className="text-[10px] text-dim" aria-hidden="true">1–30</span>
                    </label>
                  </>
                }
                // iter 191: «Цена» group — trade-note price filter (currency
                // chips + ≤ max-price field), wrapped in its own labeled group.
                priceControls={<PriceControl {...priceFilter} />}
              />
            }
            basket={
              <SelectedBasket
                tokens={data.tokens}
                selectedIds={selectedIds}
                excludedIds={excludedIds}
                optionalIds={optionalIds}
                onToggleTokens={toggleTokens}
                onToggleExclude={toggleExclude}
                onToggleOptional={handleToggleOptional}
                onClearSelections={clearSelections}
                category={categoryId}
                mixedMode={searchLogic === 'mixed'}
              />
            }
            // iter 167 (A3 Variant C): basket-has-content flag drives the
            // visual connector between SelectedBasket and RegexOutput.
            basketHasContent={
              selectedIds.size > 0 ||
              (excludedIds?.size ?? 0) > 0 ||
              (optionalIds?.size ?? 0) > 0
            }
            regexOutput={
              <RegexOutput
                regex={regex}
                isOverflow={isRegexOverflow}
                regexParts={regexParts}
                filterStore={filterStore}
                activeTokenCount={activeGroupCount}
                mixedModeInfo={searchLogic === 'mixed' ? {
                  mustCount: wantGroupCount,
                  optCount: optionalGroupCount,
                  excludeCount: excludeGroupCount,
                } : undefined}
              />
            }
            status={
              <StatusPanel
                wantTokens={wantTokens}
                excludeTokens={excludeTokens}
                allActiveTokens={allActiveTokens}
                badges={[
                  ...(selectedTypes.size > 0 ? [`${t('tablet.summary_types')} ${[...selectedTypes].map(id => TABLET_TYPES.find(tp => tp.id === id)?.label).filter(Boolean).join(', ')}`] : []),
                  ...(selectedRarities.size > 0 ? [`${t('tablet.summary_rarity')} ${[...selectedRarities].map(id => RARITY_OPTIONS.find(r => r.id === id)?.label).filter(Boolean).join(', ')}`] : []),
                  ...(usesMin !== null ? [t('tablet.summary_uses').replace('{n}', String(usesMin))] : []),
                ]}
              />
            }
            sidebar={
              <ProfilePanel
                category={categoryId}
                currentFilterData={filterStore.serialize()}
                onRestore={restoreFilterState}
              />
            }
            // Phase 4.5 (iter 137): static «Обозначения» legend at the bottom
            // of the right aside (below ProfilePanel). Companion to Phase 4
            // tooltips — gives beginners a permanent reference.
            legend={<IconLegend showMixedHint={searchLogic === 'mixed'} />}
            mobileBar={
              <MobileRegexBar
                regexOutput={
                  <RegexOutput
                    regex={regex}
                    isOverflow={isRegexOverflow}
                    regexParts={regexParts}
                    filterStore={filterStore}
                    activeTokenCount={activeGroupCount}
                    mixedModeInfo={searchLogic === 'mixed' ? {
                      mustCount: wantGroupCount,
                      optCount: optionalGroupCount,
                      excludeCount: excludeGroupCount,
                    } : undefined}
                  />
                }
              />
            }
          >
            <ModList
              tokens={data.tokens}
              selectedIds={selectedIds}
              excludedIds={excludedIds}
              searchText={searchText}
              affixFilter={affixFilter}
              originFilter={originFilter}
              onToggleTokens={toggleTokens}
              onToggleExclude={toggleExclude}
              onSearchChange={setSearchText}
              onAffixFilterChange={setAffixFilter}
              onOriginFilterChange={setOriginFilter}
              onClearSelections={clearSelections}
              perTokenRanges={perTokenRanges}
              onSetTokenRange={setTokenRange}
              onClearTokenRange={clearTokenRange}
              collapsedTokenIds={collapsedTokenIds}
              groupMode="tablet-type-subblocks"
              category="tablet"
              sortMode={sortMode}
              collapsedGroups={collapsedGroups}
              expandedSubGroups={expandedSubGroups}
              onToggleGroupCollapsed={toggleGroupCollapsed}
              onToggleSubGroupExpanded={toggleSubGroupExpanded}
              onExpandAllGroups={expandAllGroups}
              onCollapseAllGroups={collapseAllGroups}
              onExpandAllSubGroups={expandAllSubGroups}
              onCollapseAllSubGroups={collapseAllSubGroups}
              chipExpandState={chipExpandState}
              onToggleChipExpand={toggleChipExpand}
              showSelectedOnly={showSelectedOnly}
              pinnedIds={pinnedIds}
              onTogglePinned={handleTogglePinned}
              optionalIds={optionalIds}
              onToggleOptional={handleToggleOptional}
              mixedMode={searchLogic === 'mixed'}
            />
          </CategoryLayout>
        );
      }}
    </PageStateWrapper>
  );
}
