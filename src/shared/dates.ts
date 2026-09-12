/**
 * Работа с датами в местном часовом поясе.
 *
 * Границы дня вычисляет интерфейс и передаёт в главный процесс
 * миллисекундами: это единственное место, где известен часовой пояс
 * пользователя, и так «сегодня» не съезжает.
 */

const pad = (value: number): string => String(value).padStart(2, '0');

/** ms → «2026-09-12». */
export function dayKey(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** «2026-09-12» → миллисекунды начала суток. */
export function startOfDay(key: string): number {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0).getTime();
}

export function endOfDay(key: string): number {
  return startOfDay(key) + 24 * 60 * 60 * 1000 - 1;
}

export function addDays(key: string, days: number): string {
  // Плюс час страхует от перехода на летнее время.
  return dayKey(startOfDay(key) + days * 24 * 60 * 60 * 1000 + 60 * 60 * 1000);
}

/** ms → «14:35». */
export function formatClock(ms: number): string {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** ms → «2026-09-12T14:35» для input type="datetime-local". */
export function toLocalInput(ms: number): string {
  const date = new Date(ms);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** «2026-09-12T14:35» → ms. Секунды обнуляются: учёт идёт по минутам. */
export function fromLocalInput(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value);
  if (!match) throw new Error(`Неверная дата и время: ${value}`);
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
    0
  ).getTime();
}

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

/** «2026-09-12» → «12 сентября». */
export function humanDay(key: string): string {
  const date = new Date(startOfDay(key));
  return `${date.getDate()} ${MONTHS[date.getMonth()] ?? ''}`;
}
