import { lockedRate } from '../../src/shared/project-billing';
import { and, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, projects, tasks, timerRuns, workSessions } from '../db/schema';
import { newId } from './ids';
import { sessionPricing } from './rates';
import { amountMinor } from '../../src/shared/money';
import { elapsedMs, minutesFromMs } from '../../src/shared/timer-math';
import { newTimerRun, timerPlanError, workLimit } from '../../src/shared/timer-plan';
import type { SessionRow, StartTimerInput, TimerRun } from '../../src/shared/ipc-api';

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

/** До появления режимов все таймеры были без ограничения. */
export function getTimerRun(active: SessionRow): TimerRun {
  const saved = openDatabase()
    .select()
    .from(timerRuns)
    .where(eq(timerRuns.sessionId, active.id))
    .get();
  return saved ?? newTimerRun({ mode: 'unlimited' });
}

export function startTimer(input: StartTimerInput): SessionRow {
  if (input?.confirmed !== true) throw new Error('Подтвердите задачу и настройки таймера');
  if (!input.taskId || typeof input.taskId !== 'string') throw new Error('Выберите задачу');
  const error = timerPlanError(input.plan);
  if (error) throw new Error(error);
  if (typeof input.note !== 'string' || typeof input.isBillable !== 'boolean')
    throw new Error('Проверьте параметры работы');
  const db = openDatabase();
  const task = db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(
      and(
        eq(tasks.id, input.taskId),
        isNull(tasks.archivedAt),
        isNull(projects.archivedAt),
        isNull(clients.archivedAt)
      )
    )
    .get();
  if (!task) throw new Error('Задача недоступна. Выберите другую задачу.');
  const projectId = task.projectId;
  const now = Date.now();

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
    ...sessionPricing({ ...input, projectId }),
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
    tx.insert(timerRuns)
      .values({ sessionId: row.id, ...newTimerRun(input.plan) })
      .run();
  });

  return row as SessionRow;
}

export function pauseTimer(
  reason: 'manual' | 'idle' | 'break' = 'manual',
  at?: number,
  breakMinutes?: number
): SessionRow {
  const db = openDatabase();
  const active = requireActive();
  if (active.pausedAt !== null) return active;

  const run = getTimerRun(active);
  const now = Date.now();
  const earliest =
    reason === 'break' && run.plan.mode === 'pomodoro'
      ? active.startedAt
      : (run.resumedAt ?? active.startedAt);
  const pausedAt = Math.max(earliest, Math.min(at ?? now, now));
  db.transaction((tx) => {
    tx.update(workSessions)
      .set({
        pausedAt,
        autoPauseReason: reason === 'manual' ? null : reason,
        lastHeartbeatAt: now
      })
      .where(eq(workSessions.id, active.id))
      .run();
    if (reason === 'break') {
      if (!breakMinutes || breakMinutes <= 0) throw new Error('Укажите длительность перерыва');
      const change = {
        completed: run.completed + 1,
        lastBreakMs: elapsedMs(active, pausedAt),
        breakEndsAt: pausedAt + breakMinutes * 60_000
      };
      tx.insert(timerRuns)
        .values({ sessionId: active.id, ...run, ...change })
        .onConflictDoUpdate({ target: timerRuns.sessionId, set: change })
        .run();
    }
  });
  return getSession(active.id);
}

/** Конец отдыха сам по себе не запускает следующий фокус. */
export function waitForResume(id: string): void {
  openDatabase()
    .update(timerRuns)
    .set({ breakEndsAt: null })
    .where(eq(timerRuns.sessionId, id))
    .run();
}

