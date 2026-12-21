import { getSettings } from './settings';
import { hourlyRate } from './rates';
import { clientEarnings } from '../../src/shared/client-profile';
import { tagsByOwner, tagsByTask } from './tags';
import { fixedEarnings, taskTimeCharges } from './fixed-earnings';
import { sumByCurrency } from '../../src/shared/money';
import { awaitingByCurrency } from '../../src/shared/client-finance';
import { dayKey, startOfDay, endOfDay, isCalendarDay } from '../../src/shared/dates';
import { and, asc, eq, exists, getTableColumns, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, projects, tasks, workSessions, payments } from '../db/schema';
import type {
  ReportTotal,
  ActivityRow,
  ClientCard,
  ClientDetail,
  EarningSlice,
  Period,
  ProjectCard,
  ProjectDetail,
  ProjectRow
} from '../../src/shared/ipc-api';

/**
 * Сводки по клиентам и проектам.
 *
 * Здесь живут ответы на вопросы «сколько принёс этот клиент» и «сколько ушло
 * времени на проект». Отрезки хранят снимок ставки и стоимости (БП1).
 * Фиксированная цена учитывается отдельно на дату завершения задачи.
 *
 * Деньги не конвертируются между валютами: у каждого проекта своя, и сложить
 * рубли с долларами система не пытается — в спецификации конвертации нет, а
 * молча посчитанный курс был бы враньём. Суммы разных валют показываются
 * раздельно.
 */

/** Границы периода в миллисекундах. `null` — без ограничения. */
export function periodBounds(period: Period, now = Date.now()): { from: number; to: number } {
  if (typeof period !== 'string') {
    if (!isCalendarDay(period.from) || !isCalendarDay(period.to) || period.from > period.to)
      throw new Error('Проверьте границы периода');
    return { from: startOfDay(period.from), to: endOfDay(period.to) };
  }
  const today = dayKey(now);
  const year = today.slice(0, 4);
  const month = Number(today.slice(5, 7));
  if (period === 'month') return { from: startOfDay(today.slice(0, 7) + '-01'), to: now };
  if (period === 'quarter') {
    const first = Math.floor((month - 1) / 3) * 3 + 1;
    return { from: startOfDay(year + '-' + String(first).padStart(2, '0') + '-01'), to: now };
  }
  if (period === 'year') return { from: startOfDay(year + '-01-01'), to: now };
  return { from: 0, to: now };
}

interface Totals {
  minutesByCurrency: Map<string, number>;
  minutes: number;
  totals: ReportTotal[];
  lastActivityAt: number | null;
}

function emptyTotals(): Totals {
  return { minutesByCurrency: new Map(), minutes: 0, totals: [], lastActivityAt: null };
}

/**
 * Итоги по рабочим сессиям за период, разложенные по проектам.
 *
 * Сессии и завершённые задачи выбираются сразу для всего экрана.
 */
function totalsByProject(from: number, to: number): Map<string, Totals> {
  const db = openDatabase();
  const rows = db
    .select({
      projectId: workSessions.projectId,
      currency: workSessions.currency,
      minutes: sql<number>`sum(${workSessions.minutes})`,
      amount: sql<number>`sum(case when ${workSessions.isBillable} = 1 then ${workSessions.amountMinor} else 0 end)`,
      last: sql<number>`max(${workSessions.startedAt})`
    })
    .from(workSessions)
    .where(and(gte(workSessions.startedAt, from), lte(workSessions.startedAt, to)))
    .groupBy(workSessions.projectId, workSessions.currency)
    .all();

  const result = new Map<string, Totals>();
  for (const row of rows) {
    if (row.projectId === null) continue;
    const value = result.get(row.projectId) ?? emptyTotals();
    value.minutes += Number(row.minutes) || 0;
    value.minutesByCurrency.set(row.currency, Number(row.minutes) || 0);
    value.totals.push({ currency: row.currency, amountMinor: Number(row.amount) || 0 });
    value.lastActivityAt = Math.max(value.lastActivityAt ?? 0, Number(row.last)) || null;
    result.set(row.projectId, value);
  }
  for (const { projectId, currency, amountMinor } of fixedEarnings(from, to)) {
    const value = result.get(projectId) ?? emptyTotals();
    value.totals = sumByCurrency([...value.totals, { currency, amountMinor }]);
    result.set(projectId, value);
  }
  return result;
}

