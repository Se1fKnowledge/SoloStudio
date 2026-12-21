import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { boardLane, laneKey } from '../../src/shared/boards';
import { openDatabase } from '../db';
import { taskStatusFields } from './catalog';
import { clients, projects, tasks, workSessions } from '../db/schema';
import { replaceTags, tagsByTask } from './tags';
import type { BoardCard, BoardFilter, TaskRow, TaskStatus } from '../../src/shared/ipc-api';

/**
 * Канбан-доска (БТ1.12).
 *
 * Колонки — это статусы задачи, порядок внутри колонки хранится в
 * `board_order`. Порядок именно хранится, а не выводится из даты создания:
 * доска нужна, чтобы расставлять работу по своему усмотрению, и «сначала вот
 * это» должно пережить перезапуск.
 *
 * Карточка показывает и оценку, и факт: сколько времени на задачу уже
 * потрачено, считается по рабочим сессиям. Это единственное место, где доска
 * встречается с учётом времени.
 */

/** Карточки доски с контекстом, тегами и фактически учтённым временем. */
export function listBoard(filter: BoardFilter): BoardCard[] {
  const db = openDatabase();

  const conditions = [
    isNull(tasks.archivedAt),
    isNull(projects.archivedAt),
    isNull(clients.archivedAt)
  ];
  if (filter.projectId !== null) conditions.push(eq(tasks.projectId, filter.projectId));
  if (filter.billableOnly) conditions.push(eq(tasks.isBillable, 1));

  const rows = db
    .select({
      task: tasks,
      projectName: projects.name,
      clientName: clients.name,
      currency: projects.currency
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(...conditions))
    .orderBy(asc(tasks.boardOrder), asc(tasks.createdAt))
    .all();

  const ids = rows.map((row) => row.task.id);
  const tags = tagsByTask(ids);

  // Факт по задачам — одним запросом с группировкой: по строке на задачу
  // было бы столько же обращений к базе, сколько карточек на доске.
  const logged = new Map<string, number>();
  if (ids.length > 0) {
    const sums = db
      .select({
        taskId: workSessions.taskId,
        minutes: sql<number>`sum(${workSessions.minutes})`
      })
      .from(workSessions)
      .where(inArray(workSessions.taskId, ids))
      .groupBy(workSessions.taskId)
      .all();
    for (const row of sums) {
      if (row.taskId !== null) logged.set(row.taskId, Number(row.minutes) || 0);
    }
  }

  const cards = rows.map((row) => ({
    ...(row.task as TaskRow),
    projectName: row.projectName,
    clientName: row.clientName,
    currency: row.currency,
    tags: tags.get(row.task.id) ?? [],
    loggedMinutes: logged.get(row.task.id) ?? 0
  }));

  // Фильтр по тегу применяется после сборки: тег лежит в отдельной таблице,
  // а карточек на доске столько, что отдельный запрос ничего не сэкономит.
  return filter.tagId === null
    ? cards
    : cards.filter((card) => card.tags.some((tag) => tag.id === filter.tagId));
}

/**
 * Перенести задачу в колонку `status` на место `index`.
 *
 * Порядок пересчитывается целиком для обеих задетых колонок: карточек в
 * колонке единицы, а сплошная нумерация 0..n−1 избавляет от дробных
 * «весов» и от расхождений после нескольких переносов.
 */
export function moveTask(id: string, status: TaskStatus, index: number, laneId?: string): void {
  const db = openDatabase();

  db.transaction((tx) => {
    const task = tx.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!task) throw new Error('Задача не найдена');

    const project = tx.select().from(projects).where(eq(projects.id, task.projectId)).get();
    if (!project) throw new Error('Проект не найден');
    const from = laneKey(task);
    const to = laneId ?? (task.status === status ? from : status);
    if (boardLane(project.boards, task.boardId, to).status !== status)
      throw new Error('Статус не соответствует колонке');
    tx.update(tasks)
      .set({ ...taskStatusFields(status, task), laneId: to === status ? null : to })
      .where(eq(tasks.id, id))
      .run();
    renumber(tx, task.projectId, task.boardId, to, id, index);
    if (from !== to) renumber(tx, task.projectId, task.boardId, from, null, -1);
  });
}

function renumber(
  tx: ReturnType<typeof openDatabase>,
  projectId: string,
  boardId: string,
  laneId: string,
  moved: string | null,
  index: number
): void {
  const column = tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        eq(tasks.boardId, boardId),
        sql`coalesce(${tasks.laneId},${tasks.status})=${laneId}`,
        isNull(tasks.archivedAt)
      )
    )
    .orderBy(asc(tasks.boardOrder), asc(tasks.createdAt))
    .all();

  const others = column.filter((task) => task.id !== moved);
  const ordered = moved === null ? others : insertAt(others, moved, index);

  ordered.forEach((task, position) => {
    const taskId = typeof task === 'string' ? task : task.id;
    tx.update(tasks).set({ boardOrder: position }).where(eq(tasks.id, taskId)).run();
  });
}

function insertAt<T>(list: T[], value: string, index: number): (T | string)[] {
  const place = index < 0 ? list.length : Math.min(index, list.length);
  return [...list.slice(0, place), value, ...list.slice(place)];
}

/** Флаг оплачиваемости прямо с карточки (БТ1.10). */
export function setTaskBillable(id: string, isBillable: boolean): TaskRow {
  const db = openDatabase();
  db.update(tasks)
    .set({ isBillable: isBillable ? 1 : 0 })
    .where(eq(tasks.id, id))
    .run();

  const row = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!row) throw new Error('Задача не найдена');
  return row as TaskRow;
}

/** Заменить теги задачи (БТ1.9). */
export function setTaskTags(id: string, tagIds: string[]): void {
  openDatabase().transaction((tx) => replaceTags(tx, 'task', id, tagIds));
}
