// Запуск из корня проекта (Node.js 22.6+): node --experimental-strip-types scripts/dates.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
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
