/**
 * Арифметика таймера. Чистые функции без обращений к базе и к Electron:
 * их использует и главный процесс при закрытии сессии, и интерфейс для
 * живого счётчика, и самопроверка — поэтому логика написана один раз.
 */

/** Минимум, что нужно знать о сессии, чтобы посчитать отработанное время. */
export interface TimerSpan {
  startedAt: number;
  endedAt: number | null;
  /** Момент текущей паузы; null — сессия идёт или закрыта. */
  pausedAt: number | null;
  /** Накопленное время прошлых пауз в миллисекундах. */
  pausedMs: number;
}

/**
 * Сколько отработано, за вычетом пауз.
 *
 * Текущая, ещё не завершённая пауза в `pausedMs` не попала, поэтому она
 * вычитается отдельно. Отрицательный результат невозможен: при правке
 * границ задним числом время могло бы уйти в минус, а БП2 это запрещает.
 */
export function elapsedMs(span: TimerSpan, now: number = Date.now()): number {
  const until = span.endedAt ?? now;
  const ongoingPause = span.pausedAt === null ? 0 : Math.max(0, until - span.pausedAt);
  return Math.max(0, until - span.startedAt - span.pausedMs - ongoingPause);
}

/**
 * Миллисекунды в целые минуты, округление half-up.
 *
 * Так же считает деньги: 90 секунд превращаются в 2 минуты, а не в 1.
 * Правило одно на всё приложение, иначе дашборд и счёт клиенту расходились бы.
 */
export function minutesFromMs(ms: number): number {
  const whole = Math.floor(ms / 60_000);
  const remainder = ms - whole * 60_000;
  return remainder * 2 >= 60_000 ? whole + 1 : whole;
}

/** «01:23:45» для счётчика. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

/** «3 ч 05 мин» для списков. */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.trunc(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const nbsp = ' ';
  return hours === 0
    ? `${rest}${nbsp}мин`
    : `${hours}${nbsp}ч${nbsp}${String(rest).padStart(2, '0')}${nbsp}мин`;
}

/**
 * Пора ли встать на паузу из-за бездействия (БТ2.6).
 *
 * Решение вынесено в отдельную функцию, потому что проверить его на живом
 * простое невозможно: в самопроверке она вызывается с подставленными
 * значениями.
 */
export function shouldAutoPauseOnIdle(
  idleSeconds: number,
  thresholdMinutes: number,
  state: { running: boolean; paused: boolean }
): boolean {
  if (!state.running || state.paused) return false;
  if (thresholdMinutes <= 0) return false;
  return idleSeconds >= thresholdMinutes * 60;
}

/** Пора ли напомнить о перерыве (БТ2.5). */
export function isBreakDue(
  workedSinceBreakMs: number,
  breakEveryMinutes: number,
  state: { running: boolean; paused: boolean }
): boolean {
  if (!state.running || state.paused) return false;
  if (breakEveryMinutes <= 0) return false;
  return workedSinceBreakMs >= breakEveryMinutes * 60_000;
}
