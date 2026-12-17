import { useMemo } from 'react';
import type { FinanceRange } from '@shared/ipc-api';
import { rangeFor, type PeriodPreset } from '@shared/periods';
import { createScreenState } from './screenState';

const usePeriodChoice = createScreenState<{ preset: PeriodPreset; custom: FinanceRange | null }>({
  preset: 'month',
  custom: null
});

/** У каждого экрана свой период. Относительные даты следуют за рабочим днём. */
export function usePeriodFilter(scope: string, today: string) {
  const [{ preset, custom }, change] = usePeriodChoice(scope);
  const range = useMemo(() => custom ?? rangeFor(preset, today), [custom, preset, today]);
  return {
    preset,
    range,
    setRange: (value: FinanceRange) => change({ preset: 'custom', custom: value }),
    choose: (value: PeriodPreset) =>
      change({ preset: value, custom: value === 'custom' ? range : null })
  };
}
