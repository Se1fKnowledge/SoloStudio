'use strict';
// Работа со временем. Все метки — миллисекунды epoch; отображение — в локальной зоне.
// БТ-1: учёт ведётся с точностью до минуты (округление длительности half-up).

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function now() {
  return Date.now();
}

/** Длительность интервала в целых минутах, half-up. */
function minutesBetween(startMs, endMs) {
  const ms = Math.max(0, Math.trunc(endMs) - Math.trunc(startMs));
  const whole = Math.floor(ms / MINUTE);
  const rem = ms - whole * MINUTE;
  return rem * 2 >= MINUTE ? whole + 1 : whole;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** ms -> 'YYYY-MM-DD' в локальной зоне */
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' -> ms начала суток в локальной зоне */
function startOfDay(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

function endOfDay(key) {
  return startOfDay(key) + DAY - 1;
}

/** ms -> 'YYYY-MM-DDTHH:mm' для <input type="datetime-local"> */
function toLocalInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 'YYYY-MM-DDTHH:mm' -> ms */
function fromLocalInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(value || ''));
  if (!m) throw new Error('Неверная дата/время: ' + value);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime();
}

// Названия месяцев зашиты намеренно: на некоторых сборках Node (small-icu,
// часть дистрибутивов Linux) toLocaleDateString('ru-RU') молча выдаёт
// английские месяцы, а это документ, который уходит заказчику.
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн',
  'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** ms -> '4 сентября 2026 г.' */
function formatDateRu(ms) {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]} ${d.getFullYear()} г.`;
}

/** 'YYYY-MM-DD' -> '4 сен' */
function formatDayShortRu(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

/** ms -> '04.09.2026, 12:06' — без зависимости от локали в системе */
function formatStampRu(ms) {
  const d = new Date(ms);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 185 -> '3 ч 05 мин' */
function formatMinutes(minutes) {
  const total = Math.max(0, Math.trunc(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} мин`;
  return `${h} ч ${pad(m)} мин`;
}

/** ms -> 'ЧЧ:ММ' */
function formatClock(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Понедельник недели, содержащей ms. */
function startOfWeek(ms) {
  const d = new Date(ms);
  const dow = (d.getDay() + 6) % 7; // 0 = понедельник
  return startOfDay(dayKey(d.getTime() - dow * DAY));
}

function addDays(key, n) {
  return dayKey(startOfDay(key) + n * DAY + HOUR); // +1ч страхует от перехода на летнее время
}

/** Список 'YYYY-MM-DD' от from до to включительно. */
function dayRange(fromKey, toKey) {
  const out = [];
  let cur = fromKey;
  let guard = 0;
  while (guard++ < 400) {
    out.push(cur);
    if (cur === toKey) break;
    cur = addDays(cur, 1);
  }
  return out;
}

module.exports = {
  MINUTE, HOUR, DAY,
  now, minutesBetween, dayKey, startOfDay, endOfDay,
  toLocalInput, fromLocalInput, formatMinutes, formatClock,
  formatDateRu, formatDayShortRu, formatStampRu,
  startOfWeek, addDays, dayRange
};
