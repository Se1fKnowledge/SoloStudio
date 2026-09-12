import { useSyncExternalStore } from 'react';
import { dayKey } from '@shared/dates';

/**
 * Источник текущего времени для живого счётчика.
 *
 * Почему не `Date.now()` прямо в компоненте: вызов во время отрисовки делает
 * компонент неидемпотентным — при повторной отрисовке он вернёт другой
 * результат, и React справедливо на это жалуется. Правильный способ читать
 * внешнее изменяемое значение — useSyncExternalStore: значение лежит в
 * модуле, обновляется тикером, а компонент лишь подписывается на изменения.
 *
 * Тикер один на всё приложение и живёт только пока есть подписчики: когда
 * счётчик со экрана уходит, интервал останавливается.
 */
let current = Date.now();
let ticker: number | null = null;
const listeners = new Set<() => void>();

function tick(): void {
  current = Date.now();
  for (const listener of listeners) listener();
}

function subscribeNow(listener: () => void): () => void {
  // Значение могло устареть, пока подписчиков не было.
  current = Date.now();
  listeners.add(listener);
  if (ticker === null) ticker = window.setInterval(tick, 1000);

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && ticker !== null) {
      window.clearInterval(ticker);
      ticker = null;
    }
  };
}

function getNow(): number {
  return current;
}

/** Текущее время, обновляется раз в секунду. */
export function useNow(): number {
  return useSyncExternalStore(subscribeNow, getNow);
}

function getToday(): string {
  return dayKey(current);
}

/**
 * Сегодняшняя дата в виде «ГГГГ-ММ-ДД».
 *
 * Тикер общий со счётчиком, но перерисовка происходит только когда строка
 * дня действительно изменилась: useSyncExternalStore сравнивает снимки, а
 * равные строки для него — то же самое значение. Так экран сам переходит на
 * новый день в полночь, не перерисовываясь каждую секунду.
 */
export function useToday(): string {
  return useSyncExternalStore(subscribeNow, getToday);
}
