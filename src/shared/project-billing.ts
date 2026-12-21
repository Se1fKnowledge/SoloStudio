import { daysBetween } from './dates';
import type { BillingMode } from './ipc-api';

export type TaskPayment = 'included' | 'hourly' | 'fixed' | 'free';
export const taskPaymentNames: Record<TaskPayment, string> = {
  included: 'Включена в стоимость проекта',
  hourly: 'По часовой ставке',
  fixed: 'Фиксированная цена',
  free: 'Без оплаты'
};

export function taskPayment(
  mode: BillingMode,
  task: { isBillable: number; includedInFee: number; fixedPriceMinor: number | null }
): TaskPayment {
  if (!task.isBillable) return 'free';
  if (mode === 'fixed' || (mode === 'mixed' && task.includedInFee)) return 'included';
  return task.fixedPriceMinor !== null ? 'fixed' : 'hourly';
}

export function projectDeadline(end: string | null, today: string): string {
  if (!end) return '';
  const days = Math.abs(daysBetween(today, end));
  if (end === today) return 'Срок сегодня';
  return end < today ? `Просрочен на ${days} дн.` : `Осталось ${days} дн.`;
}

export function outsideProject(
  start: string | null,
  end: string | null,
  from: string | null,
  to: string | null
): boolean {
  return Boolean((start && from && from < start) || (end && to && to > end));
}

export function budgetLevel(amount: number, limit: number): number {
  return [100, 90, 80].find((n) => limit > 0 && amount * 100 >= limit * n) ?? 0;
}

export function lockedRate(source?: string | null): boolean {
  return source === 'fixed' || source === 'included' || source === 'free';
}
