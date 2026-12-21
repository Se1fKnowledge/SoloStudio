import { and, eq, gte, inArray, isNotNull, lte, ne, notExists, sql } from 'drizzle-orm';
import { openDatabase } from '../db';
import { projects, tasks, workSessions } from '../db/schema';

/** Начисления за время по задаче за весь срок, в том числе до смены типа оплаты. */
export function taskTimeCharges() {
  return openDatabase()
    .select({ id: workSessions.id })
    .from(workSessions)
    .where(
      and(
        eq(workSessions.taskId, tasks.id),
        eq(workSessions.isBillable, 1),
        ne(workSessions.amountMinor, 0)
      )
    );
}

/**
 * Одна строка на выполненную задачу, даже если у неё нет отрезков.
 * Начисление существует только в сводке. Поступления, сессии и отчёты
 * при смене статуса не меняются.
 */
export function fixedTaskEarnings(from: number, to: number, projectIds: string[] | null = null) {
  return openDatabase()
    .select({
      projectId: tasks.projectId,
      projectName: projects.name,
      taskId: tasks.id,
      taskTitle: tasks.title,
      currency: projects.currency,
      earnedAt: sql<number>`${tasks.completedAt}`,
      amountMinor: sql<number>`${tasks.fixedPriceMinor}`
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        projectIds === null ? undefined : inArray(tasks.projectId, projectIds),
        // Архив меняет видимость задачи, сохраняя заработанное.
        ne(projects.billingMode, 'fixed'),
        eq(tasks.includedInFee, 0),
        eq(tasks.isBillable, 1),
        eq(tasks.status, 'done'),
        isNotNull(tasks.fixedPriceMinor),
        // У старых готовых задач дата неизвестна. Не датируем их задним числом.
        gte(tasks.completedAt, from),
        lte(tasks.completedAt, to),
        // Не добавляем вторую сумму поверх исторических начислений.
        notExists(taskTimeCharges())
      )
    )
    .all();
}

/** Цена договора входит в начисления только по дате ручного завершения. */
export function fixedEarnings(from: number, to: number, projectIds: string[] | null = null) {
  const fees = openDatabase()
    .select({
      projectId: projects.id,
      projectName: projects.name,
      currency: projects.currency,
      earnedAt: sql<number>`${projects.completedAt}`,
      amountMinor: sql<number>`${projects.fixedFeeMinor}`
    })
    .from(projects)
    .where(
      and(
        projectIds === null ? undefined : inArray(projects.id, projectIds),
        ne(projects.billingMode, 'hourly'),
        isNotNull(projects.fixedFeeMinor),
        gte(projects.completedAt, from),
        lte(projects.completedAt, to)
      )
    )
    .all();
  return [
    ...fixedTaskEarnings(from, to, projectIds),
    ...fees.map((row) => ({ ...row, taskId: null, taskTitle: 'Стоимость проекта' }))
  ];
}
