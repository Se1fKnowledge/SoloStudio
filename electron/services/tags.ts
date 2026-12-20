import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { openDatabase, type Db } from '../db';
import { clientTags, projectTags, sessionTags, taskTags, tags } from '../db/schema';
import { newId } from './ids';
import { TAG_SCOPES, type TagInput, type TagRow, type TagScope } from '../../src/shared/ipc-api';

const fields = {
  id: tags.id,
  name: tags.name,
  colour: tags.colour,
  outlined: sql<boolean>`${tags.outlined}`.mapWith(Boolean)
};

function active(scope: TagScope) {
  if (!TAG_SCOPES.includes(scope)) throw new Error('Неизвестный каталог тегов');
  return and(eq(tags.scope, scope), isNull(tags.archivedAt));
}

export function listTags(scope: TagScope): TagRow[] {
  return openDatabase()
    .select(fields)
    .from(tags)
    .where(active(scope))
    .orderBy(asc(tags.name))
    .all();
}

export function saveTag(scope: TagScope, id: string | null, input: TagInput): TagRow {
  const db = openDatabase();
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Укажите название тега');
  if (!/^#[a-f\d]{6}$/i.test(input.colour)) throw new Error('Выберите цвет тега');
  const existing = listTags(scope).find((row) => row.name.toLowerCase() === name.toLowerCase());
  if (existing && existing.id !== id) {
    if (id === null) return existing;
    throw new Error('Такой тег уже есть');
  }
  const values = { name, colour: input.colour, outlined: input.outlined ? 1 : 0 };
  if (id === null) {
    return db
      .insert(tags)
      .values({ ...values, id: newId('tag'), scope, createdAt: Date.now() })
      .returning(fields)
      .get();
  }
  const row = db
    .update(tags)
    .set(values)
    .where(and(active(scope), eq(tags.id, id)))
    .returning(fields)
    .get();
  if (!row) throw new Error('Тег не найден');
  return row;
}

/** Сохраняем историю связей. Новый тег с таким же именем получит другой ID. */
export function removeTag(scope: TagScope, id: string): void {
  const result = openDatabase()
    .update(tags)
    .set({ archivedAt: Date.now() })
    .where(and(active(scope), eq(tags.id, id)))
    .run();
  if (!result.changes) throw new Error('Тег не найден');
}

const bindings = {
  client: { table: clientTags, owner: clientTags.clientId },
  project: { table: projectTags, owner: projectTags.projectId },
  task: { table: taskTags, owner: taskTags.taskId },
  session: { table: sessionTags, owner: sessionTags.sessionId }
};

export function tagsByOwner(scope: TagScope, ids: string[]): Map<string, TagRow[]> {
  const result = new Map<string, TagRow[]>();
  if (!ids.length) return result;
  const { table, owner } = bindings[scope];
  const rows = openDatabase()
    .select({ ownerId: owner, ...fields })
    .from(table)
    .innerJoin(tags, eq(table.tagId, tags.id))
    .where(and(active(scope), inArray(owner, ids)))
    .orderBy(asc(tags.name))
    .all();
  for (const { ownerId, ...tag } of rows) {
    const list = result.get(ownerId) ?? [];
    list.push(tag);
    result.set(ownerId, list);
  }
  return result;
}

export const tagsByTask = (ids: string[]) => tagsByOwner('task', ids);
export const tagsBySession = (ids: string[]) => tagsByOwner('session', ids);

export function replaceTags(tx: Db, scope: TagScope, id: string, ids?: string[]): void {
  if (ids === undefined) return;
  const unique = [...new Set(ids)];
  if (unique.length) {
    const valid = tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(active(scope), inArray(tags.id, unique)))
      .all();
    if (valid.length !== unique.length)
      throw new Error('Тег удалён или относится к другому каталогу');
  }
  const { table, owner } = bindings[scope];
  tx.delete(table).where(eq(owner, id)).run();
  for (const tagId of unique) {
    switch (scope) {
      case 'client':
        tx.insert(clientTags).values({ clientId: id, tagId }).run();
        break;
      case 'project':
        tx.insert(projectTags).values({ projectId: id, tagId }).run();
        break;
      case 'task':
        tx.insert(taskTags).values({ taskId: id, tagId }).run();
        break;
      case 'session':
        tx.insert(sessionTags).values({ sessionId: id, tagId }).run();
        break;
    }
  }
}

export function replaceSessionTags(tx: Db, id: string, ids: string[]): void {
  replaceTags(tx, 'session', id, ids);
}
