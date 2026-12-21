import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  sql,
  type Column,
  type SQL
} from 'drizzle-orm';
import { openDatabase } from '../db';
import { clients, expenses, payments, projects, tasks, workSessions } from '../db/schema';
import { newId } from './ids';
import { fixedEarnings } from './fixed-earnings';
import { parseMinor } from '../../src/shared/money';
import {
  addDays,
  dayKey,
  endOfDay,
  formatClock,
  startOfDay,
  startOfWeek
} from '../../src/shared/dates';
import type {
  ExpenseInput,
  ExpenseRow,
  FinanceRange,
  FinanceScope,
  FinanceSummary,
  IncomeByCurrency,
  IncomeChart,
  IncomePart,
  IncomeSeries,
  IncomeStep,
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
 * - **заработано** — стоимость отрезков и завершённых задач с фиксированной ценой;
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
 *
 * Каждый расчёт принимает область (`FinanceScope`): все деньги, деньги одного
 * клиента или одного проекта. Экран один и тот же и в приложении целиком, и в
 * карточках клиента и проекта, поэтому и расчёт один — с фильтром.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function bounds(range: FinanceRange): { from: number; to: number } {
  if (!DATE.test(range.from) || !DATE.test(range.to)) {
    throw new Error('Неверные границы периода');
  }
  if (range.to < range.from) throw new Error('Конец периода раньше начала');
  // Конец включительный: период «по тридцатое» должен захватить весь день.
  return { from: startOfDay(range.from), to: endOfDay(range.to) };
}

// ─────────────────────────────────────────────── область

/**
 * Проекты, попадающие в область. null — все: тогда в счёт идёт и работа без
 * проекта, которой в области клиента или проекта по определению нет.
 */
function scopedProjectIds(scope: FinanceScope): string[] | null {
  const db = openDatabase();
  if (scope.projectId !== null) {
    const project = db.select().from(projects).where(eq(projects.id, scope.projectId)).get();
    if (!project) throw new Error('Проект не найден');
    return [project.id];
  }
  if (scope.clientId !== null) {
    const client = db.select().from(clients).where(eq(clients.id, scope.clientId)).get();
    if (!client) throw new Error('Клиент не найден');
    return db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.clientId, scope.clientId))
      .all()
      .map((row) => row.id);
  }
  return null;
}

/**
 * Условие «запись относится к одному из проектов». Пустой список проектов —
 * у клиента их ещё нет — означает «ни одной записи», а не «все».
 */
function inProjects(column: Column, ids: string[] | null): SQL | undefined {
  if (ids === null) return undefined;
  return inArray(column, ids.length === 0 ? ['—'] : ids);
}

/** Общий набор для итогов, диаграммы и сравнения. Все минуты уже учтены в отрезках. */
function earningsIn(range: FinanceRange, ids: string[] | null) {
  const span = bounds(range);
  const sessions = openDatabase()
    .select({
      projectId: workSessions.projectId,
      projectName: projects.name,
      taskId: workSessions.taskId,
      taskTitle: tasks.title,
      currency: workSessions.currency,
      earnedAt: workSessions.startedAt,
      minutes: workSessions.minutes,
      amountMinor: sql<number>`case when ${workSessions.isBillable} = 1 then ${workSessions.amountMinor} else 0 end`
    })
    .from(workSessions)
    .leftJoin(tasks, eq(workSessions.taskId, tasks.id))
    .leftJoin(projects, eq(workSessions.projectId, projects.id))
    .where(
      and(
        isNotNull(workSessions.endedAt),
        gte(workSessions.startedAt, span.from),
        lte(workSessions.startedAt, span.to),
        inProjects(workSessions.projectId, ids)
      )
    )
    .all();

  for (const task of fixedEarnings(span.from, span.to, ids)) {
    sessions.push({ ...task, minutes: 0 });
  }
  return sessions;
}

function paymentsIn(range: FinanceRange, ids: string[] | null) {
  return openDatabase()
    .select()
    .from(payments)
    .where(
      and(
        gte(payments.paidOn, range.from),
        lte(payments.paidOn, range.to),
        inProjects(payments.projectId, ids)
      )
    )
    .all();
}

function expensesIn(range: FinanceRange, ids: string[] | null) {
  return openDatabase()
    .select()
    .from(expenses)
    .where(
      and(
        gte(expenses.spentOn, range.from),
        lte(expenses.spentOn, range.to),
        inProjects(expenses.projectId, ids)
      )
    )
    .all();
}

