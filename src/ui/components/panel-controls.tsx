/**
 * panel-controls — iter 189 shared control-panel primitives.
 *
 * Root cause of the pre-iter-189 panel inconsistency: every category page
 * hand-rolled its own extraControls markup (different chip shapes — rounded
 * vs rounded-full, different paddings px-1.5 vs px-2, different input widths
 * and label styles), so each tab's «Предмет» group looked subtly different.
 * These primitives give every tab the SAME visual language:
 *
 * - <ToggleChip>      — pill chip toggle (tablet types, waystone rarity/state,
 *                       jewel type): rounded-full, px-2 py-1, amber border
 *                       when active, neutral surface when idle.
 * - <PanelNumberInput> — small numeric field (item level, char level, waystone
 *                       tier, tablet uses): w-14, bg-surface, border-edge,
 *                       amber focus ring.
 * - <ItemParamsControl> — the shared «Предмет» group CONTENT: item level
 *                       min–max + required character level min. Used by
 *                       ring / amulet / belt / vendor pages (user request
 *                       iter 189). Renders nothing when all fields are unset
 *                       is NOT desirable — the fields must stay visible for
 *                       discoverability; the block is compact (one row).
 * - <PriceControl>     — iter 191: the «Цена» group content: trade-note
 *                       currency chips (Экз./Хаос/Бож.) + max-price field.
 *                       Used by jewel / tablet / waystone / ring / amulet /
 *                       belt / relic pages (every tab with a trade note;
 *                       NOT timeless-jewel / vendor).
 */
import React from 'react';
import { t } from '@shared/i18n';
import {
  ITEM_LEVEL_MAX,
  CHAR_LEVEL_MAX,
  parseItemLevelInput,
  parseCharLevelInput,
} from './item-level-conditions';
import {
  PRICE_CURRENCIES,
  PRICE_MAX_INPUT,
  type PriceCurrency,
} from './price-conditions';

// ─── ToggleChip ────────────────────────────────────────────────────────────

interface ToggleChipProps {
  /** Is this option currently active (pressed)? */
  active: boolean;
  /** Toggle handler (plain click). */
  onClick: () => void;
  /** Chip label. */
  children: React.ReactNode;
  /** Text color class applied to the label when active (e.g.
   *  'text-accent-purple'). When omitted, the label keeps text-bright. */
  activeColorClass?: string;
  /** Native title tooltip (optional). */
  title?: string;
  /** Dim the chip (e.g. expedition tablets — not in game yet). */
  dimmed?: boolean;
  /** Accessible name when the visual label needs clarification. */
  ariaLabel?: string;
}

/**
 * Unified pill-shaped toggle chip. One markup for ALL category-panel chip
 * toggles (was: rounded-full px-2 py-1 on waystone, rounded px-1.5 py-0.5 on
 * tablet, rounded px-1.5 on jewel).
 */
