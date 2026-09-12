import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, projects, tasks, workSessions } from '../db/schema';
import { newId } from './ids';
import { resolveRateForTask } from './rates';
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
function findOverlap(startedAt: number, endedAt: number, ignoreId: string | null): SessionRow | null {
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
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(and(gte(workSessions.startedAt, fromMs), lte(workSessions.startedAt, toMs)))
    .orderBy(asc(workSessions.startedAt))
    .all();

  return rows.map((row) => ({
    ...(row.session as SessionRow),
    taskTitle: row.taskTitle,
    projectName: row.projectName,
    clientName: row.clientName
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
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(isNull(workSessions.endedAt))
    .all();

  return rows.map((row) => ({
    ...(row.session as SessionRow),
    taskTitle: row.taskTitle,
    projectName: row.projectName,
    clientName: row.clientName
  }));
}

/** Общая часть ручного ввода и правки: пересчёт минут и стоимости. */
function computeAmounts(
  input: SessionInput,
  rate: { rateMinorPerHour: number | null; source: string; currency: string }
): { minutes: number; amount: number; overridden: number } {
  const worked = elapsedMs(
    { startedAt: input.startedAt, endedAt: input.endedAt, pausedAt: null, pausedMs: 0 },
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

  const projectId =
    input.taskId === null
      ? null
      : (db.select().from(tasks).where(eq(tasks.id, input.taskId)).get()?.projectId ?? null);
  if (input.taskId !== null && projectId === null) throw new Error('Задача не найдена');

  const rate = resolveRateForTask(input.taskId);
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

  db.insert(workSessions).values(row).run();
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

  const projectId =
    input.taskId === null
      ? null
      : (db.select().from(tasks).where(eq(tasks.id, input.taskId)).get()?.projectId ?? null);
  if (input.taskId !== null && projectId === null) throw new Error('Задача не найдена');

  // Ставка перечитывается только если сменилась задача: иначе снимок,
  // сделанный при закрытии сессии, должен остаться нетронутым (БП1).
  const rate =
    input.taskId === existing.taskId
      ? {
          rateMinorPerHour: existing.rateMinorPerHour,
          source: existing.rateSource ?? 'none',
          currency: existing.currency
        }
      : resolveRateForTask(input.taskId);

  const computed = computeAmounts(input, rate);

  db.update(workSessions)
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

  return getRow(id);
}

export function deleteSession(id: string): void {
  const db = openDatabase();
  const existing = getRow(id);
  if (existing.state === 'invoiced') {
    throw new Error('Отрезок включён в выданный отчёт — удаление запрещено');
  }
  db.delete(workSessions).where(eq(workSessions.id, id)).run();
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
