import assert from 'node:assert/strict';
import { addDays, dayKey, startOfDay } from '../../src/shared/dates';
import type { TaskInput } from '../../src/shared/ipc-api';
import { createClient, createProject, createTask, updateTask } from '../services/catalog';
import { listBoard, moveTask, setTaskBillable } from '../services/board';
import { createManualSession, listSessions, updateSession } from '../services/sessions';
import { startTimer, stopTimer } from '../services/timer';
import { applyRateChange } from '../services/billing';
import { earningsByTask, listProjectCards, projectDetail } from '../services/overview';
import { financeSummary, incomeChart, projectEfficiency, savePayment } from '../services/finance';
import { getReport, issueReport } from '../services/reports';

/** Запускается только в новом временном профиле сценария workflow. Суммы в копейках. */
export function fixedPriceChecks() {
  const client = createClient({
    name: 'Проба',
    contact: '',
    links: '',
    avatar: null,
    note: '',
    tagIds: []
  });
  const project = createProject({
    clientId: client.id,
    name: 'Оплата задач',
    note: '',
    currency: 'RUB',
    billingMode: 'mixed',
    rate: '1800',
    fixedFee: '',
    budget: '',
    startsOn: null,
    endsOn: null
  });
  const projectId = project.id;
  const scope = { projectId, clientId: null };
  const input: TaskInput = {
    projectId,
    title: 'Правка',
    description: '',
    status: 'review',
    priority: 'normal',
    isBillable: true,
    estimateMinutes: null,
    fixedPrice: '5000',
    plannedFrom: null,
    plannedTo: null
  };
  const task = createTask(input);
  const today = dayKey(Date.now());
  const range = { from: addDays(today, -7), to: addDays(today, 1) };
  const start = startOfDay(addDays(today, -3)) + 9 * 3600000;
  const manual = {
    taskId: task.id,
    projectId,
    note: '',
    isBillable: true,
    tagIds: [],
    startedAt: start,
    endedAt: start + 45 * 60000,
    amount: ''
  };
  const first = createManualSession(manual);
  const active = startTimer({
    taskId: task.id,
    confirmed: true,
    plan: { mode: 'unlimited' },
    note: '',
    isBillable: true
  });
  const second = stopTimer(active.startedAt + 30 * 60000);
  assert.ok(second);
  assert.deepEqual([first.minutes, second.minutes], [45, 30]);
  for (const row of [first, second]) {
    assert.equal(row.rateSource, 'fixed');
    assert.equal(row.rateMinorPerHour, null);
    assert.equal(row.amountMinor, 0);
  }
  // Даже устаревшая форма не должна записать вторую цену за отрезок.
  const edited = updateSession(first.id, { ...manual, amount: '5000', note: 'Правка текста' });
  assert.equal(edited.amountMinor, 0);
  assert.equal(edited.isAmountOverridden, 0);
  const card = listBoard({ projectId, tagId: null, billableOnly: false })[0];
  assert.deepEqual(
    [card?.fixedPriceMinor, card?.currency, card?.loggedMinutes],
    [500000, 'RUB', 75]
  );

  function checkTotals(expected: number, paid: number) {
    const detail = projectDetail(projectId, 'all');
    assert.equal(detail.minutes, 75);
    assert.equal(detail.totals[0]?.amountMinor, expected);
    assert.equal(detail.tasks[0]?.totals[0]?.amountMinor, expected);
    assert.equal(listProjectCards('all', client.id)[0]?.totals[0]?.amountMinor, expected);
    assert.equal(earningsByTask(projectId, 'all')[0]?.amountMinor, expected);
    const bucket = financeSummary(range, scope).buckets[0];
    assert.equal(bucket?.earnedMinor, expected);
    assert.equal(bucket.paidMinor, paid);
    assert.equal(bucket.minutes, 75);
    assert.equal(projectEfficiency(range, scope)[0]?.earnedMinor, expected);
    const chart = incomeChart(range, scope, 'day').currencies[0];
    assert.equal(chart?.series[0]?.amountMinor, expected);
    assert.equal(
      chart.columns.flat().reduce((sum, part) => sum + part.amountMinor, 0),
      expected
    );
    return bucket.earnedMinor;
  }

  const review = checkTotals(0, 0);
  moveTask(task.id, 'done', 0);
  const done = checkTotals(500000, 0);
  const completed = projectDetail(projectId, 'all').tasks[0]?.completedAt;
  assert.ok(completed);
  moveTask(task.id, 'done', 0);
  assert.equal(updateTask(task.id, { ...input, status: 'done' }).completedAt, completed);
  assert.equal(
    financeSummary({ from: range.from, to: addDays(today, -1) }, scope).buckets[0]?.earnedMinor,
    0
  );
  savePayment(null, { projectId, paidOn: today, amount: '300', note: 'Аванс' });
  setTaskBillable(task.id, false);
  checkTotals(0, 30000);
  setTaskBillable(task.id, true);
  checkTotals(500000, 30000);
  const repriced = applyRateChange({
    projectId,
    rate: '2000',
    effectiveFrom: today,
    scope: 'all',
    from: null,
    to: null,
    note: ''
  });
  assert.equal(repriced.sessions, 0);
  assert.equal(repriced.skippedFixed, 2);
  const issued = issueReport({ projectId, range, includeNonBillable: false });
  assert.ok(issued.reportId);
  const before = getReport(issued.reportId);
  const records = () =>
    listSessions(0, Date.now() + 86400000).filter((row) => row.taskId === task.id);
  const frozen = records();
  assert.equal(frozen.length, 2);
  assert.ok(frozen.every((row) => row.amountMinor === 0 && row.state === 'invoiced'));
  moveTask(task.id, 'doing', 0);
  const reopened = checkTotals(0, 30000);
  updateTask(task.id, { ...input, status: 'done' });
  checkTotals(500000, 30000);
  assert.deepEqual(records(), frozen);
  assert.deepEqual(getReport(issued.reportId), before);

  const hourlyInput = { ...input, title: 'Почасовая работа', fixedPrice: '' };
  const hourly = createTask(hourlyInput);
  const hour = createManualSession({
    ...manual,
    taskId: hourly.id,
    startedAt: start - 3600000,
    endedAt: start
  });
  assert.equal(hour.amountMinor, 200000);
  assert.equal(projectDetail(projectId, 'all').totals[0]?.amountMinor, 700000);
  // Старая запись с ненулевой стоимостью не пересчитывается и не дублируется.
  updateTask(hourly.id, { ...hourlyInput, status: 'done', fixedPrice: '5000' });
  const history = projectDetail(projectId, 'all');
  assert.equal(history.totals[0]?.amountMinor, 700000);
  assert.equal(history.tasks.find((row) => row.id === hourly.id)?.hasTimeCharges, true);
  assert.equal(history.tasks.find((row) => row.id === task.id)?.hasTimeCharges, false);
  assert.equal(listSessions(hour.startedAt, hour.startedAt)[0]?.amountMinor, 200000);
  return { review, done, reopened, hourly: hour.amountMinor, minutes: 75, reportPreserved: true };
}