export function resumeTimer(): SessionRow {
  const db = openDatabase();
  const active = requireActive();
  const pausedAt = active.pausedAt;
  if (pausedAt === null) return active;
  const now = Date.now();
  db.transaction((tx) => {
    tx.update(workSessions)
      .set({
        pausedMs: active.pausedMs + Math.max(0, now - pausedAt),
        pausedAt: null,
        autoPauseReason: null,
        lastHeartbeatAt: now
      })
      .where(eq(workSessions.id, active.id))
      .run();
    const change = { breakEndsAt: null, resumedAt: now };
    tx.insert(timerRuns)
      .values({ sessionId: active.id, ...newTimerRun({ mode: 'unlimited' }), ...change })
      .onConflictDoUpdate({ target: timerRuns.sessionId, set: change })
      .run();
  });
  return getSession(active.id);
}

/**
 * Остановить таймер и посчитать стоимость.
 *
 * Возвращает `null`, если после округления не набралось одной минуты.
 */
export function stopTimer(endedAtOverride?: number): SessionRow | null {
  const db = openDatabase();
  const active = requireActive();
  // Даже если нажатие или восстановление опередило фоновый тик, не
  // начисляем время за границей отсчёта или текущего фокуса.
  const limit = workLimit(getTimerRun(active));
  const requested = endedAtOverride ?? Date.now();
  const now =
    limit === null || active.pausedAt !== null
      ? requested
      : Math.min(requested, active.startedAt + active.pausedMs + limit);

  // Если стоим на паузе, сначала закрываем её, иначе пауза не попадёт в
  // накопленное время и минуты посчитаются завышенными.
  const pausedMs =
    active.pausedAt === null
      ? active.pausedMs
      : active.pausedMs + Math.max(0, now - active.pausedAt);

  const worked = elapsedMs({ ...active, endedAt: now, pausedAt: null, pausedMs }, now);
  const minutes = minutesFromMs(worked);

  if (minutes <= 0) {
    db.delete(workSessions).where(eq(workSessions.id, active.id)).run();
    return null;
  }

  // Цена могла появиться, пока таймер шёл. Почасовую ставку сохраняем со старта.
  const current = active.taskId === null ? null : sessionPricing(active);
  const pricing = lockedRate(current?.rateSource) || lockedRate(active.rateSource) ? current : null;
  const rate = pricing ? pricing.rateMinorPerHour : active.rateMinorPerHour;
  const amount = rate === null ? 0 : amountMinor(minutes, rate);

  db.transaction((tx) => {
    tx.delete(timerRuns).where(eq(timerRuns.sessionId, active.id)).run();
    tx.update(workSessions)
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
  });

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

/** Фоновый отсчёт не продолжается, пока пользователь выбирает вариант восстановления. */
export function resolveRecovery(
  action: 'continue' | 'close' | 'discard',
  endedAt?: number
): SessionRow | null {
  const active = requireActive();
  if (!recoveryPending) throw new Error('Нет таймера для восстановления');
  const fallback = active.lastHeartbeatAt ?? active.startedAt;
  let result: SessionRow | null;
  if (action === 'continue') {
    // При ограничении времени сохраняем остаток с последней отметки. У
    // таймеров без ограничения сохраняется прежнее поведение восстановления.
    const run = getTimerRun(active);
    if (run.plan.mode !== 'unlimited' && active.pausedAt === null) {
      const now = Date.now();
      openDatabase().transaction((tx) => {
        tx.update(workSessions)
          .set({ pausedMs: active.pausedMs + Math.max(0, now - fallback), lastHeartbeatAt: now })
          .where(eq(workSessions.id, active.id))
          .run();
        tx.update(timerRuns)
          .set({ resumedAt: now })
          .where(eq(timerRuns.sessionId, active.id))
          .run();
      });
    } else heartbeat();
    result = getSession(active.id);
  } else if (action === 'discard') {
    discardTimer();
    result = null;
  } else {
    if (action !== 'close') throw new Error('Выберите действие для восстановления таймера');
    const chosen = endedAt ?? fallback;
    if (!Number.isFinite(chosen) || chosen <= active.startedAt) {
      throw new Error('Окончание должно быть позже начала сессии');
    }
    result = stopTimer(chosen);
  }
  recoveryPending = false;
  return result;
}
