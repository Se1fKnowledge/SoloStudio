import { and, asc, desc, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, expenses, payments, projects, workSessions } from '../db/schema';
import { newId } from './ids';
import { parseMinor } from '../../src/shared/money';
import { dayKey, startOfDay } from '../../src/shared/dates';
import type {
  ExpenseInput,
  ExpenseRow,
  FinanceRange,
  FinanceSummary,
  MoneyInput,
  MoneyRow,
  PaymentRow,
  ProjectEfficiency
} from '../../src/shared/ipc-api';

/**
 * Финансовый учёт (БТ3).
 *
 * Здесь встречаются три разные суммы, и путать их нельзя:
 *
 * - **заработано** — стоимость учтённой работы, из снимков в рабочих сессиях;
 * - **получено** — деньги, которые клиент действительно перевёл;
 * - **ожидает оплаты** — разница между первым и вторым.
 *
 * Расходы вычитаются отдельно, и прибыль показывается дважды: по начислению
 * (заработано минус расходы) и по деньгам (получено минус расходы). Первая
 * отвечает на вопрос «сколько я заработал», вторая — «сколько у меня есть»,
 * и подменять одну другой было бы враньём.
 *
 * Валюты не складываются: итоги считаются отдельно по каждой. Конвертации в
 * спецификации нет, а посчитанный втихую курс исказил бы все цифры сразу.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function bounds(range: FinanceRange): { from: number; to: number } {
  if (!DATE.test(range.from) || !DATE.test(range.to)) {
    throw new Error('Неверные границы периода');
  }
  if (range.to < range.from) throw new Error('Конец периода раньше начала');
  // Конец включительный: период «по тридцатое» должен захватить весь день.
  return { from: startOfDay(range.from), to: startOfDay(range.to) + 24 * 60 * 60 * 1000 - 1 };
}

interface Bucket {
  currency: string;
  earnedMinor: number;
  paidMinor: number;
  expensesMinor: number;
  minutes: number;
}

function emptyBucket(currency: string): Bucket {
  return { currency, earnedMinor: 0, paidMinor: 0, expensesMinor: 0, minutes: 0 };
}

/** Итоги за период, раздельно по валютам. */
export function financeSummary(range: FinanceRange): FinanceSummary {
  const db = openDatabase();
  const span = bounds(range);

  const sessions = db
    .select()
    .from(workSessions)
    .where(
      and(
        isNotNull(workSessions.endedAt),
        gte(workSessions.startedAt, span.from),
        lte(workSessions.startedAt, span.to)
      )
    )
    .all();

  const paymentRows = db
    .select()
    .from(payments)
    .where(and(gte(payments.paidOn, range.from), lte(payments.paidOn, range.to)))
    .all();

  const expenseRows = db
    .select()
    .from(expenses)
    .where(and(gte(expenses.spentOn, range.from), lte(expenses.spentOn, range.to)))
    .all();

  const buckets = new Map<string, Bucket>();
  const take = (currency: string): Bucket => {
    const found = buckets.get(currency) ?? emptyBucket(currency);
    buckets.set(currency, found);
    return found;
  };

  for (const session of sessions) {
    const bucket = take(session.currency);
    bucket.minutes += session.minutes;
    if (session.isBillable === 1) bucket.earnedMinor += session.amountMinor;
  }
  for (const payment of paymentRows) take(payment.currency).paidMinor += payment.amountMinor;
  for (const expense of expenseRows) take(expense.currency).expensesMinor += expense.amountMinor;

  // Ожидание оплаты считается по проектам, а не по общей сумме: переплата по
  // одному проекту не должна прятать долг по другому.
  const awaiting = awaitingByProject(span, range);

  return {
    from: range.from,
    to: range.to,
    buckets: [...buckets.values()]
      .map((bucket) => ({
        ...bucket,
        awaitingMinor: awaiting.get(bucket.currency)?.awaiting ?? 0,
        overpaidMinor: awaiting.get(bucket.currency)?.overpaid ?? 0,
        accrualProfitMinor: bucket.earnedMinor - bucket.expensesMinor,
        cashProfitMinor: bucket.paidMinor - bucket.expensesMinor
      }))
      .sort((a, b) => b.earnedMinor - a.earnedMinor)
  };
}