// ─────────────────────────────────────────────── итоги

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
export function financeSummary(range: FinanceRange, scope: FinanceScope): FinanceSummary {
  const ids = scopedProjectIds(scope);
  const earnings = earningsIn(range, ids);
  const paymentRows = paymentsIn(range, ids);
  const expenseRows = expensesIn(range, ids);

  const buckets = new Map<string, Bucket>();
  const take = (currency: string): Bucket => {
    const found = buckets.get(currency) ?? emptyBucket(currency);
    buckets.set(currency, found);
    return found;
  };

  for (const row of earnings) {
    const bucket = take(row.currency);
    bucket.minutes += row.minutes;
    bucket.earnedMinor += row.amountMinor;
  }
  for (const payment of paymentRows) take(payment.currency).paidMinor += payment.amountMinor;
  for (const expense of expenseRows) take(expense.currency).expensesMinor += expense.amountMinor;

  // Ожидание оплаты считается по проектам, а не по общей сумме: переплата по
  // одному проекту не должна прятать долг по другому.
  const awaiting = new Map<string, { awaiting: number; overpaid: number }>();
  const perProject = new Map<string, { currency: string; earned: number; paid: number }>();
  const projectEntry = (id: string, currency: string) => {
    const found = perProject.get(id) ?? { currency, earned: 0, paid: 0 };
    perProject.set(id, found);
    return found;
  };
  for (const row of earnings) {
    if (row.projectId === null) continue;
    projectEntry(row.projectId, row.currency).earned += row.amountMinor;
  }
  for (const payment of paymentRows) {
    projectEntry(payment.projectId, payment.currency).paid += payment.amountMinor;
  }
  for (const entry of perProject.values()) {
    const sum = awaiting.get(entry.currency) ?? { awaiting: 0, overpaid: 0 };
    sum.awaiting += Math.max(0, entry.earned - entry.paid);
    sum.overpaid += Math.max(0, entry.paid - entry.earned);
    awaiting.set(entry.currency, sum);
  }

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

// ─────────────────────────────────────────────── доход по шкале

/** Больше столбцов на экране не разобрать, а запрос «по часам за год» — явная ошибка. */
const MAX_COLUMNS = 400;

const pad = (value: number): string => String(value).padStart(2, '0');

/** Начало столбца, в который попадает момент. */
function columnKey(ms: number, step: IncomeStep): string {
  const day = dayKey(ms);
  if (step === 'hour') return `${day}T${formatClock(ms).slice(0, 2)}`;
  if (step === 'week') return startOfWeek(day);
  if (step === 'month') return day.slice(0, 7);
  return day;
}

/** Все столбцы шкалы по порядку, включая пустые: шкала сплошная. */
function columnKeys(range: FinanceRange, step: IncomeStep): string[] {
  const keys: string[] = [];
  const push = (key: string): void => {
    if (keys[keys.length - 1] !== key) keys.push(key);
    if (keys.length > MAX_COLUMNS) {
      throw new Error('Слишком мелкий шаг для такого длинного периода — выберите шаг крупнее');
    }
  };

  if (step === 'month') {
    let year = Number(range.from.slice(0, 4));
    let month = Number(range.from.slice(5, 7));
    const last = range.to.slice(0, 7);
    for (;;) {
      const key = `${year}-${pad(month)}`;
      push(key);
      if (key >= last) break;
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
    return keys;
  }

  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    if (step === 'hour') {
      for (let hour = 0; hour < 24; hour += 1) push(`${day}T${pad(hour)}`);
    } else {
      push(step === 'week' ? startOfWeek(day) : day);
    }
  }
  return keys;
}

/**
 * Доход за период по шкале.
 *
 * Ряды — проекты, а в области одного проекта — его задачи: внутри проекта
 * делить его самого не на что. Отрезок целиком относится к столбцу, в
 * котором начался, — так же, как его относят к периоду итоги и отчёт
 * клиенту, иначе суммы столбцов разошлись бы с итогом. Минуты считаются по
 * всей работе, деньги — только по оплачиваемой.
 */
export function incomeChart(
  range: FinanceRange,
  scope: FinanceScope,
  step: IncomeStep
): IncomeChart {
  const ids = scopedProjectIds(scope);
  const keys = columnKeys(range, step);
  const index = new Map(keys.map((key, i) => [key, i]));
  const byTask = scope.projectId !== null;

  interface Draft {
    series: Map<string, IncomeSeries>;
    columns: Map<string, IncomePart>[];
  }
  const currencies = new Map<string, Draft>();

  for (const row of earningsIn(range, ids)) {
    const column = index.get(columnKey(row.earnedAt, step));
    if (column === undefined) continue;

    const draft = currencies.get(row.currency) ?? {
      series: new Map<string, IncomeSeries>(),
      columns: keys.map(() => new Map<string, IncomePart>())
    };
    currencies.set(row.currency, draft);

    const id =
      (byTask ? (row.taskId ?? (row.taskTitle ? 'project-fee' : null)) : row.projectId) ?? '';
    const label = byTask ? (row.taskTitle ?? 'без задачи') : (row.projectName ?? 'без проекта');

    const series = draft.series.get(id) ?? { id, label, amountMinor: 0, minutes: 0 };
    series.amountMinor += row.amountMinor;
    series.minutes += row.minutes;
    draft.series.set(id, series);

    const cell = draft.columns[column];
    if (cell === undefined) continue;
    const part = cell.get(id) ?? { seriesId: id, amountMinor: 0, minutes: 0 };
    part.amountMinor += row.amountMinor;
    part.minutes += row.minutes;
    cell.set(id, part);
  }

  const result: IncomeByCurrency[] = [...currencies.entries()].map(([currency, draft]) => {
    // Ряды по убыванию заработка (при равенстве — времени): так цвета рядов
    // совпадают с цветами долей в кольце рядом.
    const series = [...draft.series.values()].sort(
      (a, b) => b.amountMinor - a.amountMinor || b.minutes - a.minutes
    );
    const order = new Map(series.map((row, i) => [row.id, i]));
    return {
      currency,
      series,
      columns: draft.columns.map((cell) =>
        [...cell.values()].sort(
          (a, b) => (order.get(a.seriesId) ?? 0) - (order.get(b.seriesId) ?? 0)
        )
      )
    };
  });

  const total = (row: IncomeByCurrency): number =>
    row.series.reduce((sum, series) => sum + series.amountMinor, 0);

  return { step, keys, currencies: result.sort((a, b) => total(b) - total(a)) };
}

// ─────────────────────────────────────────────── сравнение проектов

/**
 * Сравнение проектов (БТ3.7).
 *
 * Главный показатель — сколько денег приносит час работы: у проекта с
 * фиксированной суммой ставки нет вовсе, и сравнивать проекты по тарифу
 * бессмысленно, а по фактической отдаче часа — осмысленно.
 */
export function projectEfficiency(range: FinanceRange, scope: FinanceScope): ProjectEfficiency[] {
  const db = openDatabase();
  const ids = scopedProjectIds(scope);

  const rows = db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(inProjects(projects.id, ids))
    .all();

  const earnings = earningsIn(range, ids);
  const paymentRows = paymentsIn(range, ids);
  const expenseRows = expensesIn(range, ids);

  return rows
    .map((row) => {
      const own = earnings.filter((entry) => entry.projectId === row.project.id);
      const minutes = own.reduce((sum, entry) => sum + entry.minutes, 0);
      const earnedMinor = own.reduce((sum, entry) => sum + entry.amountMinor, 0);
      const expensesMinor = expenseRows
        .filter((expense) => expense.projectId === row.project.id)
        .reduce((sum, expense) => sum + expense.amountMinor, 0);
      const paidMinor = paymentRows
        .filter((payment) => payment.projectId === row.project.id)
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
    .filter(
      (row) => row.minutes > 0 || row.earnedMinor > 0 || row.expensesMinor > 0 || row.paidMinor > 0
    )
    .sort((a, b) => b.perHourMinor - a.perHourMinor);
}

// ─────────────────────────────────────────────── расходы и поступления

export function listExpenses(range: FinanceRange, scope: FinanceScope): ExpenseRow[] {
  const ids = scopedProjectIds(scope);
  return openDatabase()
    .select()
    .from(expenses)
    .where(
      and(
        gte(expenses.spentOn, range.from),
        lte(expenses.spentOn, range.to),
        inProjects(expenses.projectId, ids)
      )
    )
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

export function listPayments(range: FinanceRange, scope: FinanceScope): PaymentRow[] {
  const ids = scopedProjectIds(scope);
  return openDatabase()
    .select()
    .from(payments)
    .where(
      and(
        gte(payments.paidOn, range.from),
        lte(payments.paidOn, range.to),
        inProjects(payments.projectId, ids)
      )
    )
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
export function moneyRows(range: FinanceRange, scope: FinanceScope): MoneyRow[] {
  const expenseRows = listExpenses(range, scope).map((row) => ({
    id: row.id,
    kind: 'expense' as const,
    projectId: row.projectId,
    title: row.title,
    amountMinor: row.amountMinor,
    currency: row.currency,
    day: row.spentOn,
    note: row.note
  }));

  const paymentRows = listPayments(range, scope).map((row) => ({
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
