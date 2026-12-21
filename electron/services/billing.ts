import { lockedRate } from '../../src/shared/project-billing';
import { and, asc, desc, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { openDatabase } from '../db';
import { projectRates, projects, tasks, workSessions } from '../db/schema';
import { newId } from './ids';
import { amountMinor, parseMinor } from '../../src/shared/money';
import { endOfDay, startOfDay } from '../../src/shared/dates';
import type {
  ProjectRateRow,
  RateChangeInput,
  RateChangePreview,
  SessionRow
} from '../../src/shared/ipc-api';

/**
 * Смена тарифа и историческая стоимость (БП1, БТ1.7).
 *
 * Правило из спецификации: «Изменение почасовой ставки не должно изменять
 * стоимость уже завершённых рабочих сессий, у пользователя должен быть выбор:
 * пересчитать всё, пересчитать кастомный период, или установить изменения
 * только с текущей даты». Поэтому пересчёт здесь никогда не происходит сам
 * по себе — только по явному выбору, и всегда с предварительным показом
 * того, что изменится.
 *
 * В пересчёт не попадают:
 *
 * - попавшие в выданный клиенту отчёт (`invoiced`): выданный документ
 *   разошёлся бы с базой;
 * - со стоимостью, заданной руками (`is_amount_overridden`): человек уже
 *   сказал, сколько это стоит, и пересчёт затёр бы его решение (БП8);
 * - работа с фиксированной ценой, в том числе после изменения типа оплаты.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Границы пересчёта в миллисекундах — по выбранному охвату. */
function bounds(input: RateChangeInput): { from: number; to: number } {
  if (input.scope === 'all') {
    return { from: 0, to: Number.MAX_SAFE_INTEGER };
  }

  if (input.scope === 'forward') {
    if (!DATE.test(input.effectiveFrom))
      throw new Error('Неверная дата, с которой действует тариф');
    return { from: startOfDay(input.effectiveFrom), to: Number.MAX_SAFE_INTEGER };
  }

  if (input.from === null || input.to === null || !DATE.test(input.from) || !DATE.test(input.to)) {
    throw new Error('Для пересчёта за период нужны обе даты');
  }
  if (input.to < input.from) throw new Error('Конец периода раньше начала');
  // Конец периода включительный: «пересчитать за сентябрь» должно захватить
  // и работу тридцатого числа.
  return { from: startOfDay(input.from), to: endOfDay(input.to) };
}

interface Affected {
  sessions: SessionRow[];
  skippedInvoiced: number;
  skippedManual: number;
  skippedFixed: number;
}

function affectedSessions(input: RateChangeInput): Affected {
  const db = openDatabase();
  const span = bounds(input);

  const rows = db
    .select({ session: workSessions, fixedPriceMinor: tasks.fixedPriceMinor })
    .from(workSessions)
    .leftJoin(tasks, eq(workSessions.taskId, tasks.id))
    .where(
      and(
        eq(workSessions.projectId, input.projectId),
        isNotNull(workSessions.endedAt),
        gte(workSessions.startedAt, span.from),
        lte(workSessions.startedAt, span.to)
      )
    )
    .orderBy(asc(workSessions.startedAt))
    .all();

  const sessions: SessionRow[] = [];
  let skippedInvoiced = 0;
  let skippedManual = 0;
  let skippedFixed = 0;

  for (const { session: row, fixedPriceMinor } of rows) {
    if (row.state === 'invoiced') {
      skippedInvoiced += 1;
      continue;
    }
    if (row.isAmountOverridden === 1) {
      skippedManual += 1;
      continue;
    }
    if (lockedRate(row.rateSource) || fixedPriceMinor !== null) {
      skippedFixed += 1;
      continue;
    }
    sessions.push(row);
  }

  return { sessions, skippedInvoiced, skippedManual, skippedFixed };
}

function rateOf(input: RateChangeInput, currency: string): number {
  const parsed = parseMinor(input.rate, currency);
  if (parsed === null) throw new Error('Укажите новую ставку');
  if (parsed < 0) throw new Error('Ставка не может быть отрицательной');
  return parsed;
}

/** Что изменится, если применить смену тарифа. Ничего не пишет. */
export function previewRateChange(input: RateChangeInput): RateChangePreview {
  const db = openDatabase();
  const project = db.select().from(projects).where(eq(projects.id, input.projectId)).get();
  if (!project) throw new Error('Проект не найден');

  if (project.billingMode === 'fixed') throw new Error('У проекта фиксированная стоимость');
  const rate = rateOf(input, project.currency);
  const affected = affectedSessions(input);

  let beforeMinor = 0;
  let afterMinor = 0;
  for (const session of affected.sessions) {
    beforeMinor += session.amountMinor;
    // Неоплачиваемый отрезок стоит ноль при любой ставке: флаг важнее тарифа.
    afterMinor += session.isBillable === 1 ? amountMinor(session.minutes, rate) : 0;
  }

  return {
    rateMinorPerHour: rate,
    currency: project.currency,
    currentRateMinorPerHour: project.rateMinorPerHour,
    sessions: affected.sessions.length,
    minutes: affected.sessions.reduce((sum, session) => sum + session.minutes, 0),
    beforeMinor,
    afterMinor,
    skippedInvoiced: affected.skippedInvoiced,
    skippedManual: affected.skippedManual,
    skippedFixed: affected.skippedFixed
  };
}

/**
 * Применить смену тарифа.
 *
 * Новая ставка становится действующей у проекта и попадает в историю, а
 * затронутые отрезки получают новый снимок ставки и пересчитанную стоимость.
 * Всё это в одной транзакции: половина пересчёта хуже, чем его отсутствие.
 */
export function applyRateChange(input: RateChangeInput): RateChangePreview {
  const db = openDatabase();
  const preview = previewRateChange(input);
  const affected = affectedSessions(input);
  const now = Date.now();

  db.transaction((tx) => {
    tx.insert(projectRates)
      .values({
        id: newId('rat'),
        projectId: input.projectId,
        rateMinorPerHour: preview.rateMinorPerHour,
        effectiveFrom: input.effectiveFrom,
        note: input.note.trim(),
        createdAt: now
      })
      .run();

    tx.update(projects)
      .set({ rateMinorPerHour: preview.rateMinorPerHour })
      .where(eq(projects.id, input.projectId))
      .run();

    for (const session of affected.sessions) {
      tx.update(workSessions)
        .set({
          rateMinorPerHour: preview.rateMinorPerHour,
          rateSource: 'project',
          amountMinor:
            session.isBillable === 1 ? amountMinor(session.minutes, preview.rateMinorPerHour) : 0,
          // Пересчёт — это правка задним числом, и она не должна быть
          // бесследной: в отчёте клиенту такие отрезки видно.
          isEdited: 1
        })
        .where(eq(workSessions.id, session.id))
        .run();
    }
  });

  return preview;
}

/** История ставок проекта, новые сверху. */
export function listRateHistory(projectId: string): ProjectRateRow[] {
  const db = openDatabase();
  return db
    .select()
    .from(projectRates)
    .where(eq(projectRates.projectId, projectId))
    .orderBy(desc(projectRates.effectiveFrom), desc(projectRates.createdAt))
    .all() as ProjectRateRow[];
}
