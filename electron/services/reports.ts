import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, max } from 'drizzle-orm';
import { openDatabase } from '../db';
import { fixedEarnings } from './fixed-earnings';
import { clients, projects, reports, tasks, workSessions, reportCharges } from '../db/schema';
import { newId } from './ids';
import { currentZone, dayKey, endOfDay, startOfDay } from '../../src/shared/dates';
import type {
  FinanceRange,
  ReportDocument,
  ReportListRow,
  ReportRequest,
  ReportSource,
  ReportTask,
  ReportTotal,
  ReportWork,
  TaskStatus
} from '../../src/shared/ipc-api';

/**
 * Отчёты клиенту (БТ4).
 *
 * Жизнь отчёта в два шага:
 *
 * 1. **Черновик** собирается из отрезков каждый раз заново и ничего не
 *    пишет. Его можно смотреть, выгружать и пересобирать сколько угодно.
 * 2. **Выдача** превращает черновик в документ: в базе появляется запись со
 *    снимком документа, а отрезки получают состояние `invoiced`. С этого
 *    момента их не меняет ни правка, ни удаление, ни пересчёт тарифа
 *    (это правило работает с M6), иначе выданный документ разошёлся бы с
 *    базой.
 *
 * Если в документе ошибка, отчёт отзывают: отрезки возвращаются в работу,
 * после правок выдаётся новый отчёт под новым номером. Исправлять выданный
 * документ на месте нельзя — клиент уже видел его таким.
 *
 * Часы берутся из снимков в отрезках. Фиксированные начисления попадают
 * отдельными строками по дате завершения и защищены от повторной выдачи.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function bounds(range: FinanceRange): { from: number; to: number } {
  if (!DATE.test(range.from) || !DATE.test(range.to)) {
    throw new Error('Неверные границы периода');
  }
  if (range.to < range.from) throw new Error('Конец периода раньше начала');
  // Конец включительный: отчёт «по тридцатое» захватывает весь день.
  return { from: startOfDay(range.from), to: endOfDay(range.to) };
}

/** Сложить суммы по валютам, не смешивая их. */
function addTotal(totals: ReportTotal[], currency: string, amountMinor: number): void {
  const found = totals.find((row) => row.currency === currency);
  if (found) found.amountMinor += amountMinor;
  else totals.push({ currency, amountMinor });
}

interface Collected {
  document: ReportDocument;
  /** Отрезки, которые войдут в документ при выдаче. */
  sessionIds: string[];
  chargeKeys: string[];
  clientId: string;
}

