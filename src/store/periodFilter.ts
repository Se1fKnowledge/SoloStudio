import { createContext, useContext, useMemo } from 'react';
import type { FinanceRange, Period } from '@shared/ipc-api';
import { rangeFor, shiftRange, type PeriodPreset } from '@shared/periods';
import { createScreenState } from './screenState';

type Choice = { preset: PeriodPreset; fixed: FinanceRange | null };
export const PeriodDefaults = createContext<Record<string, Choice>>({});
const usePeriodChoice = createScreenState<Choice | null>(null);

/** Только текущий период следует за сменой дня. Сдвинутые диапазоны остаются на месте. */
export function usePeriodFilter(scope: string, today: string) {
  const defaults = useContext(PeriodDefaults);
  const [choice, change] = usePeriodChoice(scope);
  const { preset, fixed } = choice ??
    defaults[scope] ??
    defaults.default ?? { preset: 'month', fixed: null };
  const unit = preset === 'all' || preset === 'custom' ? 'month' : preset;
  const range = useMemo(() => fixed ?? rangeFor(unit, today), [fixed, unit, today]);
  const period: Period = preset === 'all' ? 'all' : range;

  function move(direction: -1 | 1): void {
    if (preset === 'all') return;
    const shifted = shiftRange(preset, range, direction);
    if (preset !== 'custom' && shifted.from === rangeFor(preset, today).from) {
      change({ preset, fixed: null });
    } else change({ preset, fixed: shifted });
  }
  return {
    preset,
    range,
    period,
    move,
    shifted: !!fixed,
    setRange: (value: FinanceRange) => change({ preset: 'custom', fixed: value }),
    choose: (value: Exclude<PeriodPreset, 'custom'>) => change({ preset: value, fixed: null })
  };
}
export type PeriodFilter = ReturnType<typeof usePeriodFilter>;
