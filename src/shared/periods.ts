import { Temporal } from '@js-temporal/polyfill';
import type { FinanceRange } from './ipc-api';

export const PERIOD_PRESET_RU = {
  day: 'день',
  week: 'неделя',
  month: 'месяц',
  quarter: 'квартал',
  year: 'год',
  all: 'всё время',
  custom: 'свой период'
} as const;
export type PeriodPreset = keyof typeof PERIOD_PRESET_RU;
export const PERIOD_PRESETS = Object.keys(PERIOD_PRESET_RU) as PeriodPreset[];
export type CalendarUnit = Exclude<PeriodPreset, 'custom' | 'all'>;
const step = {
  day: { days: 1 },
  week: { weeks: 1 },
  month: { months: 1 },
  quarter: { months: 3 },
  year: { years: 1 }
};

/** Календарные границы включительны. Переход на летнее время не меняет число дней. */
export function rangeFor(unit: CalendarUnit, day: string): FinanceRange {
  let start = Temporal.PlainDate.from(day);
  switch (unit) {
    case 'week':
      start = start.subtract({ days: start.dayOfWeek - 1 });
      break;
    case 'month':
      start = start.with({ day: 1 });
      break;
    case 'quarter':
      start = start.with({ day: 1, month: 1 + 3 * Math.floor((start.month - 1) / 3) });
      break;
    case 'year':
      start = start.with({ day: 1, month: 1 });
      break;
  }
  return { from: start.toString(), to: start.add(step[unit]).subtract({ days: 1 }).toString() };
}

export function shiftRange(
  unit: Exclude<PeriodPreset, 'all'>,
  range: FinanceRange,
  direction: -1 | 1
): FinanceRange {
  const start = Temporal.PlainDate.from(range.from);
  if (unit === 'custom') {
    const days = direction * (start.until(range.to).days + 1);
    return {
      from: start.add({ days }).toString(),
      to: Temporal.PlainDate.from(range.to).add({ days }).toString()
    };
  }
  const next = direction === -1 ? start.subtract(step[unit]) : start.add(step[unit]);
  return rangeFor(unit, next.toString());
}
