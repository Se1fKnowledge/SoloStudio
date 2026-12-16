import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, projects, sessionTags, tasks, workSessions } from '../db/schema';
import { newId } from './ids';
import { resolveRate } from './rates';
import { replaceSessionTags, tagsBySession } from './tags';
import { amountMinor, parseMinor } from '../../src/shared/money';
import { elapsedMs, minutesFromMs } from '../../src/shared/timer-math';
import type { SessionRow, SessionView, SessionInput } from '../../src/shared/ipc-api';

/**
 * Учтённые отрезки времени: список, ручной ввод и правка (БТ2.7, БТ2.8).
 *
 * Пересечения отклоняются: один и тот же час нельзя записать дважды, иначе
 * он попадёт в счёт двум клиентам. В спецификации такого правила нет явно,
 * но это прямое следствие смысла учёта, и в прежнем прототипе оно уже было
 * закрыто тестами (legacy/test/run.js, группа БП-3).
 */

function getRow(id: string): SessionRow {
  const db = openDatabase();
  const row = db.select().from(workSessions).where(eq(workSessions.id, id)).get();
  if (!row) throw new Error('Рабочая сессия не найдена');
  return row as SessionRow;
}

/** Отрезок, пересекающийся с заданными границами, кроме самого себя. */
function findOverlap(
  startedAt: number,
  endedAt: number,
  ignoreId: string | null
): SessionRow | null {
  const db = openDatabase();
  const rows = db.select().from(workSessions).all() as SessionRow[];
  const now = Date.now();
  for (const row of rows) {
    if (ignoreId !== null && row.id === ignoreId) continue;
    const rowEnd = row.endedAt ?? now;
    if (startedAt < rowEnd && row.startedAt < endedAt) return row;
  }
  return null;
}

/** Список отрезков за период вместе с названиями задачи, проекта и клиента. */
export function listSessions(fromMs: number, toMs: number): SessionView[] {
  const db = openDatabase();
  const rows = db
    .select({
      session: workSessions,
      taskTitle: tasks.title,
      projectName: projects.name,
      clientName: clients.name
    })
    .from(workSessions)
    .leftJoin(tasks, eq(workSessions.taskId, tasks.id))
    // Проект берётся из самого отрезка, а не из его задачи: время можно
    // учитывать на проект целиком, без задачи (БТ2.7).
    .leftJoin(projects, eq(workSessions.projectId, projects.id))
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(and(gte(workSessions.startedAt, fromMs), lte(workSessions.startedAt, toMs)))
    .orderBy(asc(workSessions.startedAt))
    .all();

  return withTags(rows);
}

/** Теги подтягиваются одним запросом на весь список, а не по строке. */
function withTags(
  rows: {
    session: unknown;
    taskTitle: string | null;
    projectName: string | null;
    clientName: string | null;
  }[]
): SessionView[] {
  const sessions = rows.map((row) => row.session as SessionRow);
  const byId = tagsBySession(sessions.map((session) => session.id));

  return rows.map((row, index) => ({
    ...(sessions[index] as SessionRow),
    taskTitle: row.taskTitle,
    projectName: row.projectName,
    clientName: row.clientName,
    tags: byId.get((sessions[index] as SessionRow).id) ?? []
  }));
}

/** Незакрытые отрезки в выборку по дню могли не попасть — отдаём отдельно. */
export function listOpenSessions(): SessionView[] {
  const db = openDatabase();
  const rows = db
    .select({
      session: workSessions,
      taskTitle: tasks.title,
      projectName: projects.name,
      clientName: clients.name
    })
    .from(workSessions)
    .leftJoin(tasks, eq(workSessions.taskId, tasks.id))
    .leftJoin(projects, eq(workSessions.projectId, projects.id))
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(isNull(workSessions.endedAt))
    .all();

  return withTags(rows);
}

/** Общая часть ручного ввода и правки: пересчёт минут и стоимости. */
function computeAmounts(
  input: SessionInput,
  rate: { rateMinorPerHour: number | null; source: string; currency: string },
  pausedMs = 0
): { minutes: number; amount: number; overridden: number } {
  const worked = elapsedMs(
    { startedAt: input.startedAt, endedAt: input.endedAt, pausedAt: null, pausedMs },
    input.endedAt
  );
  const minutes = minutesFromMs(worked);

  // БП2: отрезок нулевой длительности не имеет смысла.
  if (minutes <= 0) {
    throw new Error('Окончание должно быть хотя бы на минуту позже начала');
  }

  const manual = parseMinor(input.amount, rate.currency);
  if (manual !== null) {
    // БТ2.8 разрешает задать стоимость руками — например, когда работа
    // оплачивается фиксированно. Факт правки фиксируется отдельным полем,
    // чтобы в отчёте было видно, что сумма не вычислена.
    return { minutes, amount: manual, overridden: 1 };
  }

  return {
    minutes,
    amount: rate.rateMinorPerHour === null ? 0 : amountMinor(minutes, rate.rateMinorPerHour),
    overridden: 0
  };
}

/**
 * Проект отрезка.
 *
 * Если выбрана задача, проект берётся у неё: два источника правды разошлись
 * бы при переносе задачи в другой проект. Без задачи проект указывается прямо
 * — так время можно учитывать на проект целиком (БТ2.7).
 */
