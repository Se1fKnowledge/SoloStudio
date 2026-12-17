import { eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../db';
import { projects, tasks, workSessions } from '../db/schema';
import { newId } from './ids';
import { sessionPricing } from './rates';
import { amountMinor } from '../../src/shared/money';
import { elapsedMs, minutesFromMs } from '../../src/shared/timer-math';
import type { SessionRow, StartTimerInput } from '../../src/shared/ipc-api';

/**
 * Ядро таймера.
 *
 * Здесь живут инварианты, которые нельзя доверять интерфейсу:
 *
 * - **БП3.** Одновременно может существовать только одна незакрытая сессия.
 *   Проверка и вставка выполняются в одной транзакции, иначе два быстрых
 *   нажатия подряд создали бы две записи.
 * - **БП2.** Сессия с нулевой или отрицательной длительностью не сохраняется.
 * - **БП1.** При закрытии сессии ставка и стоимость записываются снимком и
 *   больше не зависят от текущего тарифа проекта.
 * - **БП5.** Незакрытая сессия после аварийного завершения не теряется:
 *   приложение при старте сообщает о ней и ждёт решения пользователя.
 */

/** Была ли при запуске найдена незакрытая сессия. Сбрасывается после решения. */
let recoveryPending = false;

/** Проверка выполняется один раз при старте приложения. */
export function detectRecoveryOnStartup(): SessionRow | null {
  const open = getActiveSession();
  recoveryPending = open !== null;
  return open;
}

export function isRecoveryPending(): boolean {
  return recoveryPending;
}

export function getActiveSession(): SessionRow | null {
  const db = openDatabase();
  const row = db.select().from(workSessions).where(isNull(workSessions.endedAt)).get();
  return row === undefined ? null : (row as SessionRow);
}

function requireActive(): SessionRow {
  const active = getActiveSession();
  if (active === null) throw new Error('Активного таймера нет');
  return active;
}

function getSession(id: string): SessionRow {
  const db = openDatabase();
  const row = db.select().from(workSessions).where(eq(workSessions.id, id)).get();
  if (!row) throw new Error('Рабочая сессия не найдена');
  return row as SessionRow;
}

export function startTimer(input: StartTimerInput): SessionRow {
  const db = openDatabase();
  const now = Date.now();

  // Задачу и ставку разрешаем до транзакции: обращения к другим таблицам
  // внутри неё удлинили бы блокировку без пользы.
  let projectId: string | null = null;
  if (input.taskId !== null) {
    const task = db.select().from(tasks).where(eq(tasks.id, input.taskId)).get();
    if (!task) throw new Error('Задача не найдена');
    projectId = task.projectId;
  } else if (input.projectId !== null) {
    // Время можно засекать на проект целиком, без задачи (БТ2.7).
    const project = db.select().from(projects).where(eq(projects.id, input.projectId)).get();
    if (!project) throw new Error('Проект не найден');
    projectId = project.id;
  }

  const row = {
    id: newId('ses'),
    taskId: input.taskId,
    projectId,
    startedAt: now,
    endedAt: null,
    minutes: 0,
    pausedAt: null,
    pausedMs: 0,
    autoPauseReason: null,
    lastHeartbeatAt: now,
    ...sessionPricing(input),
    note: input.note.trim(),
    amountMinor: 0,
    isAmountOverridden: 0,
    source: 'timer' as const,
    state: 'draft' as const,
    isEdited: 0,
    createdAt: now
  };

  db.transaction((tx) => {
    // БП3: проверка и вставка обязаны быть атомарны.
    const open = tx.select().from(workSessions).where(isNull(workSessions.endedAt)).get();
    if (open) {
      throw new Error(
        'Уже идёт рабочая сессия. Остановите её, прежде чем начинать новую: ' +
          'два одновременных таймера означали бы, что один и тот же час ' +
          'записан дважды.'
      );
    }
    tx.insert(workSessions).values(row).run();
  });

  return row as SessionRow;
}

export function pauseTimer(reason: 'manual' | 'idle' | 'break' = 'manual', at?: number): SessionRow {
  const db = openDatabase();
  const active = requireActive();
  if (active.pausedAt !== null) return active;

  // Для простоя момент паузы отодвигается назад на длительность бездействия:
  // время, проведённое вне компьютера, не должно попасть в счёт (БТ2.6).
  const pausedAt = Math.max(active.startedAt, Math.min(at ?? Date.now(), Date.now()));

  db.update(workSessions)
    .set({
      pausedAt,
      autoPauseReason: reason === 'manual' ? null : reason,
      lastHeartbeatAt: Date.now()
    })
    .where(eq(workSessions.id, active.id))
    .run();

  return getSession(active.id);
}

export function resumeTimer(): SessionRow {
  const db = openDatabase();
  const active = requireActive();
  if (active.pausedAt === null) return active;

  const now = Date.now();
  db.update(workSessions)
    .set({
      pausedMs: active.pausedMs + Math.max(0, now - active.pausedAt),
      pausedAt: null,
      autoPauseReason: null,
      lastHeartbeatAt: now
    })
    .where(eq(workSessions.id, active.id))
    .run();

  return getSession(active.id);
}

/**
 * Остановить таймер и посчитать стоимость.
 *
 * Возвращает `null`, если сессия оказалась короче минуты: учитывать в ней
 * нечего, а в списке дня и в будущем отчёте клиенту она была бы мусором.
 * Противоречия с БП2 нет — потерянного времени ровно ноль.
 */
export function stopTimer(endedAtOverride?: number): SessionRow | null {
  const db = openDatabase();
  const active = requireActive();
  const now = endedAtOverride ?? Date.now();

  // Если стоим на паузе, сначала закрываем её, иначе пауза не попадёт в
  // накопленное время и минуты посчитаются завышенными.
  const pausedMs =
    active.pausedAt === null ? active.pausedMs : active.pausedMs + Math.max(0, now - active.pausedAt);

  const worked = elapsedMs({ ...active, endedAt: now, pausedAt: null, pausedMs }, now);
  const minutes = minutesFromMs(worked);

  if (minutes <= 0) {
    db.delete(workSessions).where(eq(workSessions.id, active.id)).run();
    return null;
  }

  // Цена могла появиться, пока таймер шёл. Почасовую ставку сохраняем со старта.
  const current = active.taskId === null ? null : sessionPricing(active);
  const pricing = current?.rateSource === 'fixed' || active.rateSource === 'fixed' ? current : null;
  const rate = pricing ? pricing.rateMinorPerHour : active.rateMinorPerHour;
  const amount = rate === null ? 0 : amountMinor(minutes, rate);

  db.update(workSessions)
    .set({
      endedAt: now,
      pausedAt: null,
      pausedMs,
      minutes,
      ...pricing,
      amountMinor: amount,
      autoPauseReason: null,
      lastHeartbeatAt: now
    })
    .where(eq(workSessions.id, active.id))
    .run();

  return getSession(active.id);
}

/** Отбросить текущую сессию целиком. Нужно подтверждение на стороне интерфейса. */
export function discardTimer(): void {
  const db = openDatabase();
  const active = requireActive();
  db.delete(workSessions).where(eq(workSessions.id, active.id)).run();
}

/**
 * Отметка «сессия жива».
 *
 * Вызывается по таймеру из главного процесса. После аварийного завершения
 * это единственная достоверная оценка того, до какого момента шла работа, —
 * именно она предлагается пользователю как время окончания (БП5).
 */
export function heartbeat(): void {
  const active = getActiveSession();
  if (active === null) return;
  const db = openDatabase();
  db.update(workSessions)
    .set({ lastHeartbeatAt: Date.now() })
    .where(eq(workSessions.id, active.id))
    .run();
}

/**
 * Решение по найденной незакрытой сессии (БП5).
 *
 * `continue` — продолжить отсчёт, как будто приложение не закрывалось.
 * `close` — закрыть сессию указанным временем; по умолчанию берётся момент
 * последней отметки, потому что дальше него работа точно не шла.
 * `discard` — отбросить: бывает, что таймер забыли выключить на выходных.
 */
export function resolveRecovery(
  action: 'continue' | 'close' | 'discard',
  endedAt?: number
): SessionRow | null {
  const active = requireActive();
  recoveryPending = false;

  if (action === 'continue') {
    heartbeat();
    return getSession(active.id);
  }

  if (action === 'discard') {
    discardTimer();
    return null;
  }

  const fallback = active.lastHeartbeatAt ?? active.startedAt;
  const chosen = endedAt ?? fallback;
  if (chosen <= active.startedAt) {
    throw new Error('Окончание должно быть позже начала сессии');
  }
  return stopTimer(chosen);
}
