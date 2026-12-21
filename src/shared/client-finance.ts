import { addDays, daysBetween, startOfWeek } from './dates.ts';
import type { FinanceRange, MoneyRow, ReportTotal } from './ipc-api';

/** Held per project; credit in another project or currency never offsets the amount. */
export function awaitingByCurrency(earned: ReportTotal[], received: ReportTotal[]): ReportTotal[] {
  const paid = new Map<string, number>();
  const accrual = new Map<string, number>();
  for (const item of earned)
    accrual.set(item.currency, (accrual.get(item.currency) ?? 0) + item.amountMinor);
  for (const item of received)
    paid.set(item.currency, (paid.get(item.currency) ?? 0) + item.amountMinor);
  return [...accrual].flatMap(([currency, amount]) => {
    const amountMinor = Math.max(amount - (paid.get(currency) ?? 0), 0);
    return amountMinor ? [{ currency, amountMinor }] : [];
  });
}

export type CashStep = 'day' | 'week' | 'month' | 'year';
export type CashRow = Pick<MoneyRow, 'kind' | 'amountMinor' | 'currency' | 'day'>;
export interface ClientCashBucket {
  from: string;
  to: string;
  receivedMinor: number;
  spentMinor: number;
  cumulativeMinor: number;
}

const previousDay = (day: string) => addDays(day, -1);
function nextMonth(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  return month === 12
    ? String(year + 1).padStart(4, '0') + '-01-01'
    : day.slice(0, 5) + String(month + 1).padStart(2, '0') + '-01';
}
const less = (a: string, b: string) => (a < b ? a : b);
const greater = (a: string, b: string) => (a > b ? a : b);
export function clientCashBuckets(
  rows: CashRow[],
  currency: string,
  range: FinanceRange,
  all = false
): { step: CashStep; buckets: ClientCashBucket[] } {
  const relevant = rows
    .filter((row) => row.currency === currency && row.day >= range.from && row.day <= range.to)
    .toSorted((a, b) => a.day.localeCompare(b.day));
  if (!relevant.length || !currency || range.from > range.to) return { step: 'day', buckets: [] };
  // The All setting starts with actual recorded movements, not an invented opening balance.
  const from = all ? relevant[0]!.day : range.from;
  const count = daysBetween(from, range.to) + 1;
  const step = count <= 14 ? 'day' : count <= 112 ? 'week' : count <= 730 ? 'month' : 'year';
  let start =
    step === 'week'
      ? startOfWeek(from)
      : step === 'month'
        ? from.slice(0, 7) + '-01'
        : step === 'year'
          ? from.slice(0, 4) + '-01-01'
          : from;
  const buckets: ClientCashBucket[] = [];
  let index = 0,
    cumulativeMinor = 0;
  while (start <= range.to) {
    const next =
      step === 'day'
        ? addDays(start, 1)
        : step === 'week'
          ? addDays(start, 7)
          : step === 'month'
            ? nextMonth(start)
            : String(Number(start.slice(0, 4)) + 1).padStart(4, '0') + '-01-01';
    const right = less(previousDay(next), range.to);
    const left = greater(from, start);
    let receivedMinor = 0,
      spentMinor = 0;
    while (relevant[index] && relevant[index]!.day <= right) {
      const row = relevant[index++]!;
      if (row.kind === 'payment') receivedMinor += row.amountMinor;
      else spentMinor += row.amountMinor;
    }
    cumulativeMinor += receivedMinor - spentMinor;
    buckets.push({ from: left, to: right, receivedMinor, spentMinor, cumulativeMinor });
    start = next;
  }
  return { step, buckets };
}
