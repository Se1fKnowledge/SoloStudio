import assert from 'node:assert/strict';
import { addDays, dayKey, startOfDay } from '../../src/shared/dates';
import { budgetLevel, outsideProject, projectDeadline } from '../../src/shared/project-billing';
import { createClient, createProject, createTask, updateProject } from '../services/catalog';
import { moveTask } from '../services/board';
import { financeSummary, savePayment } from '../services/finance';
import { projectDetail, setProjectCompleted, listProjectCards } from '../services/overview';
import { createManualSession } from '../services/sessions';
import { issueReport, buildReport, getReport, revokeReport } from '../services/reports';
import { previewRateChange } from '../services/billing';
import type { TaskInput } from '../../src/shared/ipc-api';

export function projectBillingChecks() {
  const clientId = createClient({
    name: 'Договоры',
    contact: '',
    links: '',
    note: '',
    avatar: null,
    tagIds: []
  }).id;
  const today = dayKey(Date.now());
  const range = { from: addDays(today, -60), to: today };
  const start = startOfDay(range.from) + 36000000;
  const base = {
    name: 'Мастерская',
    clientId,
    currency: 'RUB',
    rate: '2000',
    budget: '120000',
    fixedFee: '100000',
    startsOn: range.from,
    endsOn: today,
    note: '',
    plannedMinutes: 2400
  };
  const fixed = createProject({ ...base, billingMode: 'fixed' });
  const mixed = createProject({ ...base, billingMode: 'mixed' });
  const hourly = createProject({ ...base, billingMode: 'hourly' });
  assert.equal(hourly.fixedFeeMinor, null);
  assert.equal(fixed.rateMinorPerHour, null);
  assert.equal(fixed.budgetMinor, null);
  assert.equal(fixed.plannedMinutes, 2400);
  assert.throws(() => createProject({ ...base, billingMode: 'fixed', fixedFee: '' }));
  const input: TaskInput = {
    projectId: mixed.id,
    title: 'Доплата',
    description: '',
    status: 'review',
    priority: 'normal',
    estimateMinutes: null,
    isBillable: true,
    fixedPrice: '15000',
    plannedFrom: null,
    plannedTo: null
  };
  const extra = createTask(input);
  const included = createTask({ ...input, includedInFee: true, title: 'Макеты' });
  const noCharge = createTask({ ...input, isBillable: false, title: 'Подарок' });
  const hours = createTask({ ...input, fixedPrice: '', title: 'Поддержка' });
  const basic = createTask({ ...input, projectId: fixed.id, title: 'Исследования' });
  const work = (n: number, projectId: string, taskId: string | null, amount = '9999') =>
    createManualSession({
      startedAt: start + n * 6 * 3600000,
      endedAt: start + (n * 6 + 5) * 3600000,
      projectId,
      taskId,
      isBillable: true,
      note: '',
      amount,
      tagIds: []
    });
  assert.equal(work(0, fixed.id, basic.id).amountMinor, 0);
  assert.equal(work(1, fixed.id, null).amountMinor, 0);
  assert.equal(work(2, mixed.id, included.id).amountMinor, 0);
  assert.equal(work(3, mixed.id, noCharge.id).isBillable, 0);
  assert.equal(work(4, mixed.id, hours.id, '').amountMinor, 1000000);
  assert.equal(work(5, hourly.id, null, '').amountMinor, 1000000);
  assert.throws(() =>
    previewRateChange({
      projectId: fixed.id,
      rate: '1',
      scope: 'all',
      from: null,
      to: null,
      note: '',
      effectiveFrom: today
    })
  );
  assert.equal(projectDetail(fixed.id, 'all').totalMinutes, 600);
  assert.equal(projectDetail(fixed.id, 'all').earnedMinor, 0);
  setProjectCompleted(fixed.id, true);
  assert.equal(projectDetail(fixed.id, 'all').earnedMinor, 10000000);
  const invoice = {
    projectId: fixed.id,
    range: { from: today, to: today },
    includeNonBillable: false
  };
  const fee = issueReport(invoice);
  assert.equal(fee.minutes, 0);
  assert.equal(fee.totals[0]?.amountMinor, 10000000);
  assert.throws(() =>
    updateProject(fixed.id, { ...base, billingMode: 'fixed', fixedFee: '101000' })
  );
  const summary = () => projectDetail(mixed.id, 'all');
  savePayment(null, { projectId: mixed.id, paidOn: today, amount: '50000', note: 'Аванс' });
  assert.equal(summary().paidMinor - summary().earnedMinor, 4000000);
  moveTask(extra.id, 'done', 0);
  assert.equal(summary().earnedMinor, 2500000);
  const completed = setProjectCompleted(mixed.id, true).completedAt;
  assert.equal(setProjectCompleted(mixed.id, true).completedAt, completed);
  const request = { ...invoice, projectId: mixed.id, range };
  assert.equal(summary().earnedMinor, 12500000);
  assert.equal(
    financeSummary(range, { projectId: mixed.id, clientId: null }).buckets[0]?.earnedMinor,
    12500000
  );
  const old = { from: range.from, to: addDays(today, -1) };
  const card = listProjectCards(old, clientId).find((row) => row.id === mixed.id);
  assert.equal(card?.earnedMinor, 12500000);
  assert.equal(card.totals[0]?.amountMinor, 1000000);
  const report = issueReport(request);
  assert.equal(report.totals[0]?.amountMinor, 12500000);
  assert.ok(report.reportId);
  assert.equal(buildReport(request).tasks.length, 0);
  setProjectCompleted(mixed.id, false);
  assert.equal(summary().earnedMinor, 2500000);
  moveTask(extra.id, 'doing', 0);
  assert.equal(summary().earnedMinor, 1000000);
  assert.equal(summary().paidMinor, 5000000);
  moveTask(extra.id, 'done', 0);
  setProjectCompleted(mixed.id, true);
  assert.equal(summary().earnedMinor, 12500000);
  assert.throws(() => issueReport(request));
  assert.deepEqual(getReport(report.reportId), report);
  revokeReport(report.reportId);
  assert.equal(buildReport(request).totals[0]?.amountMinor, 12500000);
  assert.deepEqual(
    [79, 80, 90, 100, 110].map((spent) => budgetLevel(spent, 100)),
    [0, 80, 90, 100, 100]
  );
  assert.ok(outsideProject(today, today, range.from, today));
  assert.equal(projectDeadline(addDays(today, -1), today), 'Просрочен на 1 дн.');
  return { contract: 100000, extras: 25000, advance: 50000, issuedOnce: true };
}