function awaitingByProject(
  span: { from: number; to: number },
  range: FinanceRange
): Map<string, { awaiting: number; overpaid: number }> {
  const db = openDatabase();
  const result = new Map<string, { awaiting: number; overpaid: number }>();

  const projectRows = db.select().from(projects).all();
  for (const project of projectRows) {
    const earned = db
      .select()
      .from(workSessions)
      .where(
        and(
          eq(workSessions.projectId, project.id),
          isNotNull(workSessions.endedAt),
          gte(workSessions.startedAt, span.from),
          lte(workSessions.startedAt, span.to)
        )
      )
      .all()
      .reduce((sum, row) => sum + (row.isBillable === 1 ? row.amountMinor : 0), 0);

    const paid = db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.projectId, project.id),
          gte(payments.paidOn, range.from),
          lte(payments.paidOn, range.to)
        )
      )
      .all()
      .reduce((sum, row) => sum + row.amountMinor, 0);

    if (earned === 0 && paid === 0) continue;

    const entry = result.get(project.currency) ?? { awaiting: 0, overpaid: 0 };
    entry.awaiting += Math.max(0, earned - paid);
    entry.overpaid += Math.max(0, paid - earned);
    result.set(project.currency, entry);
  }

  return result;
}

/** Доход по дням за период — для полос на дашборде. */
export function incomeByDay(range: FinanceRange): { day: string; earnedMinor: number; minutes: number }[] {
  const db = openDatabase();
  const span = bounds(range);

  const rows = db
    .select()
    .from(workSessions)
    .where(
      and(
        isNotNull(workSessions.endedAt),
        gte(workSessions.startedAt, span.from),
        lte(workSessions.startedAt, span.to)
      )
    )
    .all();

  const byDay = new Map<string, { day: string; earnedMinor: number; minutes: number }>();
  for (const row of rows) {
    const key = dayKey(row.startedAt);
    const entry = byDay.get(key) ?? { day: key, earnedMinor: 0, minutes: 0 };
    entry.minutes += row.minutes;
    if (row.isBillable === 1) entry.earnedMinor += row.amountMinor;
    byDay.set(key, entry);
  }

  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/**
 * Сравнение проектов (БТ3.7).
 *
 * Главный показатель — сколько денег приносит час работы: у проекта с
 * фиксированной суммой ставки нет вовсе, и сравнивать проекты по тарифу
 * бессмысленно, а по фактической отдаче часа — осмысленно.
 */
export function projectEfficiency(range: FinanceRange): ProjectEfficiency[] {
  const db = openDatabase();
  const span = bounds(range);

  const rows = db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .all();

  return rows
    .map((row) => {
      const sessions = db
        .select()
        .from(workSessions)
        .where(
          and(
            eq(workSessions.projectId, row.project.id),
            isNotNull(workSessions.endedAt),
            gte(workSessions.startedAt, span.from),
            lte(workSessions.startedAt, span.to)
          )
        )
        .all();

      const minutes = sessions.reduce((sum, session) => sum + session.minutes, 0);
      const earnedMinor = sessions.reduce(
        (sum, session) => sum + (session.isBillable === 1 ? session.amountMinor : 0),
        0
      );

      const expensesMinor = db
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.projectId, row.project.id),
            gte(expenses.spentOn, range.from),
            lte(expenses.spentOn, range.to)
          )
        )
        .all()
        .reduce((sum, expense) => sum + expense.amountMinor, 0);

      const paidMinor = db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.projectId, row.project.id),
            gte(payments.paidOn, range.from),
            lte(payments.paidOn, range.to)
          )
        )
        .all()
        .reduce((sum, payment) => sum + payment.amountMinor, 0);

      return {
        projectId: row.project.id,
        name: row.project.name,
        clientName: row.clientName,
        currency: row.project.currency,
        completed: row.project.completedAt !== null,
        minutes,
        earnedMinor,
        expensesMinor,
        paidMinor,
        profitMinor: earnedMinor - expensesMinor,
        // Отдача часа: ноль часов — ноль отдачи, а не деление на ноль.
        perHourMinor: minutes === 0 ? 0 : Math.round((earnedMinor * 60) / minutes)
      };
    })
    .filter((row) => row.minutes > 0 || row.earnedMinor > 0 || row.expensesMinor > 0 || row.paidMinor > 0)
    .sort((a, b) => b.perHourMinor - a.perHourMinor);
}

// ─────────────────────────────────────────────── расходы и поступления