/** Список клиентов с тем, что по ним заработано и сколько на них ушло времени. */
export function listClientCards(period: Period): ClientCard[] {
  const db = openDatabase();
  const now = Date.now();
  const { from, to } = periodBounds(period, now);
  const cutoff = Math.min(to, now);
  const awaitingAsOf = dayKey(cutoff);
  const firstDay = dayKey(from);

  const clientRows = db
    .select()
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.name))
    .all();

  const projectRows = db.select().from(projects).where(isNull(projects.archivedAt)).all();
  const totals = totalsByProject(from, to);
  const throughCutoff = period === 'all' ? totals : totalsByProject(0, cutoff);
  const receivedByProject = new Map<string, ReportTotal[]>();
  const paidThroughCutoff = new Map<string, ReportTotal[]>();
  const paymentsThroughCutoff = db
    .select({
      projectId: payments.projectId,
      currency: payments.currency,
      all: sql<number>`sum(${payments.amountMinor})`,
      inPeriod: sql<number>`sum(case when ${payments.paidOn} >= ${firstDay} then ${payments.amountMinor} else 0 end)`
    })
    .from(payments)
    .innerJoin(projects, eq(projects.id, payments.projectId))
    .where(and(isNull(projects.archivedAt), lte(payments.paidOn, awaitingAsOf)))
    .groupBy(payments.projectId, payments.currency)
    .all();
  for (const row of paymentsThroughCutoff) {
    const upTo = paidThroughCutoff.get(row.projectId) ?? [];
    upTo.push({ currency: row.currency, amountMinor: Number(row.all) });
    paidThroughCutoff.set(row.projectId, upTo);
    if (row.inPeriod) {
      const inPeriod = receivedByProject.get(row.projectId) ?? [];
      inPeriod.push({ currency: row.currency, amountMinor: Number(row.inPeriod) });
      receivedByProject.set(row.projectId, inPeriod);
    }
  }
  const tagMap = tagsByOwner(
    'client',
    clientRows.map((row) => row.id)
  );

  const lastTasks = new Map(
    db
      .select({
        clientId: projects.clientId,
        stamp: sql<number>`max(${tasks.createdAt})`
      })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          isNull(tasks.archivedAt),
          isNull(projects.archivedAt),
          gte(tasks.createdAt, from),
          lte(tasks.createdAt, to)
        )
      )
      .groupBy(projects.clientId)
      .all()
      .map((row) => [row.clientId, row.stamp])
  );

  return clientRows.map((client) => {
    const own = projectRows.filter((project) => project.clientId === client.id);
    const sums = emptyTotals();
    for (const project of own) {
      const value = totals.get(project.id);
      if (!value) continue;
      sums.minutes += value.minutes;
      for (const [code, minutes] of value.minutesByCurrency) {
        sums.minutesByCurrency.set(code, (sums.minutesByCurrency.get(code) ?? 0) + minutes);
      }
      sums.totals.push(...value.totals);
      sums.lastActivityAt = Math.max(sums.lastActivityAt ?? 0, value.lastActivityAt ?? 0) || null;
    }

    const earnings = sumByCurrency(sums.totals);
    // Время учитываем целиком, в том числе неоплачиваемое. Каждая валюта
    // сравнивается только с её собственными минутами за выбранный период.
    const hourly = earnings.flatMap(({ currency, amountMinor }) => {
      const minutes = sums.minutesByCurrency.get(currency) ?? 0;
      return minutes ? [{ currency, amountMinor: Math.round((amountMinor * 60) / minutes) }] : [];
    });
    return {
      ...client,
      lastTaskAt: lastTasks.get(client.id) ?? null,
      hourly,
      projectsCount: own.length,
      activeProjectsCount: own.filter((project) => project.completedAt === null).length,
      minutes: sums.minutes,
      totals: earnings,
      received: sumByCurrency(own.flatMap((project) => receivedByProject.get(project.id) ?? [])),
      awaiting: sumByCurrency(
        own.flatMap((project) =>
          awaitingByCurrency(
            throughCutoff.get(project.id)?.totals ?? [],
            paidThroughCutoff.get(project.id) ?? []
          )
        )
      ),
      awaitingAsOf,
      lastActivityAt: sums.lastActivityAt,
      tags: tagMap.get(client.id) ?? []
    };
  });
}

/** Карточка клиента: он сам, его теги, его проекты и итоги по ним. */
export function clientDetail(id: string, period: Period): ClientDetail {
  const db = openDatabase();
  const { from, to } = periodBounds(period);

  const client = db.select().from(clients).where(eq(clients.id, id)).get();
  if (!client) throw new Error('Клиент не найден');

  const totals = totalsByProject(from, to);
  const own = db
    .select()
    .from(projects)
    .where(and(eq(projects.clientId, id), isNull(projects.archivedAt)))
    .orderBy(asc(projects.name))
    .all();

  return {
    ...client,
    tags: tagsByOwner('client', [id]).get(id) ?? [],
    projects: own.map((project) => {
      const value = totals.get(project.id) ?? emptyTotals();
      return {
        id: project.id,
        name: project.name,
        currency: project.currency,
        completedAt: project.completedAt,
        pausedAt: project.pausedAt,
        minutes: value.minutes,
        totals: value.totals
      };
    })
  };
}

