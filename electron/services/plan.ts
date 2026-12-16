import { isCalendarDay } from '../../src/shared/dates';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, projects, tasks } from '../db/schema';
import { tagsByTask } from './tags';
import type { PlanFilter, PlanRow, TaskRow } from '../../src/shared/ipc-api';

/**
 * Планирование задач на таймлайне (БТ1.13).
 *
 * Спецификация подчёркивает, что этот таймлайн независимый: он нужен, «чтобы
 * себе примерно спланировать, что и в какой день будет делаться». Поэтому
 * здесь нет ни одного обращения к рабочим сессиям — план не выводится из
 * факта и не правит его. Сравнивать намеченное с сделанным будет отчёт (M6),
 * и до тех пор эти две стороны намеренно не знают друг о друге.
 *
 * Даты хранятся строками «ГГГГ-ММ-ДД» без времени: план на день не должен
 * съезжать при смене часового пояса. Обе границы включительные — задача,
 * намеченная на один день, имеет одинаковые начало и конец.
 */

export function listPlan(filter: PlanFilter): PlanRow[] {
  const db = openDatabase();

  const conditions = [
    isNull(tasks.archivedAt),
    isNull(projects.archivedAt),
    isNull(clients.archivedAt)
  ];
  if (filter.projectId !== null) conditions.push(eq(tasks.projectId, filter.projectId));

  const rows = db
    .select({
      task: tasks,
      projectName: projects.name,
      clientName: clients.name
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(...conditions))
    .orderBy(asc(clients.name), asc(projects.name), asc(tasks.boardOrder), asc(tasks.createdAt))
    .all();

  const tags = tagsByTask(rows.map((row) => row.task.id));

  const cards = rows.map((row) => ({
    ...(row.task as TaskRow),
    projectName: row.projectName,
    clientName: row.clientName,
    tags: tags.get(row.task.id) ?? []
  }));

  // Готовые задачи по умолчанию не показываем: план — про то, что впереди.
  return filter.includeDone ? cards : cards.filter((card) => card.status !== 'done');
}

/**
 * Поставить задачу на таймлайн или снять с него.
 *
 * `null` в обеих границах означает «не запланирована»: задача остаётся в
 * списке, но полоски на шкале у неё нет.
 */
export function setTaskPlan(id: string, from: string | null, to: string | null): TaskRow {
  const db = openDatabase();

  if ((from === null) !== (to === null)) {
    throw new Error('У плана должны быть обе границы или ни одной');
  }
  if (from !== null && to !== null) {
    if (!isCalendarDay(from) || !isCalendarDay(to)) {
      throw new Error(`Неверная дата плана: ${from} — ${to}`);
    }
    // Строки «ГГГГ-ММ-ДД» сравниваются как обычные строки, и это не
    // случайность формата, а его смысл: порядок дат совпадает с порядком
    // строк, поэтому разбирать их в даты не нужно.
    if (to < from) throw new Error('Окончание плана раньше начала');
  }

  const existing = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!existing) throw new Error('Задача не найдена');

  db.update(tasks).set({ plannedFrom: from, plannedTo: to }).where(eq(tasks.id, id)).run();

  const row = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!row) throw new Error('Задача не найдена');
  return row as TaskRow;
}
