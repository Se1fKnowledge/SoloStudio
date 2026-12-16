/**
 * Работа с датами в местном часовом поясе.
 *
 * Границы дня вычисляет интерфейс и передаёт в главный процесс
 * миллисекундами: это единственное место, где известен часовой пояс
 * пользователя, и так «сегодня» не съезжает.
 */

const pad = (value: number): string => String(value).padStart(2, '0');

export const DAY_MINUTES = 24 * 60;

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
  // При переводе часов до следующей местной полуночи может пройти 23 или 25 часов.
  const date = new Date(startOfDay(key));
  return date.setHours(24, 0, 0, 0) - 1;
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

/** Сколько минут прошло с начала суток по настенным часам. */
export function minutesOfDay(ms: number): number {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
}

/** Минуты от начала суток → «14:35». */
export function formatMinutesOfDay(minutes: number): string {
  const whole = Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes)));
  return `${pad(Math.floor(whole / 60) % 24)}:${pad(whole % 60)}`;
}

/**
 * День плюс время → миллисекунды.
 *
 * Учёт времени ведётся в пределах суток, поэтому в формах указывается день
 * и два времени, а не две полные даты. Отрезок, перешедший через полночь,
 * получает следующий день на стороне вызывающего кода.
 */
export function combineDayTime(day: string, time: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) throw new Error(`Неверное время: ${time}`);
  return startOfDay(day) + Number(match[1]) * 60 * 60 * 1000 + Number(match[2]) * 60 * 1000;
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

const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** «2026-09-12» → «12 сентября». */
export function humanDay(key: string): string {
  const date = new Date(startOfDay(key));
  return `${date.getDate()} ${MONTHS[date.getMonth()] ?? ''}`;
}

/** «2026-09-12» → «сб». */
export function weekdayShort(key: string): string {
  return WEEKDAYS[new Date(startOfDay(key)).getDay()] ?? '';
}

/** «2026-09-12» → «12.09». */
export function shortDay(key: string): string {
  const date = new Date(startOfDay(key));
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}`;
}

/** Понедельник недели, в которую попал день: неделя начинается с понедельника. */
export function startOfWeek(key: string): string {
  const weekday = new Date(startOfDay(key)).getDay();
  return addDays(key, weekday === 0 ? -6 : 1 - weekday);
}

/** Семь дней недели, начиная с её первого дня. */
export function weekDays(start: string): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(start, offset));
}

/** «15–21 сентября» или «29 сентября — 5 октября», если неделя на стыке месяцев. */
export function humanWeek(start: string): string {
  const from = new Date(startOfDay(start));
  const to = new Date(startOfDay(addDays(start, 6)));
  if (from.getMonth() === to.getMonth()) {
    return `${from.getDate()}–${to.getDate()} ${MONTHS[to.getMonth()] ?? ''}`;
  }
  return (
    `${from.getDate()} ${MONTHS[from.getMonth()] ?? ''} — ` +
    `${to.getDate()} ${MONTHS[to.getMonth()] ?? ''}`
  );
}