function collect(request: ReportRequest): Collected {
  const db = openDatabase();
  const span = bounds(request.range);

  const project = db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, request.projectId))
    .get();
  if (!project) throw new Error('Проект не найден');

  const rows = db
    .select({ session: workSessions, taskTitle: tasks.title, taskStatus: tasks.status })
    .from(workSessions)
    .leftJoin(tasks, eq(workSessions.taskId, tasks.id))
    .where(
      and(
        eq(workSessions.projectId, request.projectId),
        gte(workSessions.startedAt, span.from),
        lte(workSessions.startedAt, span.to)
      )
    )
    .orderBy(asc(workSessions.startedAt))
    .all();

  // Номера отчётов, в которые уже попали отрезки периода, — чтобы сказать
  // человеку, где искать недостающие часы.
  const reportNumbers = new Map<string, number>();
  for (const row of db
    .select({ id: reports.id, number: reports.number })
    .from(reports)
    .where(eq(reports.projectId, request.projectId))
    .all()) {
    reportNumbers.set(row.id, row.number);
  }

  const byTask = new Map<string, ReportTask>();
  const totals: ReportTotal[] = [];
  const sessionIds: string[] = [];
  const excluded = { count: 0, minutes: 0, reportNumbers: [] as number[] };
  let minutes = 0;
  let hasActiveSession = false;

  for (const { session, taskTitle, taskStatus } of rows) {
    // Незакрытый отрезок ещё не имеет ни длительности, ни цены.
    if (session.endedAt === null) {
      hasActiveSession = true;
      continue;
    }
    if (session.state === 'invoiced') {
      excluded.count += 1;
      excluded.minutes += session.minutes;
      const number = session.reportId === null ? undefined : reportNumbers.get(session.reportId);
      if (number !== undefined && !excluded.reportNumbers.includes(number)) {
        excluded.reportNumbers.push(number);
      }
      continue;
    }
    const isBillable = session.isBillable === 1;
    if (!isBillable && !request.includeNonBillable) continue;

    const key = session.taskId ?? '';
    let task = byTask.get(key);
    if (task === undefined) {
      task = {
        taskId: session.taskId,
        title: taskTitle ?? 'Работа по проекту без задачи',
        status: (taskStatus as TaskStatus | null) ?? null,
        minutes: 0,
        totals: [],
        works: []
      };
      byTask.set(key, task);
    }

    // Неоплачиваемая работа показывается по нулевой цене при любой ставке:
    // флаг важнее тарифа, как и при пересчёте.
    const amountMinor = isBillable ? session.amountMinor : 0;
    const work: ReportWork = {
      sessionId: session.id,
      day: dayKey(session.startedAt),
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      minutes: session.minutes,
      note: session.note,
      rateMinorPerHour: isBillable ? session.rateMinorPerHour : null,
      amountMinor,
      currency: session.currency,
      isBillable,
      isManual: session.source === 'manual',
      isEdited: session.isEdited === 1
    };

    task.works.push(work);
    task.minutes += work.minutes;
    addTotal(task.totals, work.currency, amountMinor);
    addTotal(totals, work.currency, amountMinor);
    minutes += work.minutes;
    sessionIds.push(session.id);
  }

  const chargeKeys: string[] = [];
  const charged = new Map(
    db
      .select({ key: reportCharges.chargeKey, number: reports.number })
      .from(reportCharges)
      .innerJoin(reports, eq(reports.id, reportCharges.reportId))
      .where(eq(reports.projectId, request.projectId))
      .all()
      .map((row) => [row.key, row.number])
  );
  for (const { taskId, taskTitle, projectId, earnedAt, currency, amountMinor } of fixedEarnings(
    span.from,
    span.to,
    [request.projectId]
  )) {
    const charge = taskId === null ? 'project' : 'task';
    const key = charge + ':' + (taskId ?? projectId);
    const number = charged.get(key);
    if (number !== undefined) {
      excluded.count++;
      if (!excluded.reportNumbers.includes(number)) excluded.reportNumbers.push(number);
      continue;
    }
    const group = taskId ?? key;
    const task: ReportTask = byTask.get(group) ?? {
      taskId,
      title: taskTitle,
      status: taskId ? 'done' : null,
      minutes: 0,
      totals: [],
      works: []
    };
    task.works.push({
      sessionId: null,
      charge,
      day: dayKey(earnedAt),
      startedAt: earnedAt,
      endedAt: earnedAt,
      minutes: 0,
      note: taskId ? 'Фиксированная цена задачи' : 'Завершение проекта',
      rateMinorPerHour: null,
      amountMinor,
      currency,
      isBillable: true,
      isManual: false,
      isEdited: false
    });
    task.works.sort((a, b) => a.startedAt - b.startedAt);
    addTotal(task.totals, currency, amountMinor);
    addTotal(totals, currency, amountMinor);
    byTask.set(group, task);
    chargeKeys.push(key);
  }

  excluded.reportNumbers.sort((a, b) => a - b);

  // Задачи — в порядке первой работы по ним, работа без задачи — в конце:
  // так отчёт читается как хроника, а «прочее» не перебивает основное.
  const taskList = [...byTask.values()].sort((a, b) => {
    if (a.taskId === null && b.taskId === null) return 0;
    if (a.taskId === null) return 1;
    if (b.taskId === null) return -1;
    return (a.works[0]?.startedAt ?? 0) - (b.works[0]?.startedAt ?? 0);
  });

  return {
    clientId: project.project.clientId,
    sessionIds,
    chargeKeys,
    document: {
      timeZone: currentZone(),
      reportId: null,
      number: null,
      issuedAt: null,
      revokedAt: null,
      projectId: project.project.id,
      projectName: project.project.name,
      clientName: project.clientName,
      from: request.range.from,
      to: request.range.to,
      includeNonBillable: request.includeNonBillable,
      tasks: taskList,
      minutes,
      totals: totals.sort((a, b) => b.amountMinor - a.amountMinor),
      excluded,
      hasActiveSession,
      builtAt: Date.now()
    }
  };
}

/** Черновик отчёта: собирается заново и ничего не пишет. */
export function buildReport(request: ReportRequest): ReportDocument {
  return collect(request).document;
}

