import { and, eq, isNull, isNotNull } from 'drizzle-orm';
import type { ArchiveItem, ArchiveKind } from '../../src/shared/ipc-api';
import { openDatabase, rawConnection } from '../db';
import { createHash } from 'node:crypto';
import type { DeletePreview } from '../../src/shared/ipc-api';
import { clients, projects, tasks, workSessions } from '../db/schema';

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

// The same scope is used for the preview, guards and all writes. No user input enters SQL.
function scope(kind: ArchiveKind) {
  if (!['client', 'project', 'task'].includes(kind)) throw new Error('Неизвестный вид записи');
  const projects =
    kind === 'task'
      ? 'SELECT id FROM projects WHERE 0 AND id = @id'
      : 'SELECT id FROM projects WHERE ' + (kind === 'client' ? 'client_id' : 'id') + ' = @id';
  const tasks =
    kind === 'task'
      ? 'SELECT id FROM tasks WHERE id = @id'
      : 'SELECT id FROM tasks WHERE project_id IN (' + projects + ')';
  const sessions =
    'SELECT id FROM work_sessions WHERE task_id IN (' +
    tasks +
    ') OR project_id IN (' +
    projects +
    ')';
  return { projects, tasks, sessions };
}
export function previewDelete(kind: ArchiveKind, id: string): DeletePreview {
  const db = rawConnection();
  const { projects: p, tasks: t, sessions: s } = scope(kind);
  const rows = (query: string) => db.prepare(query).all({ id });
  const count = (query: string) =>
    (db.prepare('SELECT count(*) AS n FROM (' + query + ')').get({ id }) as { n: number }).n;
  const target = rows(
    kind === 'task'
      ? 'SELECT title AS name FROM tasks WHERE id=@id'
      : 'SELECT name FROM ' + (kind === 'project' ? 'projects' : 'clients') + ' WHERE id=@id'
  )[0] as { name: string } | undefined;
  if (!target) throw new Error('Запись больше не существует');
  const projectRows = rows(p + ' ORDER BY id'),
    taskRows = rows(t + ' ORDER BY id'),
    sessionRows = rows(s + ' ORDER BY id');
  const blockers: string[] = [];
  const guard = (query: string, reason: string) => {
    const n = count(query);
    if (n) blockers.push(reason + ': ' + n);
  };
  guard(
    'SELECT id FROM work_sessions WHERE id IN (' + s + ') AND ended_at IS NULL',
    'Незавершенные таймеры'
  );
  if (kind === 'task' && sessionRows.length) blockers.push('С задачей связаны отрезки времени');
  if (kind !== 'task')
    guard(
      'SELECT w.id FROM work_sessions w JOIN tasks t ON t.id=w.task_id WHERE w.id IN (' +
        s +
        ') AND w.project_id IS NOT NULL AND w.project_id != t.project_id',
      'Отрезки с противоречивой привязкой к проекту'
    );
  guard(
    'SELECT id FROM reports WHERE project_id IN (' +
      p +
      ')' +
      (kind === 'client' ? ' OR client_id=@id' : ''),
    'Сохраненные отчеты'
  );
  guard('SELECT id FROM payments WHERE project_id IN (' + p + ')', 'Поступления');
  guard('SELECT id FROM expenses WHERE project_id IN (' + p + ')', 'Расходы');
  guard(
    'SELECT id FROM work_sessions WHERE id IN (' +
      s +
      ") AND (report_id IS NOT NULL OR state='invoiced')",
    'Отрезки в отчетах'
  );
  guard(
    "SELECT charge_key FROM report_charges WHERE charge_key IN (SELECT 'task:' || id FROM (" +
      t +
      ") UNION ALL SELECT 'project:' || id FROM (" +
      p +
      '))',
    'Начисления в отчетах'
  );
  guard(
    'SELECT id FROM projects WHERE id IN (' +
      p +
      ') AND fixed_fee_minor > 0 AND completed_at IS NOT NULL',
    'Начисления за завершенные проекты'
  );
  guard(
    'SELECT id FROM tasks WHERE id IN (' +
      t +
      ') AND fixed_price_minor > 0 AND is_billable AND completed_at IS NOT NULL',
    'Начисления за завершенные задачи'
  );
  const revision = createHash('sha256')
    .update(JSON.stringify([kind, id, target.name, projectRows, taskRows, sessionRows, blockers]))
    .digest('hex');
  return {
    name: target.name,
    projects: projectRows.length,
    tasks: taskRows.length,
    sessions: sessionRows.length,
    blockers,
    revision
  };
}

export function deleteItem(kind: ArchiveKind, id: string, confirmation: string, revision: string) {
  const db = rawConnection();
  db.transaction(() => {
    const preview = previewDelete(kind, id);
    if (preview.name !== confirmation || !revision || preview.revision !== revision)
      throw new Error(
        'Название или состав записей изменились. Проверьте список и подтвердите удаление заново.'
      );
    if (preview.blockers.length)
      throw new Error(preview.blockers.join('; ') + '. Используйте архив.');
    const { projects: p, tasks: t, sessions: s } = scope(kind);
    const remove = (table: string, field: string, ids: string) =>
      db.prepare('DELETE FROM ' + table + ' WHERE ' + field + ' IN (' + ids + ')').run({ id });
    remove('session_tags', 'session_id', s);
    remove('work_sessions', 'id', s);
    remove('task_tags', 'task_id', t);
    remove('tasks', 'id', t);
    remove('project_tags', 'project_id', p);
    remove('project_rates', 'project_id', p);
    remove('projects', 'id', p);
    if (kind === 'client') {
      db.prepare('DELETE FROM client_tags WHERE client_id=?').run(id);
      db.prepare('DELETE FROM clients WHERE id=?').run(id);
    }
  }).immediate();
}
