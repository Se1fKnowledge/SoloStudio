import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clientTags, clients, projects, tags, tasks, workSessions } from '../db/schema';
import type {
  ActivityRow,
  ClientCard,
  ClientDetail,
  EarningSlice,
  Period,
  ProjectCard,
  ProjectDetail,
  ProjectRow,
  TagRow,
  TaskRow
} from '../../src/shared/ipc-api';

/**
 * Сводки по клиентам и проектам.
 *
 * Здесь живут ответы на вопросы «сколько принёс этот клиент» и «сколько ушло
 * времени на проект». Все они считаются из рабочих сессий: сессия хранит
 * снимок ставки и стоимости (БП1), поэтому сумма за прошлый месяц не
 * изменится от того, что сегодня поменялся тариф.
 *
 * Деньги не конвертируются между валютами: у каждого проекта своя, и сложить
 * рубли с долларами система не пытается — в спецификации конвертации нет, а
 * молча посчитанный курс был бы враньём. Суммы разных валют показываются
 * раздельно.
 */

/** Границы периода в миллисекундах. `null` — без ограничения. */
export function periodBounds(period: Period, now = Date.now()): { from: number; to: number } {
  const date = new Date(now);
  const year = date.getFullYear();

  if (period === 'month') {
    return { from: new Date(year, date.getMonth(), 1).getTime(), to: now };
  }
  if (period === 'quarter') {
    const quarterStart = Math.floor(date.getMonth() / 3) * 3;
    return { from: new Date(year, quarterStart, 1).getTime(), to: now };
  }
  if (period === 'year') {
    return { from: new Date(year, 0, 1).getTime(), to: now };
  }
  return { from: 0, to: now };
}

interface Totals {
  minutes: number;
  amountMinor: number;
  lastActivityAt: number | null;
}

function emptyTotals(): Totals {
  return { minutes: 0, amountMinor: 0, lastActivityAt: null };
}

/**
 * Итоги по рабочим сессиям за период, разложенные по проектам.
 *
 * Один запрос на весь экран: по строке на проект из списка получилось бы
 * столько обращений к базе, сколько проектов на экране.
 */
function totalsByProject(from: number, to: number): Map<string, Totals> {
  const db = openDatabase();
  const rows = db
    .select({
      projectId: workSessions.projectId,
      minutes: sql<number>`sum(${workSessions.minutes})`,
      amount: sql<number>`sum(case when ${workSessions.isBillable} = 1 then ${workSessions.amountMinor} else 0 end)`,
      last: sql<number>`max(${workSessions.startedAt})`
    })
    .from(workSessions)
    .where(and(gte(workSessions.startedAt, from), lte(workSessions.startedAt, to)))
    .groupBy(workSessions.projectId)
    .all();

  const result = new Map<string, Totals>();
  for (const row of rows) {
    if (row.projectId === null) continue;
    result.set(row.projectId, {
      minutes: Number(row.minutes) || 0,
      amountMinor: Number(row.amount) || 0,
      lastActivityAt: row.last === null ? null : Number(row.last)
    });
  }
  return result;
}

function tagsFor(table: typeof clientTags, ids: string[]): Map<string, TagRow[]> {
  const result = new Map<string, TagRow[]>();
  if (ids.length === 0) return result;

  const db = openDatabase();
  const rows = db
    .select({
      ownerId: table.clientId,
      id: tags.id,
      name: tags.name,
      colour: tags.colour
    })
    .from(table)
    .innerJoin(tags, eq(table.tagId, tags.id))
    .where(inArray(table.clientId, ids))
    .orderBy(asc(tags.name))
    .all();

  for (const row of rows) {
    const list = result.get(row.ownerId) ?? [];
    list.push({ id: row.id, name: row.name, colour: row.colour });
    result.set(row.ownerId, list);
  }
  return result;
}

