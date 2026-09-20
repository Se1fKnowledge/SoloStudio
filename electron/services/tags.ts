import { asc, eq, inArray } from 'drizzle-orm';
import { openDatabase } from '../db';
import { sessionTags, taskTags, tags } from '../db/schema';
import { newId } from './ids';
import type { TagRow } from '../../src/shared/ipc-api';

/**
 * Теги (БТ1.9, БТ2.8).
 *
 * Тег заводится по имени и переиспользуется: список тегов должен оставаться
 * коротким, иначе он перестаёт помогать. Поэтому создание идёт «найти или
 * завести», а не «завести ещё один с тем же именем».
 */

const PALETTE = [
  '#8b96ff',
  '#3fc98a',
  '#e0a53f',
  '#f2707f',
  '#5bc0de',
  '#c08bff',
  '#d98f5a',
  '#7ac74f'
];

export function listTags(): TagRow[] {
  const db = openDatabase();
  return db
    .select({ id: tags.id, name: tags.name, colour: tags.colour })
    .from(tags)
    .orderBy(asc(tags.name))
    .all();
}

/** Найти тег по имени или завести новый. Регистр и лишние пробелы не важны. */
export function createTag(name: string): TagRow {
  const db = openDatabase();
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean === '') throw new Error('У тега должно быть название');

  const existing = listTags().find((tag) => tag.name.toLowerCase() === clean.toLowerCase());
  if (existing !== undefined) return existing;

  const row = {
    id: newId('tag'),
    name: clean,
    // Цвет по кругу: заводить палитру в интерфейсе на этом этапе излишне,
    // а одинаково серые теги не различить.
    colour: PALETTE[listTags().length % PALETTE.length] ?? '#8b96ff',
    createdAt: Date.now()
  };
  db.insert(tags).values(row).run();
  return { id: row.id, name: row.name, colour: row.colour };
}

/** Теги отрезков за один запрос: список дня и сетка недели читают их пачкой. */
export function tagsBySession(sessionIds: string[]): Map<string, TagRow[]> {
  const result = new Map<string, TagRow[]>();
  if (sessionIds.length === 0) return result;

  const db = openDatabase();
  const rows = db
    .select({
      sessionId: sessionTags.sessionId,
      id: tags.id,
      name: tags.name,
      colour: tags.colour
    })
    .from(sessionTags)
    .innerJoin(tags, eq(sessionTags.tagId, tags.id))
    .where(inArray(sessionTags.sessionId, sessionIds))
    .orderBy(asc(tags.name))
    .all();

  for (const row of rows) {
    const list = result.get(row.sessionId) ?? [];
    list.push({ id: row.id, name: row.name, colour: row.colour });
    result.set(row.sessionId, list);
  }
  return result;
}

/**
 * Заменить набор тегов отрезка.
 *
 * Вызывается внутри транзакции правки отрезка, поэтому принимает уже открытое
 * соединение: набор тегов и границы отрезка должны меняться вместе.
 */
export function replaceSessionTags(
  tx: ReturnType<typeof openDatabase>,
  sessionId: string,
  tagIds: string[]
): void {
  tx.delete(sessionTags).where(eq(sessionTags.sessionId, sessionId)).run();
  const unique = [...new Set(tagIds)];
  for (const tagId of unique) {
    tx.insert(sessionTags).values({ sessionId, tagId }).run();
  }
}

/** Теги задач: доска читает их пачкой на все карточки сразу. */
export function tagsByTask(taskIds: string[]): Map<string, TagRow[]> {
  const result = new Map<string, TagRow[]>();
  if (taskIds.length === 0) return result;

  const db = openDatabase();
  const rows = db
    .select({
      taskId: taskTags.taskId,
      id: tags.id,
      name: tags.name,
      colour: tags.colour
    })
    .from(taskTags)
    .innerJoin(tags, eq(taskTags.tagId, tags.id))
    .where(inArray(taskTags.taskId, taskIds))
    .orderBy(asc(tags.name))
    .all();

  for (const row of rows) {
    const list = result.get(row.taskId) ?? [];
    list.push({ id: row.id, name: row.name, colour: row.colour });
    result.set(row.taskId, list);
  }
  return result;
}
