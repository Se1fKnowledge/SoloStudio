// Запуск из корня проекта (Node.js 22.6+): node --experimental-strip-types scripts/dates.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { endOfDay, startOfDay } from '../src/shared/dates.ts';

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