/** Доли клиентов в заработке за период — для круговой диаграммы. */
export function earningsByClient(period: Period): EarningSlice[] {
  return clientEarnings(listClientCards(period));
}

/** Активность по дням за период: сколько часов и денег вышло в каждый день. */
export function activityByDay(period: Period, clientId: string | string[] | null): ActivityRow[] {
  const db = openDatabase();
  const { from, to } = periodBounds(period);

  const selected = clientId === null ? null : Array.isArray(clientId) ? clientId : [clientId];
  if (selected?.length === 0) return [];
  const rows = db
    .select({ session: workSessions })
    .from(workSessions)
    .leftJoin(projects, eq(workSessions.projectId, projects.id))
    .where(
      and(
        gte(workSessions.startedAt, from),
        lte(workSessions.startedAt, to),
        selected ? inArray(projects.clientId, selected) : undefined
      )
    )
    .all();

  const byDay = new Map<string, ActivityRow>();
  for (const row of rows) {
    const key = dayKey(row.session.startedAt);

    const entry: ActivityRow = byDay.get(key) ?? { day: key, minutes: 0, totals: [], sessions: 0 };
    entry.minutes += row.session.minutes;
    if (row.session.isBillable === 1) {
      const { amountMinor, currency } = row.session;
      entry.totals = sumByCurrency([...entry.totals, { amountMinor, currency }]);
    }
    entry.sessions += 1;
    byDay.set(key, entry);
  }

  const ids = selected
    ? db
        .select({ id: projects.id })
        .from(projects)
        .where(inArray(projects.clientId, selected))
        .all()
        .map((row) => row.id)
    : null;
  for (const { earnedAt, currency, amountMinor } of fixedEarnings(from, to, ids)) {
    const key = dayKey(earnedAt);
    const entry: ActivityRow = byDay.get(key) ?? { day: key, minutes: 0, totals: [], sessions: 0 };
    entry.totals = sumByCurrency([...entry.totals, { currency, amountMinor }]);
    byDay.set(key, entry);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

/** Список проектов с итогами, границами работ и признаком завершённости. */
export function listProjectCards(period: Period, clientId: string | null): ProjectCard[] {
  const db = openDatabase();
  const { from, to } = periodBounds(period);
  const totals = totalsByProject(from, to);

  const defaultRate = getSettings().defaultRateMinorPerHour;
  const lifetime = period === 'all' ? totals : totalsByProject(0, Date.now());
  const conditions = [isNull(projects.archivedAt), isNull(clients.archivedAt)];
  if (clientId !== null) conditions.push(eq(projects.clientId, clientId));

  const rows = db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(...conditions))
    .orderBy(asc(clients.name), asc(projects.name))
    .all();

  const ids = rows.map((row) => row.project.id);
  const bounds = workBounds(ids);
  const tagMap = tagsByOwner('project', ids);

  return rows.map((row) => {
    const value = totals.get(row.project.id) ?? emptyTotals();
    const span = bounds.get(row.project.id) ?? { firstAt: null, lastAt: null };

    return {
      ...(row.project as ProjectRow),
      clientName: row.clientName,
      earnedMinor:
        lifetime.get(row.project.id)?.totals.find((t) => t.currency === row.project.currency)
          ?.amountMinor ?? 0,
      tags: tagMap.get(row.project.id) ?? [],
      minutes: value.minutes,
      totals: value.totals,
      /** Оплачиваемый ли проект: у него есть ставка или фиксированная сумма. */
      isBillable:
        row.project.rateMinorPerHour !== null ||
        row.project.fixedFeeMinor !== null ||
        defaultRate > 0,
      // Границы работ: от начала (своя дата проекта или первая сессия) до
      // последней активности — задачи или сессии.
      firstAt: span.firstAt,
      lastAt: span.lastAt,
      tasksCount: countTasks(row.project.id)
    };
  });
}

function countTasks(projectId: string): number {
  const db = openDatabase();
  const rows = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt)))
    .all();
  return rows.length;
}

/** Первая и последняя учтённая работа по каждому проекту. */
function workBounds(ids: string[]): Map<string, { firstAt: number | null; lastAt: number | null }> {
  const result = new Map<string, { firstAt: number | null; lastAt: number | null }>();
  if (ids.length === 0) return result;

  const db = openDatabase();
  const rows = db
    .select({
      projectId: workSessions.projectId,
      first: sql<number>`min(${workSessions.startedAt})`,
      last: sql<number>`max(${workSessions.startedAt})`
    })
    .from(workSessions)
    .where(inArray(workSessions.projectId, ids))
    .groupBy(workSessions.projectId)
    .all();

  for (const row of rows) {
    if (row.projectId === null) continue;
    result.set(row.projectId, {
      firstAt: row.first === null ? null : Number(row.first),
      lastAt: row.last === null ? null : Number(row.last)
    });
  }
  return result;
}