/** Список клиентов с тем, что по ним заработано и сколько на них ушло времени. */
export function listClientCards(period: Period): ClientCard[] {
  const db = openDatabase();
  const { from, to } = periodBounds(period);

  const clientRows = db
    .select()
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.name))
    .all();

  const projectRows = db.select().from(projects).where(isNull(projects.archivedAt)).all();
  const totals = totalsByProject(from, to);
  const tagMap = tagsFor(clientTags, clientRows.map((row) => row.id));

  return clientRows.map((client) => {
    const own = projectRows.filter((project) => project.clientId === client.id);
    const sums = own.reduce<Totals>((acc, project) => {
      const value = totals.get(project.id) ?? emptyTotals();
      return {
        minutes: acc.minutes + value.minutes,
        amountMinor: acc.amountMinor + value.amountMinor,
        lastActivityAt: Math.max(acc.lastActivityAt ?? 0, value.lastActivityAt ?? 0) || null
      };
    }, emptyTotals());

    return {
      id: client.id,
      name: client.name,
      contact: client.contact,
      note: client.note,
      avatar: client.avatar,
      links: client.links,
      projectsCount: own.length,
      activeProjectsCount: own.filter((project) => project.completedAt === null).length,
      minutes: sums.minutes,
      amountMinor: sums.amountMinor,
      // Валюта берётся у первого проекта: смешивать валюты в одной сумме
      // нельзя, поэтому здесь она справочная, а разбивка — в карточке клиента.
      currency: own[0]?.currency ?? 'RUB',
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
    id: client.id,
    name: client.name,
    contact: client.contact,
    note: client.note,
    avatar: client.avatar,
    links: client.links,
    createdAt: client.createdAt,
    tags: tagsFor(clientTags, [id]).get(id) ?? [],
    projects: own.map((project) => {
      const value = totals.get(project.id) ?? emptyTotals();
      return {
        id: project.id,
        name: project.name,
        currency: project.currency,
        completedAt: project.completedAt,
        minutes: value.minutes,
        amountMinor: value.amountMinor
      };
    })
  };
}

/** Доли клиентов в заработке за период — для круговой диаграммы. */
export function earningsByClient(period: Period): EarningSlice[] {
  const cards = listClientCards(period);
  return cards
    .filter((card) => card.amountMinor > 0)
    .map((card) => ({
      id: card.id,
      label: card.name,
      amountMinor: card.amountMinor,
      currency: card.currency,
      minutes: card.minutes
    }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
}

/** Активность по дням за период: сколько часов и денег вышло в каждый день. */
export function activityByDay(period: Period, clientId: string | null): ActivityRow[] {
  const db = openDatabase();
  const { from, to } = periodBounds(period);

  const rows = db
    .select({
      session: workSessions,
      clientId: projects.clientId
    })
    .from(workSessions)
    .leftJoin(projects, eq(workSessions.projectId, projects.id))
    .where(and(gte(workSessions.startedAt, from), lte(workSessions.startedAt, to)))
    .all();

  const byDay = new Map<string, ActivityRow>();
  for (const row of rows) {
    if (clientId !== null && row.clientId !== clientId) continue;
    const date = new Date(row.session.startedAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate()
    ).padStart(2, '0')}`;

    const entry = byDay.get(key) ?? { day: key, minutes: 0, amountMinor: 0, sessions: 0 };
    entry.minutes += row.session.minutes;
    if (row.session.isBillable === 1) entry.amountMinor += row.session.amountMinor;
    entry.sessions += 1;
    byDay.set(key, entry);
  }

  return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

/** Список проектов с итогами, границами работ и признаком завершённости. */
export function listProjectCards(period: Period, clientId: string | null): ProjectCard[] {
  const db = openDatabase();
  const { from, to } = periodBounds(period);
  const totals = totalsByProject(from, to);

  const conditions = [isNull(projects.archivedAt)];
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

  return rows.map((row) => {
    const value = totals.get(row.project.id) ?? emptyTotals();
    const span = bounds.get(row.project.id) ?? { firstAt: null, lastAt: null };

    return {
      ...(row.project as ProjectRow),
      clientName: row.clientName,
      minutes: value.minutes,
      amountMinor: value.amountMinor,
      /** Оплачиваемый ли проект: у него есть ставка или фиксированная сумма. */
      isBillable: row.project.rateMinorPerHour !== null || row.project.fixedFeeMinor !== null,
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
    .select()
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

  const byTask = new Map<string, { minutes: number; amountMinor: number }>();
  let minutes = 0;
  let amountMinor = 0;
  for (const session of sessions) {
    minutes += session.minutes;
    if (session.isBillable === 1) amountMinor += session.amountMinor;
    if (session.taskId === null) continue;
    const entry = byTask.get(session.taskId) ?? { minutes: 0, amountMinor: 0 };
    entry.minutes += session.minutes;
    if (session.isBillable === 1) entry.amountMinor += session.amountMinor;
    byTask.set(session.taskId, entry);
  }

  return {
    ...(row.project as ProjectRow),
    clientName: row.clientName,
    minutes,
    amountMinor,
    tasks: taskRows.map((task) => ({
      ...(task as TaskRow),
      minutes: byTask.get(task.id)?.minutes ?? 0,
      amountMinor: byTask.get(task.id)?.amountMinor ?? 0
    }))
  };
}

/** Доли задач в заработке проекта — для круговой диаграммы проекта. */
export function earningsByTask(projectId: string, period: Period): EarningSlice[] {
  const detail = projectDetail(projectId, period);
  return detail.tasks
    .filter((task) => task.minutes > 0)
    .map((task) => ({
      id: task.id,
      label: task.title,
      amountMinor: task.amountMinor,
      currency: detail.currency,
      minutes: task.minutes
    }))
    .sort((a, b) => b.minutes - a.minutes);
}

/** Объявить проект завершённым или вернуть в работу. */
export function setProjectCompleted(id: string, completed: boolean): ProjectRow {
  const db = openDatabase();
  db.update(projects)
    .set({ completedAt: completed ? Date.now() : null })
    .where(eq(projects.id, id))
    .run();

  const row = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!row) throw new Error('Проект не найден');
  return row as ProjectRow;
}

/** Заменить теги клиента. */
export function setClientTags(id: string, tagIds: string[]): void {
  const db = openDatabase();
  db.transaction((tx) => {
    tx.delete(clientTags).where(eq(clientTags.clientId, id)).run();
    for (const tagId of [...new Set(tagIds)]) {
      tx.insert(clientTags).values({ clientId: id, tagId }).run();
    }
  });
}