export function listExpenses(range: FinanceRange, projectId: string | null): ExpenseRow[] {
  const db = openDatabase();
  const conditions = [gte(expenses.spentOn, range.from), lte(expenses.spentOn, range.to)];
  if (projectId !== null) conditions.push(eq(expenses.projectId, projectId));

  return db
    .select()
    .from(expenses)
    .where(and(...conditions))
    .orderBy(desc(expenses.spentOn), asc(expenses.title))
    .all() as ExpenseRow[];
}

export function saveExpense(id: string | null, input: ExpenseInput): ExpenseRow {
  const db = openDatabase();
  const project = db.select().from(projects).where(eq(projects.id, input.projectId)).get();
  if (!project) throw new Error('Проект не найден');
  if (!DATE.test(input.spentOn)) throw new Error('Неверная дата расхода');

  const amount = parseMinor(input.amount, project.currency);
  if (amount === null) throw new Error('Укажите сумму расхода');
  if (amount < 0) throw new Error('Расход не может быть отрицательным');

  const title = input.title.trim();
  if (title === '') throw new Error('У расхода должно быть название');

  if (id === null) {
    const row = {
      id: newId('exp'),
      projectId: input.projectId,
      title,
      amountMinor: amount,
      currency: project.currency,
      spentOn: input.spentOn,
      note: input.note.trim(),
      createdAt: Date.now()
    };
    db.insert(expenses).values(row).run();
    return row as ExpenseRow;
  }

  db.update(expenses)
    .set({
      projectId: input.projectId,
      title,
      amountMinor: amount,
      currency: project.currency,
      spentOn: input.spentOn,
      note: input.note.trim()
    })
    .where(eq(expenses.id, id))
    .run();

  const row = db.select().from(expenses).where(eq(expenses.id, id)).get();
  if (!row) throw new Error('Расход не найден');
  return row as ExpenseRow;
}

export function deleteExpense(id: string): void {
  openDatabase().delete(expenses).where(eq(expenses.id, id)).run();
}

export function listPayments(range: FinanceRange, projectId: string | null): PaymentRow[] {
  const db = openDatabase();
  const conditions = [gte(payments.paidOn, range.from), lte(payments.paidOn, range.to)];
  if (projectId !== null) conditions.push(eq(payments.projectId, projectId));

  return db
    .select()
    .from(payments)
    .where(and(...conditions))
    .orderBy(desc(payments.paidOn))
    .all() as PaymentRow[];
}

export function savePayment(id: string | null, input: MoneyInput): PaymentRow {
  const db = openDatabase();
  const project = db.select().from(projects).where(eq(projects.id, input.projectId)).get();
  if (!project) throw new Error('Проект не найден');
  if (!DATE.test(input.paidOn)) throw new Error('Неверная дата поступления');

  const amount = parseMinor(input.amount, project.currency);
  if (amount === null) throw new Error('Укажите сумму поступления');
  if (amount < 0) throw new Error('Поступление не может быть отрицательным');

  if (id === null) {
    const row = {
      id: newId('pay'),
      projectId: input.projectId,
      amountMinor: amount,
      currency: project.currency,
      paidOn: input.paidOn,
      note: input.note.trim(),
      createdAt: Date.now()
    };
    db.insert(payments).values(row).run();
    return row as PaymentRow;
  }

  db.update(payments)
    .set({
      projectId: input.projectId,
      amountMinor: amount,
      currency: project.currency,
      paidOn: input.paidOn,
      note: input.note.trim()
    })
    .where(eq(payments.id, id))
    .run();

  const row = db.select().from(payments).where(eq(payments.id, id)).get();
  if (!row) throw new Error('Поступление не найдено');
  return row as PaymentRow;
}

export function deletePayment(id: string): void {
  openDatabase().delete(payments).where(eq(payments.id, id)).run();
}

/** Общий тип для строк списка денег — расход и поступление показываются рядом. */
export function moneyRows(range: FinanceRange, projectId: string | null): MoneyRow[] {
  const expenseRows = listExpenses(range, projectId).map((row) => ({
    id: row.id,
    kind: 'expense' as const,
    projectId: row.projectId,
    title: row.title,
    amountMinor: row.amountMinor,
    currency: row.currency,
    day: row.spentOn,
    note: row.note
  }));

  const paymentRows = listPayments(range, projectId).map((row) => ({
    id: row.id,
    kind: 'payment' as const,
    projectId: row.projectId,
    title: 'поступление',
    amountMinor: row.amountMinor,
    currency: row.currency,
    day: row.paidOn,
    note: row.note
  }));

  return [...expenseRows, ...paymentRows].sort((a, b) => (a.day < b.day ? 1 : -1));
}
