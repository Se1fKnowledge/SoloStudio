import { Temporal } from '@js-temporal/polyfill';

// В каждом процессе одна рабочая зона. Даты плана остаются календарными,
// записи таймера — абсолютными моментами, даже если пользователь путешествует.
let selected = 'system';
export const DAY_MINUTES = 1440;
const pad = (n: number): string => String(n).padStart(2, '0');

export function validZone(zone: string): boolean {
  if (zone === 'system') return true;
  if (typeof zone !== 'string' || !/^[A-Za-z][\w.+/-]*$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('ru', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function setTimeZone(zone: string): void {
  if (!validZone(zone)) throw new Error('Неизвестный часовой пояс');
  selected = zone;
}

export function currentZone(): string {
  return selected === 'system' ? Temporal.Now.timeZoneId() : selected;
}

function zoned(ms: number, zone = currentZone()): Temporal.ZonedDateTime {
  return Temporal.Instant.fromEpochMilliseconds(Math.trunc(ms)).toZonedDateTimeISO(zone);
}

export function dayKey(ms: number, zone?: string): string {
  return zoned(ms, zone).toPlainDate().toString();
}

export function startOfDay(key: string): number {
  return Temporal.PlainDate.from(key).toZonedDateTime(currentZone()).epochMilliseconds;
}

export function endOfDay(key: string): number {
  return startOfDay(addDays(key, 1)) - 1;
}

export function addDays(key: string, days: number): string {
  return Temporal.PlainDate.from(key).add({ days }).toString();
}

export function isCalendarDay(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  try {
    return Temporal.PlainDate.from(key).toString() === key;
  } catch {
    return false;
  }
}

export function daysBetween(from: string, to: string): number {
  return Temporal.PlainDate.from(from).until(to).days;
}

export function formatClock(ms: number, zone?: string): string {
  return formatMinutesOfDay(minutesOfDay(ms, zone));
}

export function minutesOfDay(ms: number, zone?: string): number {
  const local = zoned(ms, zone);
  return local.hour * 60 + local.minute;
}

export function formatMinutesOfDay(minutes: number): string {
  const whole = Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes)));
  return `${pad(Math.floor(whole / 60) % 24)}:${pad(whole % 60)}`;
}

/** При повторе часа выбираем первое вхождение. Несуществующее время не сдвигаем молча. */
export function combineDayTime(day: string, time: string): number {
  if (!/^\d\d:\d\d$/.test(time)) throw new Error('Введите время в формате ЧЧ:ММ');
  const local = Temporal.PlainDateTime.from(`${day}T${time}`);
  const moment = local.toZonedDateTime(currentZone());
  if (!local.equals(moment.toPlainDateTime())) {
    throw new Error('Такого местного времени нет из-за перевода часов');
  }
  return moment.epochMilliseconds;
}

export function toLocalInput(ms: number): string {
  return `${dayKey(ms)}T${formatClock(ms)}`;
}

export function fromLocalInput(value: string): number {
  return combineDayTime(value.slice(0, 10), value.slice(11));
}

const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря'
];
const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

export function humanDay(key: string): string {
  if (!key) return '—';
  return `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1] ?? ''}`;
}

export function weekdayShort(key: string): string {
  return WEEKDAYS[Temporal.PlainDate.from(key).dayOfWeek - 1] ?? '';
}

export function shortDay(key: string): string {
  return `${key.slice(8, 10)}.${key.slice(5, 7)}`;
}

export function startOfWeek(key: string): string {
  const date = Temporal.PlainDate.from(key);
  return date.subtract({ days: date.dayOfWeek - 1 }).toString();
}

export function weekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function humanWeek(start: string): string {
  const end = addDays(start, 6);
  return start.slice(0, 7) === end.slice(0, 7)
    ? `${Number(start.slice(8))}–${humanDay(end)}`
    : `${humanDay(start)} — ${humanDay(end)}`;
}