export const ToggleChip: React.FC<ToggleChipProps> = ({
  active,
  onClick,
  children,
  activeColorClass,
  title,
  dimmed = false,
  ariaLabel,
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-pressed={active}
    aria-label={ariaLabel}
    className={`px-2 py-1 rounded-full text-[12px] font-medium transition-colors border cursor-pointer select-none ${
      active
        ? 'bg-raised border-accent-amber'
        : 'bg-surface border-edge-panel text-dim hover:border-edge'
    }${dimmed ? ' opacity-60' : ''}`}
  >
    <span className={active ? activeColorClass ?? 'text-bright' : undefined}>
      {children}
    </span>
  </button>
);

// ─── PanelNumberInput ───────────────────────────────────────────────────────

interface PanelNumberInputProps {
  /** Current value (null = empty field). */
  value: number | null;
  /** Change handler — receives the parsed value or null. */
  onChange: (v: number | null) => void;
  /** Placeholder hint (usually the range bound: '1', '100'…). */
  placeholder?: string;
  /** Min/max bounds for the stepper arrows + validation hint. */
  min?: number;
  max?: number;
  /** Accessible label (required — the field has no visible label). */
  ariaLabel: string;
  /** Native title tooltip (optional). */
  title?: string;
  /** Tailwind width override (default w-14). */
  widthClass?: string;
}

/**
 * Small numeric input used by every «Предмет»-group field. w-14 ≈ 56px —
 * enough for three digits + steppers, small enough to keep the panel row
 * compact when three fields sit side by side.
 */
export const PanelNumberInput: React.FC<PanelNumberInputProps> = ({
  value,
  onChange,
  placeholder,
  min,
  max,
  ariaLabel,
  title,
  widthClass = 'w-14',
}) => (
  <input
    type="number"
    step={1}
    min={min}
    max={max}
    value={value ?? ''}
    placeholder={placeholder}
    aria-label={ariaLabel}
    title={title}
    onChange={(e) => {
      if (e.target.value === '') { onChange(null); return; }
      const v = parseInt(e.target.value, 10);
      onChange(isNaN(v) ? null : v);
    }}
    className={`${widthClass} px-1.5 py-0.5 bg-surface border border-edge rounded text-xs text-bright placeholder-ghost-alt focus:outline-none focus:border-accent-amber`}
  />
);

// ─── ItemParamsControl ─────────────────────────────────────────────────────

export interface ItemParamsControlProps {
  /** Item level lower bound (null = unset). Min-only — see file header. */
  itemLevelMin: number | null;
  /** Required character level lower bound (null = unset). */
  charLevelMin: number | null;
  setItemLevelMin: (v: number | null) => void;
  setCharLevelMin: (v: number | null) => void;
}

/**
 * «Предмет» group content for jewellery/vendor pages: item level ≥ +
 * required character level ≥ — ONE compact row, identical markup on every page
 * (user request iter 189: «выбор уровня предмета + можно выбор уровня
 * персонажа требуемый… ёмко, читаемо и удобно, единым блоком»).
 *
 * MIN-ONLY by design: a ≤ bound is not expressible in the PoE2 dialect for
 * this block (single-digit alternative `.*[0-9]` matches every item, no
 * end anchor exists — see item-level-conditions.ts «WHY MIN-ONLY»).
 *
 * The labels are short («Ур. предмета», «Треб. уровень») with tooltips that
 * spell out the matched game line («Уровень предмета: 77» /
 * «Требуется: Уровень 56»). Placeholders show the input range bound (1).
 */
export const ItemParamsControl: React.FC<ItemParamsControlProps> = ({
  itemLevelMin,
  charLevelMin,
  setItemLevelMin,
  setCharLevelMin,
}) => (
  <>
    <label className="flex items-center gap-1" title={t('item_params.item_level_tooltip')}>
      <span className="text-[12px] text-dim whitespace-nowrap">{t('item_params.item_level_label')}</span>
      <span className="text-dim text-[13px]" aria-hidden="true">&ge;</span>
      <PanelNumberInput
        value={itemLevelMin}
        onChange={(v) => setItemLevelMin(v === null ? null : parseItemLevelInput(String(v)))}
        min={1}
        max={ITEM_LEVEL_MAX}
        placeholder="1"
        ariaLabel={t('item_params.item_level_min_aria')}
      />
      <span className="text-[10px] text-dim" aria-hidden="true">1–{ITEM_LEVEL_MAX}</span>
    </label>
    <label className="flex items-center gap-1" title={t('item_params.char_level_tooltip')}>
      <span className="text-[12px] text-dim whitespace-nowrap">{t('item_params.char_level_label')}</span>
      <span className="text-dim text-[13px]" aria-hidden="true">&ge;</span>
      <PanelNumberInput
        value={charLevelMin}
        onChange={(v) => setCharLevelMin(v === null ? null : parseCharLevelInput(String(v)))}
        min={1}
        max={CHAR_LEVEL_MAX}
        placeholder="1"
        ariaLabel={t('item_params.char_level_aria')}
      />
      <span className="text-[10px] text-dim" aria-hidden="true">1–{CHAR_LEVEL_MAX}</span>
    </label>
  </>
);

// ─── PriceControl ───────────────────────────────────────────────────────────

export interface PriceControlProps {
  /** Currently selected note currencies (empty = no price condition). */
  currencies: Set<PriceCurrency>;
  /** Max price bound (null = unset). */
  maxPrice: number | null;
  toggleCurrency: (c: PriceCurrency) => void;
  setMaxPrice: (v: number | null) => void;
}

/** Chip label per currency (short — fits the pill width). */
const PRICE_CHIP_LABELS: Record<PriceCurrency, string> = {
  exalted: 'Экз.',
  chaos: 'Хаос',
  divine: 'Бож.',
};

/**
 * «Цена» group content (iter 191): trade-note currency chips + a ≤
 * max-price field. Matches the game's «Примечание: ~b/o N exalted» block —
 * the note is written in ENGLISH even in the RU client (user-verified
 * in-game), so the chips' tooltips spell out the matched words.
 *
 * Interaction contract: zero chips selected (or no number) = no condition —
 * the regex stays free of price groups; one chip + number = that currency
 * only; 2–3 chips = any of them (OR group).
 */
export const PriceControl: React.FC<PriceControlProps> = ({
  currencies,
  maxPrice,
  toggleCurrency,
  setMaxPrice,
}) => (
  <>
    {PRICE_CURRENCIES.map(c => (
      <ToggleChip
        key={c}
        active={currencies.has(c)}
        onClick={() => toggleCurrency(c)}
        title={t('price.currency_tooltip')}
      >
        {PRICE_CHIP_LABELS[c]}
      </ToggleChip>
    ))}
    <label className="flex items-center gap-1" title={t('price.max_tooltip')}>
      <span className="text-[12px] text-dim whitespace-nowrap">{t('price.max_label')}</span>
      <span className="text-dim text-[13px]" aria-hidden="true">&le;</span>
      <PanelNumberInput
        value={maxPrice}
        onChange={(v) => setMaxPrice(v)}
        min={1}
        max={PRICE_MAX_INPUT}
        placeholder="10"
        ariaLabel={t('price.max_aria')}
      />
    </label>
  </>
);
