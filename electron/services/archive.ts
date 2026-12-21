import { and, eq, isNull, isNotNull } from 'drizzle-orm';
import type { ArchiveItem, ArchiveKind } from '../../src/shared/ipc-api';
import { openDatabase } from '../db';
import {
  clients,
  clientTags,
  projects,
  projectTags,
  projectRates,
  tasks,
  taskTags,
  workSessions,
  reports,
  expenses,
  payments,
  reportCharges
} from '../db/schema';

export function archivedItems(): ArchiveItem[] {
  const db = openDatabase();
  const people = db
    .select({ id: clients.id, name: clients.name, at: clients.archivedAt })
    .from(clients)
    .where(isNotNull(clients.archivedAt))
    .all();
  const jobs = db
    .select({
      id: projects.id,
      name: projects.name,
      parent: clients.name,
      at: projects.archivedAt,
      blocked: clients.archivedAt
    })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(isNotNull(projects.archivedAt))
    .all();
  const work = db
    .select({
      id: tasks.id,
      name: tasks.title,
      parent: projects.name,
      at: tasks.archivedAt,
      project: projects.archivedAt,
      client: clients.archivedAt
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(isNotNull(tasks.archivedAt))
    .all();
  return [
    ...people.map((row) => ({ ...row, kind: 'client' as const, parent: '', blockedBy: '' })),
    ...jobs.map((row) => ({
      ...row,
      kind: 'project' as const,
      blockedBy: row.blocked ? 'клиента' : ''
    })),
    ...work.map((row) => ({
      ...row,
      kind: 'task' as const,
      blockedBy: row.client ? 'клиента' : row.project ? 'проект' : ''
    }))
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export function checkArchive(kind: ArchiveKind, id: string, archive: boolean) {
  const db = openDatabase();
  if (!archive) {
    const item = archivedItems().find((row) => row.kind === kind && row.id === id);
    if (item?.blockedBy) throw new Error('Сначала восстановите ' + item.blockedBy);
    return;
  }
  const filter =
    kind === 'client'
      ? eq(projects.clientId, id)
      : kind === 'project'
        ? eq(workSessions.projectId, id)
        : eq(workSessions.taskId, id);
  if (
    db
      .select({ id: workSessions.id })
      .from(workSessions)
      .leftJoin(projects, eq(projects.id, workSessions.projectId))
      .where(and(filter, isNull(workSessions.endedAt)))
      .get()
  )
    throw new Error('Сначала остановите активный таймер.');
}

/** Удаление никогда не затрагивает вложенную работу или финансовую историю. */
export function deleteItem(kind: ArchiveKind, id: string) {
  const db = openDatabase();
  db.transaction((tx) => {
    if (kind === 'client') {
      if (tx.select({ id: projects.id }).from(projects).where(eq(projects.clientId, id)).get())
        throw new Error('Есть связанные проекты. Перенесите клиента в архив, чтобы сохранить их.');
      tx.delete(clientTags).where(eq(clientTags.clientId, id)).run();
      tx.delete(clients).where(eq(clients.id, id)).run();
    } else if (kind === 'project') {
      const project = tx.select().from(projects).where(eq(projects.id, id)).get();
      if (!project) throw new Error('Проект не найден');
      if (
        (project.fixedFeeMinor && project.completedAt) ||
        [tasks, workSessions, expenses, payments, reports].some((table) =>
          tx.select({ id: table.id }).from(table).where(eq(table.projectId, id)).get()
        )
      )
        throw new Error('Есть задачи или финансовая история. Перенесите проект в архив.');
      tx.delete(projectTags).where(eq(projectTags.projectId, id)).run();
      tx.delete(projectRates).where(eq(projectRates.projectId, id)).run();
      tx.delete(projects).where(eq(projects.id, id)).run();
    } else if (kind === 'task') {
      const task = tx.select().from(tasks).where(eq(tasks.id, id)).get();
      if (!task) throw new Error('Задача не найдена');
      if (
        (task.completedAt && task.fixedPriceMinor && task.isBillable) ||
        tx
          .select({ id: workSessions.id })
          .from(workSessions)
          .where(eq(workSessions.taskId, id))
          .get() ||
        tx
          .select()
          .from(reportCharges)
          .where(eq(reportCharges.chargeKey, 'task:' + id))
          .get()
      )
        throw new Error('Есть отрезки времени или начисления. Перенесите задачу в архив.');
      tx.delete(taskTags).where(eq(taskTags.taskId, id)).run();
      tx.delete(tasks).where(eq(tasks.id, id)).run();
    } else throw new Error('Неизвестный вид записи');
  });
}