function resolveProjectId(taskId: string | null, projectId: string | null): string | null {
  const db = openDatabase();

  if (taskId !== null) {
    const task = db.select().from(tasks).where(eq(tasks.id, taskId)).get();
    if (!task) throw new Error('Задача не найдена');
    return task.projectId;
  }

  if (projectId !== null) {
    const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!project) throw new Error('Проект не найден');
    return project.id;
  }

  return null;
}

export function createManualSession(input: SessionInput): SessionRow {
  const db = openDatabase();

  if (input.endedAt <= input.startedAt) {
    throw new Error('Окончание должно быть позже начала');
  }
  const overlap = findOverlap(input.startedAt, input.endedAt, null);
  if (overlap !== null) {
    throw new Error(
      'Отрезок пересекается с уже учтённым временем. Один и тот же час нельзя записать дважды.'
    );
  }

  const projectId = resolveProjectId(input.taskId, input.projectId);
  const rate = resolveRate(input.taskId, input.projectId);
  const computed = computeAmounts(input, rate);
  const now = Date.now();

  const row = {
    id: newId('ses'),
    taskId: input.taskId,
    projectId,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    minutes: computed.minutes,
    pausedAt: null,
    pausedMs: 0,
    autoPauseReason: null,
    lastHeartbeatAt: null,
    isBillable: input.isBillable ? 1 : 0,
    note: input.note.trim(),
    rateMinorPerHour: rate.rateMinorPerHour,
    rateSource: rate.source,
    amountMinor: computed.amount,
    isAmountOverridden: computed.overridden,
    currency: rate.currency,
    // БП4 требует, чтобы ручной ввод было видно: в отчёте клиенту такие
    // отрезки честно помечаются как внесённые руками, а не засечённые.
    source: 'manual' as const,
    state: 'draft' as const,
    isEdited: 0,
    createdAt: now
  };

  // Отрезок и его теги появляются вместе: половина записи не имеет смысла.
  db.transaction((tx) => {
    tx.insert(workSessions).values(row).run();
    replaceSessionTags(tx, row.id, input.tagIds);
  });

  return row as SessionRow;
}

export function updateSession(id: string, input: SessionInput): SessionRow {
  const db = openDatabase();
  const existing = getRow(id);

  if (existing.state === 'invoiced') {
    throw new Error(
      'Отрезок уже включён в выданный клиенту отчёт и не может быть изменён. ' +
        'Иначе выданный документ разошёлся бы с базой.'
    );
  }
  if (existing.endedAt === null) {
    throw new Error('Сначала остановите таймер по этому отрезку');
  }
  if (input.endedAt <= input.startedAt) {
    throw new Error('Окончание должно быть позже начала');
  }

  const overlap = findOverlap(input.startedAt, input.endedAt, id);
  if (overlap !== null) {
    throw new Error('Новые границы пересекаются с другим учтённым отрезком');
  }

  const projectId = resolveProjectId(input.taskId, input.projectId);

  // Ставка перечитывается только если сменилась привязка — задача или
  // проект. Иначе снимок, сделанный при закрытии сессии, должен остаться
  // нетронутым (БП1): перенос отрезка по сетке не повод пересчитать деньги
  // по нынешнему тарифу.
  const sameTarget = input.taskId === existing.taskId && projectId === existing.projectId;
  const rate = sameTarget
    ? {
        rateMinorPerHour: existing.rateMinorPerHour,
        source: existing.rateSource ?? 'none',
        currency: existing.currency
      }
    : resolveRate(input.taskId, input.projectId);

  // Правка заметки или перенос в сетке не превращают паузы в оплачиваемое время.
  const computed = computeAmounts(input, rate, existing.pausedMs);

  db.transaction((tx) => {
    replaceSessionTags(tx, id, input.tagIds);
    tx.update(workSessions)
      .set({
        taskId: input.taskId,
        projectId,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        minutes: computed.minutes,
        isBillable: input.isBillable ? 1 : 0,
        note: input.note.trim(),
        rateMinorPerHour: rate.rateMinorPerHour,
        rateSource: rate.source,
        amountMinor: computed.amount,
        isAmountOverridden: computed.overridden,
        currency: rate.currency,
        // Правка задним числом не должна быть бесследной.
        isEdited: 1
      })
      .where(eq(workSessions.id, id))
      .run();
  });

  return getRow(id);
}

export function deleteSession(id: string): void {
  const db = openDatabase();
  const existing = getRow(id);
  if (existing.state === 'invoiced') {
    throw new Error('Отрезок включён в выданный отчёт — удаление запрещено');
  }
  db.transaction((tx) => {
    // Связи с тегами ссылаются на отрезок, поэтому уходят первыми.
    tx.delete(sessionTags).where(eq(sessionTags.sessionId, id)).run();
    tx.delete(workSessions).where(eq(workSessions.id, id)).run();
  });
}

/** Подтвердить отрезки: черновик → подтверждён (БП8 в части «в счёт только подтверждённое»). */
export function confirmSessions(ids: string[], confirmed: boolean): number {
  const db = openDatabase();
  let changed = 0;
  db.transaction((tx) => {
    for (const id of ids) {
      const row = tx.select().from(workSessions).where(eq(workSessions.id, id)).get();
      if (!row || row.state === 'invoiced' || row.endedAt === null) continue;
      tx.update(workSessions)
        .set({ state: confirmed ? 'confirmed' : 'draft' })
        .where(eq(workSessions.id, id))
        .run();
      changed += 1;
    }
  });
  return changed;
}
