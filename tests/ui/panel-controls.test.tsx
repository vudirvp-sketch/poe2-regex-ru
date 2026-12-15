// @vitest-environment jsdom
/**
 * iter 189 — standardized control-panel primitives + groups.
 *
 * Covers:
 * 1. ToggleChip — the unified pill chip toggle (aria-pressed, active color
 *    class, dimmed state) used by waystone/tablet/jewel «Предмет» groups.
 * 2. PanelNumberInput — the unified small numeric field (value/onChange
 *    contract: empty → null, parseable int → number).
 * 3. ItemParamsControl — the shared «Предмет» block: renders both labelled
 *    fields, wires inputs to callbacks.
 * 4. CategoryControlPanel — the labeled group structure (Логика / Значения /
 *    Вид / Предмет) that replaces the pre-189 undifferentiated strip.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { ToggleChip, PanelNumberInput, ItemParamsControl } from '@ui/components/panel-controls';
import { CategoryControlPanel } from '@ui/components/CategoryControlPanel';
import type { FamilyGroup } from '@shared/types';

// ─── 1. ToggleChip ─────────────────────────────────────────────────────────

describe('iter 189: ToggleChip (unified pill toggle)', () => {
  it('renders label, aria-pressed=false when inactive', () => {
    render(<ToggleChip active={false} onClick={vi.fn()}>Бездна</ToggleChip>);
    const chip = screen.getByRole('button', { name: 'Бездна' });
    expect(chip.getAttribute('aria-pressed')).toBe('false');
  });

  it('aria-pressed=true + active color class when active', () => {
    render(
      <ToggleChip active onClick={vi.fn()} activeColorClass="text-accent-purple">
        Бездна
      </ToggleChip>,
    );
    const chip = screen.getByRole('button', { name: 'Бездна' });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(chip.className).toContain('border-accent-amber');
    const label = chip.querySelector('span');
    expect(label?.className).toContain('text-accent-purple');
  });

  it('calls onClick on plain click', () => {
    const onClick = vi.fn();
    render(<ToggleChip active={false} onClick={onClick}>Ритуал</ToggleChip>);
    fireEvent.click(screen.getByRole('button', { name: 'Ритуал' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('dimmed chip gets the opacity modifier (expedition placeholder)', () => {
    render(<ToggleChip active={false} onClick={vi.fn()} dimmed>Экспедиция</ToggleChip>);
    expect(screen.getByRole('button', { name: 'Экспедиция' }).className).toContain('opacity-60');
  });
});

// ─── 2. PanelNumberInput ───────────────────────────────────────────────────

describe('iter 189: PanelNumberInput (unified numeric field)', () => {
  it('renders empty when value=null and passes null on clear', () => {
    const onChange = vi.fn();
    const { rerender } = render(<PanelNumberInput value={null} onChange={onChange} ariaLabel="Поле" />);
    const input = screen.getByRole('spinbutton', { name: 'Поле' }) as HTMLInputElement;
    expect(input.value).toBe('');
    // React does not fire onChange when the value doesn't change — clear from
    // a NON-empty value (mirrors the real user flow: type 77, then clear).
    rerender(<PanelNumberInput value={77} onChange={onChange} ariaLabel="Поле" />);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Поле' }), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('parses typed digits and forwards the number', () => {
    const onChange = vi.fn();
    render(<PanelNumberInput value={77} onChange={onChange} ariaLabel="Поле" />);
    const input = screen.getByRole('spinbutton', { name: 'Поле' }) as HTMLInputElement;
    expect(input.value).toBe('77');
    fireEvent.change(input, { target: { value: '81' } });
    expect(onChange).toHaveBeenCalledWith(81);
  });
});

// ─── 3. ItemParamsControl ───────────────────────────────────────────────────

describe('iter 189: ItemParamsControl (shared «Предмет» block)', () => {
  it('renders both labelled fields with range hints', () => {
    render(
      <ItemParamsControl
        itemLevelMin={75}
        charLevelMin={null}
        setItemLevelMin={vi.fn()}
        setCharLevelMin={vi.fn()}
      />,
    );
    expect(screen.getByText('Ур. предмета')).toBeTruthy();
    expect(screen.getByText('Треб. уровень')).toBeTruthy();
    // Both fields carry a «1–100» range hint.
    expect(screen.getAllByText('1–100')).toHaveLength(2);
    const ilvl = screen.getByRole('spinbutton', { name: 'Минимальный уровень предмета' }) as HTMLInputElement;
    expect(ilvl.value).toBe('75');
  });

  it('clamps typed values through the shared parse helpers', () => {
    const setItemLevelMin = vi.fn();
    render(
      <ItemParamsControl
        itemLevelMin={null}
        charLevelMin={null}
        setItemLevelMin={setItemLevelMin}
        setCharLevelMin={vi.fn()}
      />,
    );
    const ilvl = screen.getByRole('spinbutton', { name: 'Минимальный уровень предмета' });
    // 999 → clamped to ITEM_LEVEL_MAX (100)
    fireEvent.change(ilvl, { target: { value: '999' } });
    expect(setItemLevelMin).toHaveBeenCalledWith(100);
    // 0 → clamped up to 1
    fireEvent.change(ilvl, { target: { value: '0' } });
    expect(setItemLevelMin).toHaveBeenCalledWith(1);
  });
});

// ─── 4. CategoryControlPanel group structure ───────────────────────────────

describe('iter 189: CategoryControlPanel — labeled groups', () => {
  const noop = () => {};
  const baseProps = {
    searchLogic: 'and' as const,
    setSearchLogic: noop,
    hasRangedTokens: false,
    minValue: null,
    setMinValue: noop,
    maxValue: null,
    setMaxValue: noop,
    rangedSuffixes: [],
    round10Enabled: false,
    setRound10Enabled: noop,
    thresholdEnabled: false,
    setThresholdEnabled: noop,
  };

  it('renders the Логика and Вид group labels', () => {
    render(<CategoryControlPanel {...baseProps} />);
    expect(screen.getByText('Логика')).toBeTruthy();
    expect(screen.getByText('Вид')).toBeTruthy();
  });

  it('renders the Значения group only when the category has ranged tokens', () => {
    const { rerender } = render(<CategoryControlPanel {...baseProps} />);
    expect(screen.queryByText('Значения')).toBeNull();
    rerender(<CategoryControlPanel {...baseProps} hasRangedTokens />);
    expect(screen.getByText('Значения')).toBeTruthy();
  });

  it('renders the Предмет group wrapping extraControls', () => {
    render(
      <CategoryControlPanel
        {...baseProps}
        extraControls={<span>TEST-EXTRA</span>}
      />,
    );
    expect(screen.getByText('Предмет')).toBeTruthy();
    expect(screen.getByText('TEST-EXTRA')).toBeTruthy();
  });

  it('no Предмет group without extraControls', () => {
    render(<CategoryControlPanel {...baseProps} />);
    expect(screen.queryByText('Предмет')).toBeNull();
  });

  it('MIXED optional counter is blue (text-accent-blue), not amber', () => {
    render(
      <CategoryControlPanel
        {...baseProps}
        searchLogic="mixed"
        optionalCount={2}
      />,
    );
    const counter = screen.getByText('2 опц.');
    expect(counter.className).toContain('text-accent-blue');
    expect(counter.className).not.toContain('text-accent-amber-warn');
  });
});

// Touch FamilyGroup import so the type helper stays referenced if the fixtures
// above evolve — keeps tsc -b honest about unused imports in strict setups.
export type { FamilyGroup };