/** Карточка проекта: он сам, его задачи и итоги по каждой. */
export function projectDetail(id: string, period: Period): ProjectDetail {
  const db = openDatabase();
  const { from, to } = periodBounds(period);

  const row = db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, id))
    .get();
  if (!row) throw new Error('Проект не найден');

  const taskRows = db
    .select({
      ...getTableColumns(tasks),
      hasTimeCharges: exists(taskTimeCharges()).mapWith(Boolean)
    })
    .from(tasks)
    .where(and(eq(tasks.projectId, id), isNull(tasks.archivedAt)))
    .orderBy(asc(tasks.boardOrder))
    .all();

  const sessions = db
    .select()
    .from(workSessions)
    .where(
      and(
        eq(workSessions.projectId, id),
        gte(workSessions.startedAt, from),
        lte(workSessions.startedAt, to)
      )
    )
    .all();

  const byTask = new Map<string, Totals>();
  const totals: ReportTotal[] = [];
  let minutes = 0;
  for (const session of sessions) {
    minutes += session.minutes;
    const value = { amountMinor: session.amountMinor, currency: session.currency };
    if (session.isBillable === 1) totals.push(value);
    if (session.taskId === null) continue;
    const entry = byTask.get(session.taskId) ?? emptyTotals();
    entry.minutes += session.minutes;
    if (session.isBillable === 1) entry.totals.push(value);
    byTask.set(session.taskId, entry);
  }
  let baseEarnedMinor = 0;
  for (const { taskId, currency, amountMinor } of fixedEarnings(from, to, [id])) {
    if (taskId === null) {
      baseEarnedMinor += amountMinor;
      totals.push({ currency, amountMinor });
      continue;
    }
    const entry = byTask.get(taskId) ?? emptyTotals();
    const value = { currency, amountMinor };
    entry.totals.push(value);
    totals.push(value);
    byTask.set(taskId, entry);
  }
  const lifetime = totalsByProject(0, Date.now()).get(id);
  const paidMinor =
    db
      .select({ value: sql<number>`sum(${payments.amountMinor})` })
      .from(payments)
      .where(and(eq(payments.projectId, id), eq(payments.currency, row.project.currency)))
      .get()?.value ?? 0;
  const taskTags = tagsByTask(taskRows.map((row) => row.id));

  return {
    ...(row.project as ProjectRow),
    clientName: row.clientName,
    hourlyMinor:
      row.project.billingMode === 'fixed'
        ? null
        : hourlyRate(row.project, getSettings().defaultRateMinorPerHour).rateMinorPerHour,
    earnedMinor:
      lifetime?.totals.find((t) => t.currency === row.project.currency)?.amountMinor ?? 0,
    paidMinor,
    baseEarnedMinor,
    totalMinutes: lifetime?.minutes ?? 0,
    tags: tagsByOwner('project', [id]).get(id) ?? [],
    minutes,
    totals: sumByCurrency(totals),
    tasks: taskRows.map((task) => ({
      ...task,
      minutes: byTask.get(task.id)?.minutes ?? 0,
      totals: sumByCurrency(byTask.get(task.id)?.totals ?? []),
      tags: taskTags.get(task.id) ?? []
    }))
  };
}

/** Доли задач в заработке проекта — для круговой диаграммы проекта. */
export function earningsByTask(projectId: string, period: Period): EarningSlice[] {
  const detail = projectDetail(projectId, period);
  return detail.tasks
    .flatMap((task) =>
      task.totals.map((total) => ({
        id: task.id,
        label: task.title,
        minutes: task.minutes,
        ...total
      }))
    )
    .concat(
      detail.baseEarnedMinor
        ? [
            {
              id: 'project-fee',
              label: 'Стоимость проекта',
              currency: detail.currency,
              minutes: 0,
              amountMinor: detail.baseEarnedMinor
            }
          ]
        : []
    )
    .sort((a, b) => b.minutes - a.minutes);
}

/** Объявить проект завершённым или вернуть в работу. */
export function setProjectCompleted(id: string, completed: boolean): ProjectRow {
  return setProjectStatus(id, completed ? 'complete' : 'active');
}
export function setProjectStatus(
  id: string,
  status: import('../../src/shared/ipc-api').ProjectStatus
): ProjectRow {
  if (!['active', 'paused', 'complete'].includes(status))
    throw new Error('Неизвестный статус проекта');
  const completed = status === 'complete';
  const db = openDatabase();
  db.update(projects)
    .set({
      pausedAt: status === 'paused' ? Date.now() : null,
      completedAt: completed ? sql`coalesce(${projects.completedAt},${Date.now()})` : null
    })
    .where(eq(projects.id, id))
    .run();

  const row = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!row) throw new Error('Проект не найден');
  return row as ProjectRow;
}
