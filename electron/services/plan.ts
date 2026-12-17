import { isCalendarDay } from '../../src/shared/dates';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, projects, tasks } from '../db/schema';
import { tagsByTask } from './tags';
import type { PlanFilter, PlanMove, PlanRow, TaskRow } from '../../src/shared/ipc-api';
import { matchesPlan } from '../../src/shared/plan';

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
    .orderBy(
      asc(clients.name),
      asc(projects.name),
      asc(projects.id),
      asc(tasks.planOrder),
      asc(tasks.id)
    )
    .all();

  const tags = tagsByTask(rows.map((row) => row.task.id));

  const cards = rows.map((row) => ({
    ...(row.task as TaskRow),
    projectName: row.projectName,
    clientName: row.clientName,
    tags: tags.get(row.task.id) ?? []
  }));

  return cards.filter((card) => matchesPlan(card, filter));
}

/**
 * Перемещаем относительно другой задачи, а не индекса на экране.
 * Скрытые фильтром и архивные строки сохраняют свои места. Сроки и порядок
 * в канбане здесь не записываются даже при перемещении между статусами.
 */
export function movePlanRow({ id, targetId, placement, filter }: PlanMove): void {
  if (placement !== 'before' && placement !== 'after') throw new Error('Неверная позиция');
  const db = openDatabase();
  db.transaction((tx) => {
    const source = tx
      .select({ projectId: tasks.projectId })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .innerJoin(clients, eq(projects.clientId, clients.id))
      .where(and(eq(tasks.id, id), isNull(projects.archivedAt), isNull(clients.archivedAt)))
      .get();
    if (!source) throw new Error('Проект задачи недоступен');

    const rows = tx
      .select()
      .from(tasks)
      .where(eq(tasks.projectId, source.projectId))
      .orderBy(asc(tasks.planOrder), asc(tasks.id))
      .all();
    const visible = rows.filter((row) => row.archivedAt === null && matchesPlan(row, filter));
    const moved = visible.find((row) => row.id === id);
    if (!moved || !visible.some((row) => row.id === targetId)) {
      throw new Error('Перемещать можно только видимые задачи одного проекта');
    }
    if (id === targetId) return;
    const ordered = visible.filter((row) => row.id !== id);
    const target = ordered.findIndex((row) => row.id === targetId);
    ordered.splice(target + (placement === 'after' ? 1 : 0), 0, moved);
    if (ordered.every((row, i) => row.id === visible[i]?.id)) return;

    const replacements = new Map(visible.map((row, i) => [row.id, ordered[i]]));
    rows.forEach((row, index) => {
      const task = replacements.get(row.id) ?? row;
      if (task.planOrder !== index) {
        tx.update(tasks).set({ planOrder: index }).where(eq(tasks.id, task.id)).run();
      }
    });
  });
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