/**
 * Выдать отчёт клиенту.
 *
 * Запись отчёта и заморозка отрезков идут одной транзакцией: отчёт без
 * замороженных отрезков можно было бы молча разойти правкой, а замороженные
 * отрезки без отчёта нельзя было бы ни найти, ни разморозить.
 */
export function issueReport(request: ReportRequest): ReportDocument {
  const db = openDatabase();
  const { document, sessionIds, chargeKeys, clientId } = collect(request);

  if (sessionIds.length === 0 && !chargeKeys.length) {
    throw new Error(
      document.excluded.count > 0
        ? 'Вся работа за этот период уже выставлена в прежних отчётах'
        : 'За этот период по проекту нет работы — выдавать нечего'
    );
  }

  const id = newId('rep');
  const issuedAt = Date.now();

  return db.transaction((tx) => {
    const last = tx
      .select({ value: max(reports.number) })
      .from(reports)
      .where(eq(reports.clientId, clientId))
      .get();
    const number = (last?.value ?? 0) + 1;

    const issued: ReportDocument = { ...document, reportId: id, number, issuedAt };

    tx.insert(reports)
      .values({
        id,
        projectId: document.projectId,
        clientId,
        number,
        periodFrom: document.from,
        periodTo: document.to,
        issuedAt,
        revokedAt: null,
        snapshot: JSON.stringify(issued),
        createdAt: issuedAt
      })
      .run();

    for (const chargeKey of chargeKeys)
      tx.insert(reportCharges).values({ chargeKey, reportId: id }).run();
    // Условие на состояние повторено и здесь: между сборкой и записью
    // отрезок мог попасть в другой отчёт, и выставлять его дважды нельзя.
    const changed = tx
      .update(workSessions)
      .set({ state: 'invoiced', reportId: id })
      .where(
        and(
          inArray(workSessions.id, sessionIds),
          isNotNull(workSessions.endedAt),
          isNull(workSessions.reportId)
        )
      )
      .run().changes;

    if (changed !== sessionIds.length) {
      throw new Error('Часть отрезков успела измениться. Соберите отчёт заново.');
    }

    return issued;
  });
}

function parseSnapshot(raw: string, revokedAt: number | null): ReportDocument {
  const document = JSON.parse(raw) as ReportDocument;
  return { ...document, revokedAt };
}

export function getReport(reportId: string): ReportDocument {
  const row = openDatabase().select().from(reports).where(eq(reports.id, reportId)).get();
  if (!row) throw new Error('Отчёт не найден');
  return parseSnapshot(row.snapshot, row.revokedAt);
}

export function listReports(projectId: string | null): ReportListRow[] {
  const db = openDatabase();
  const query = db.select().from(reports);
  const rows = (projectId === null ? query : query.where(eq(reports.projectId, projectId)))
    .orderBy(desc(reports.issuedAt))
    .all();

  return rows.map((row) => {
    const document = parseSnapshot(row.snapshot, row.revokedAt);
    return {
      id: row.id,
      projectId: row.projectId,
      projectName: document.projectName,
      clientName: document.clientName,
      number: row.number,
      from: row.periodFrom,
      to: row.periodTo,
      issuedAt: row.issuedAt,
      revokedAt: row.revokedAt,
      minutes: document.minutes,
      totals: document.totals
    };
  });
}

/**
 * Отозвать отчёт.
 *
 * Запись остаётся — с пометкой и номером: отчёт уже побывал у клиента, и
 * через полгода должно быть видно, что он был и почему его заменили. Отрезки
 * возвращаются в подтверждённые: они были выставлены, значит человек их
 * уже проверял.
 */
export function revokeReport(reportId: string): void {
  const db = openDatabase();
  const row = db.select().from(reports).where(eq(reports.id, reportId)).get();
  if (!row) throw new Error('Отчёт не найден');
  if (row.revokedAt !== null) return;

  db.transaction((tx) => {
    tx.update(workSessions)
      .set({ state: 'confirmed', reportId: null })
      .where(eq(workSessions.reportId, reportId))
      .run();
    tx.delete(reportCharges).where(eq(reportCharges.reportId, reportId)).run();
    tx.update(reports).set({ revokedAt: Date.now() }).where(eq(reports.id, reportId)).run();
  });
}

/** Документ по источнику: черновик собирается, выданный читается из снимка. */
export function resolveSource(source: ReportSource): ReportDocument {
  return source.kind === 'draft' ? buildReport(source.request) : getReport(source.reportId);
}
