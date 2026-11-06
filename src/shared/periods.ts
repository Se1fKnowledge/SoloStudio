import { addDays, startOfWeek } from './dates';
import type { FinanceRange } from './ipc-api';

/**
 * Периоды, которые спецификация называет и для денег (БТ3.3), и для отчётов
 * клиенту (БТ4): день, неделя, месяц, год и произвольный.
 *
 * Один модуль на оба экрана: «месяц» на «Деньгах» и «месяц» в отчёте обязаны
 * давать одни и те же границы, иначе суммы на двух экранах разойдутся.
 */
export type PeriodPreset = 'day' | 'week' | 'month' | 'year' | 'custom';

export const PERIOD_PRESETS: PeriodPreset[] = ['day', 'week', 'month', 'year', 'custom'];

export const PERIOD_PRESET_RU: Record<PeriodPreset, string> = {
  day: 'день',
  week: 'неделя',
  month: 'месяц',
  year: 'год',
  custom: 'свой период'
};

/** Границы периода по выбранной кнопке. Свой период задаётся руками. */
export function rangeFor(preset: PeriodPreset, today: string): FinanceRange {
  if (preset === 'day') return { from: today, to: today };
  if (preset === 'week') {
    const start = startOfWeek(today);
    return { from: start, to: addDays(start, 6) };
  }
  if (preset === 'year') {
    const year = today.slice(0, 4);
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  if (preset === 'month') {
    return { from: `${today.slice(0, 7)}-01`, to: lastDayOfMonth(today) };
  }
  return { from: today, to: today };
}

/**
 * Последний день месяца.
 *
 * Для выборок хватило бы и «тридцать первого» — даты сравниваются строками,
 * — но в отчёте клиенту период печатается, и «по 31 ноября» там выглядело бы
 * ошибкой.
 */
export function lastDayOfMonth(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const last = new Date(year, month, 0).getDate();
  return `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`;
}
