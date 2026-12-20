// Запуск из корня проекта (Node.js 22.6+): node --experimental-strip-types scripts/dates.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { rangeFor, shiftRange } from '../src/shared/periods.ts';
import {
  endOfDay,
  startOfDay,
  addDays,
  daysBetween,
  setTimeZone,
  dayKey,
  formatClock,
  currentZone,
  combineDayTime,
  toLocalInput,
  fromLocalInput
} from '../src/shared/dates.ts';

// Часовой пояс задан только для процесса теста, независимо от настроек машины.
process.env.TZ = 'Europe/Berlin';

for (const [day, nextDay, hours] of [
  ['2026-03-29', '2026-03-30', 23],
  ['2026-10-25', '2026-10-26', 25],
  ['2026-12-31', '2027-01-01', 24]
]) {
  test(`Конец дня ${day} при длине суток ${hours} ч`, () => {
    const nextMidnight = startOfDay(nextDay);
    assert.equal(nextMidnight - startOfDay(day), hours * 3_600_000);
    assert.equal(endOfDay(day), nextMidnight - 1);
  });
}

test('Рабочая зона независима от системы и не меняет календарный план', () => {
  const ms = Date.parse('2026-03-28T22:30:00Z');
  setTimeZone('Europe/Moscow');
  assert.equal(dayKey(ms), '2026-03-29');
  assert.equal(formatClock(ms), '01:30');
  assert.equal(formatClock(ms, 'Europe/Berlin'), '23:30');
  assert.equal(endOfDay('2026-03-29') + 1 - startOfDay('2026-03-29'), 24 * 3_600_000);
  setTimeZone('America/New_York');
  assert.equal(dayKey(ms), '2026-03-28');
  assert.equal(addDays('2026-03-28', 2), '2026-03-30');
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.throws(() => setTimeZone('Mars/Unknown'));
  assert.equal(currentZone(), 'America/New_York');
  setTimeZone('system');
});

test('Ручной ввод через полночь и пропущенный весенний час', () => {
  setTimeZone('Europe/Berlin');
  assert.throws(() => combineDayTime('2026-03-29', '02:30'), /перевода часов/);
  const a = combineDayTime('2026-03-28', '23:30');
  const b = combineDayTime('2026-03-29', '03:30');
  assert.equal(b - a, 3 * 3_600_000);
  assert.equal(toLocalInput(b), '2026-03-29T03:30');
  assert.equal(fromLocalInput(toLocalInput(b)), b);
  assert.equal(combineDayTime('2026-10-25', '02:30'), Date.parse('2026-10-25T00:30Z'));
  setTimeZone('system');
});

test('Полчаса перевода и пояс со смещением на 45 минут', () => {
  setTimeZone('Australia/Lord_Howe');
  assert.equal(startOfDay('2026-04-06') - startOfDay('2026-04-05'), 24.5 * 3_600_000);
  setTimeZone('Asia/Kathmandu');
  assert.equal(formatClock(Date.parse('2026-12-01T00:00Z')), '05:45');
  setTimeZone('system');
});

test('Денежные итоги объединяют только записи в одной валюте', async () => {
  const { sumByCurrency } = await import('../src/shared/money.ts');
  assert.deepEqual(
    sumByCurrency([
      { currency: 'USD', amountMinor: 1015 },
      { currency: 'RUB', amountMinor: 100000 },
      { currency: 'USD', amountMinor: 2025 }
    ]),
    [
      { currency: 'USD', amountMinor: 3040 },
      { currency: 'RUB', amountMinor: 100000 }
    ]
  );
});

test('Переходы по календарным периодам сохраняют полные границы', () => {
  for (const [unit, date, from, to] of [
    ['day', '2026-03-28', '2026-03-29', '2026-03-29'],
    ['week', '2026-12-27', '2026-12-28', '2027-01-03'],
    ['month', '2024-01-31', '2024-02-01', '2024-02-29'],
    ['quarter', '2026-11-05', '2027-01-01', '2027-03-31'],
    ['year', '2023-08-31', '2024-01-01', '2024-12-31']
  ]) {
    const current = rangeFor(unit, date);
    const next = shiftRange(unit, current, 1);
    assert.deepEqual(next, { from, to });
    assert.deepEqual(shiftRange(unit, next, -1), current);
  }
});

test('Свой период сдвигается на число дат с учётом обеих границ и смены времени', () => {
  const range = { from: '2026-10-24', to: '2026-10-26' };
  const next = shiftRange('custom', range, 1);
  assert.deepEqual(next, { from: '2026-10-27', to: '2026-10-29' });
  assert.deepEqual(shiftRange('custom', next, -1), range);
  assert.deepEqual(shiftRange('custom', { from: '2026-01-01', to: '2026-01-01' }, -1), {
    from: '2025-12-31',
    to: '2025-12-31'
  });
});
