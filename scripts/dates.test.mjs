// Запуск из корня проекта (Node.js 22.6+): node --experimental-strip-types scripts/dates.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groupProjects,
  projectDefaults,
  projectRanges,
  visibleProjects
} from '../src/shared/project-directory.ts';
import { awaitingByCurrency, clientCashBuckets } from '../src/shared/client-finance.ts';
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

test('Остаток рассчитывается для каждой валюты проекта, переплата в другой валюте его не скрывает', () => {
  assert.deepEqual(
    awaitingByCurrency(
      [
        { currency: 'RUB', amountMinor: 12000 },
        { currency: 'USD', amountMinor: 700 }
      ],
      [
        { currency: 'RUB', amountMinor: 5000 },
        { currency: 'RUB', amountMinor: 2000 },
        { currency: 'USD', amountMinor: 900 }
      ]
    ),
    [{ currency: 'RUB', amountMinor: 5000 }]
  );
});

test('Денежный график включает только выбранную валюту и даты, пустые дни и начальный ноль', () => {
  const rows = [
    { day: '2026-12-01', currency: 'RUB', kind: 'payment', amountMinor: 900000 },
    { day: '2026-12-02', currency: 'RUB', kind: 'expense', amountMinor: 1000 },
    { day: '2026-12-03', currency: 'USD', kind: 'payment', amountMinor: 99900 },
    { day: '2026-12-04', currency: 'RUB', kind: 'payment', amountMinor: 8000 },
    { day: '2026-12-05', currency: 'RUB', kind: 'expense', amountMinor: 2000 },
    { day: '2026-12-06', currency: 'RUB', kind: 'payment', amountMinor: 100000 }
  ];
  const { step, buckets } = clientCashBuckets(rows, 'RUB', {
    from: '2026-12-02',
    to: '2026-12-05'
  });
  assert.equal(step, 'day');
  assert.deepEqual(
    buckets.map((b) => [b.receivedMinor, b.spentMinor, b.cumulativeMinor]),
    [
      [0, 1000, -1000],
      [0, 0, -1000],
      [8000, 0, 7000],
      [0, 2000, 5000]
    ]
  );
  assert.deepEqual(
    clientCashBuckets(rows, 'EUR', { from: '2026-12-02', to: '2026-12-05' }).buckets,
    []
  );
  const all = clientCashBuckets(rows, 'USD', { from: '0001-01-01', to: '2026-12-05' }, true);
  assert.equal(all.buckets[0].from, '2026-12-03');
  assert.equal(all.buckets.at(-1).cumulativeMinor, 99900);
});

test('Границы недель и месяцев обрезаются до выбранного периода без сдвига платежей', () => {
  const rows = [
    { day: '2026-11-25', currency: 'EUR', kind: 'payment', amountMinor: 100 },
    { day: '2026-12-01', currency: 'EUR', kind: 'expense', amountMinor: 200 }
  ];
  const week = clientCashBuckets(rows, 'EUR', { from: '2026-11-25', to: '2026-12-16' });
  assert.equal(week.step, 'week');
  assert.equal(week.buckets[0].from, '2026-11-25');
  assert.equal(week.buckets[0].to, '2026-11-29');
  assert.equal(week.buckets[1].from, '2026-11-30');
  assert.equal(week.buckets.at(-1).to, '2026-12-16');
  const months = clientCashBuckets(rows, 'EUR', { from: '2026-10-05', to: '2027-03-15' });
  assert.equal(months.step, 'month');
  assert.equal(months.buckets[0].from, '2026-10-05');
  assert.equal(months.buckets.at(-1).to, '2027-03-15');
  assert.equal(months.buckets.at(-1).cumulativeMinor, -100);
});

const sampleProject = (
  id,
  clientId,
  clientName,
  currency,
  minutes,
  endsOn,
  totals,
  extra = {}
) => ({
  id,
  clientId,
  clientName,
  name: id,
  currency,
  minutes,
  endsOn,
  totals,
  tags: [],
  completedAt: null,
  pausedAt: null,
  ...extra
});
const fixtureProjects = [
  sampleProject('Каталог', 'b', 'Берег', 'RUB', 120, '2026-12-21', [
    { currency: 'RUB', amountMinor: 120000 }
  ]),
  sampleProject('Поддержка', 'b', 'Берег', 'RUB', 30, null, []),
  sampleProject(
    'Экспорт',
    'i',
    'Искра',
    'USD',
    180,
    '2026-12-30',
    [{ currency: 'USD', amountMinor: 600 }],
    { pausedAt: 1 }
  ),
  sampleProject(
    'Аккаунт',
    'i',
    'Искра',
    'RUB',
    200,
    '2027-01-02',
    [{ currency: 'RUB', amountMinor: 340000 }],
    { completedAt: 1 }
  )
];
test('Проекты: поиск, клиент, статус, валюта, время и срок работают вместе до группировки', () => {
  const f = {
    ...projectDefaults,
    query: 'берег',
    clientId: 'b',
    statuses: ['active'],
    currencies: ['RUB'],
    hoursFrom: '1,5',
    deadlineTo: '2026-12-31'
  };
  assert.deepEqual(
    visibleProjects(fixtureProjects, f).map((x) => x.id),
    ['Каталог']
  );
  const [group] = groupProjects(visibleProjects(fixtureProjects, f));
  assert.deepEqual(
    [group.id, group.name, group.rows.map((x) => x.id)],
    ['b', 'Берег', ['Каталог']]
  );
  assert.deepEqual(
    visibleProjects(fixtureProjects, { ...projectDefaults, withoutDeadline: true }).map(
      (x) => x.id
    ),
    ['Поддержка']
  );
  assert.equal(projectRanges({ ...projectDefaults, hoursFrom: '10', hoursTo: '2' }).badHours, true);
});
test('Проекты: денежная сортировка использует только выбранную валюту, пропуски идут в конце', () => {
  assert.deepEqual(
    visibleProjects(fixtureProjects, {
      ...projectDefaults,
      order: 'amount',
      amountCurrency: 'RUB',
      descending: true
    }).map((x) => x.id),
    ['Аккаунт', 'Каталог', 'Поддержка', 'Экспорт']
  );
  assert.deepEqual(
    visibleProjects(fixtureProjects, {
      ...projectDefaults,
      amountCurrency: 'USD',
      amountFrom: '1'
    }).map((x) => x.id),
    ['Экспорт']
  );
  assert.equal(projectRanges({ ...projectDefaults, amountFrom: '1' }).badAmount, true);
});
