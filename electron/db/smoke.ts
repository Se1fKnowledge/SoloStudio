import { projectDirectoryChecks } from './project-directory.smoke';
import { app, BrowserWindow } from 'electron';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { openDatabase, rawConnection } from '.';
import { boardChecks } from './boards.smoke';
import { archiveChecks } from './archive.smoke';
import { projectBillingChecks } from './project-billing.smoke';
import { fixedPriceChecks } from './fixed-price.smoke';
import { planningChecks } from './planning.smoke';
import { clientCashChecks, clientChecks } from './clients.smoke';
import { navigationChecks } from './navigation.smoke';
import { timerPlanChecks } from './timer-plan.smoke';
import { checkDemoLaunch } from '../demo/smoke';
import { workSessions } from './schema';
import { and, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import * as catalog from '../services/catalog';
import * as timer from '../services/timer';
import {
  createManualSession,
  listOpenSessions,
  listSessions,
  updateSession
} from '../services/sessions';
import { saveTag, tagsBySession } from '../services/tags';
import { listBoard, moveTask, setTaskTags } from '../services/board';
import { listPlan, movePlanRow, setTaskPlan } from '../services/plan';
import { applyRateChange, listRateHistory, previewRateChange } from '../services/billing';
import {
  financeSummary,
  incomeChart,
  moneyRows,
  projectEfficiency,
  saveExpense,
  savePayment
} from '../services/finance';
import {
  buildReport,
  getReport,
  issueReport,
  listReports,
  revokeReport
} from '../services/reports';
import { reportHtml, writeReportFile } from '../services/report-export';
import {
  createThemeTemplate,
  currentTheme,
  listThemes,
  resolveTheme,
  themesFolder
} from '../services/themes';
import { buildBackup, importBackup, readBackup, writeBackup } from '../services/backup';
import { saveSettings } from '../services/settings';
import { THEME_TOKENS } from '../../src/shared/themes';
import {
  clientDetail,
  listClientCards,
  listProjectCards,
  setProjectCompleted
} from '../services/overview';
import { amountMinor } from '../../src/shared/money';
import { WHOLE_SCOPE } from '../../src/shared/ipc-api';
import { minutesFromMs, shouldAutoPauseOnIdle } from '../../src/shared/timer-math';
import {
  addDays,
  currentZone,
  setTimeZone,
  dayKey,
  endOfDay,
  startOfDay
} from '../../src/shared/dates';
import { sliceForDay } from '../../src/shared/grid';

/**
 * Самопроверка нативного модуля — часть Definition of Done для M0.
 *
 * Зачем она нужна именно на M0. better-sqlite3 — нативный модуль: его нужно
 * пересобирать под ABI Electron, и его нельзя упаковывать внутрь asar. Ошибка
 * в любой из этих двух настроек не видна в режиме разработки и проявляется
 * только в собранном установщике. Если поймать это на M1 вместе со схемой
 * данных, отладка становится вдвое дороже, поэтому проверяем здесь и сейчас.
 *
 * Приложение запускается с ключом --smoke-db=<путь>, пишет отчёт в этот файл
 * и выходит с кодом 0 или 1. Так проверка работает и на машине разработчика,
 * и в CI, где графической оболочки нет.
 */
interface SmokeReport {
  ok: boolean;
  startedAt: string;
  packaged: boolean;
  platform: string;
  arch: string;
  electron: string;
  node: string;
  dbPath: string;
  sqliteVersion?: string;
  betterSqlite3Path?: string;
  rowId?: number | null;
  note?: string | null;
  countViaDrizzle?: number | null;
  error?: string;
}

/**
 * Самопроверка каталога — автоматический прогон сценария из Definition of Done
 * для M1: создать клиента, проект и задачу и увидеть их после перезапуска.
 *
 * Выполняется в два запуска приложения: фаза write создаёт записи, фаза read
 * читает их в новом процессе. Так проверяется именно сохранность на диске, а
 * не содержимое памяти. Чтобы не касаться рабочих данных, скрипт запускает
 * приложение с ключом --user-data-dir, указывающим на временную папку.
 */

/**
 * Смена тарифа по БП1 — отдельной функцией, чтобы фаза каталога не разбухла.
 *
 * Проверяется то, ради чего правило и написано: старая работа не дорожает
 * сама собой. Три охвата дают три разных ответа на один и тот же вопрос
 * «сколько теперь стоит сделанное», и ни один из них не трогает отрезки,
 * попавшие в выданный отчёт или посчитанные человеком вручную.
 */

/**
 * Финансовые итоги (БТ3).
 *
 * Проверяется то, что легче всего перепутать: заработано — это стоимость
 * работы, получено — пришедшие деньги, ожидает оплаты — разница, а прибыль
 * считается дважды, по начислению и по деньгам. Если эти четыре числа
 * поедут, ошибка попадёт прямо в счёт клиенту.
 */
function financeChecks(
  projectId: string,
  clientId: string,
  taskId: string
): Record<string, unknown> {
  const result: Record<string, unknown> = { ok: false };
  const today = dayKey(Date.now());

  saveExpense(null, {
    projectId,
    title: 'подписка на инструмент',
    amount: '1500',
    spentOn: today,
    note: 'проверка расходов'
  });
  savePayment(null, {
    projectId,
    amount: '3000',
    paidOn: today,
    note: 'аванс'
  });

  const range = { from: addDays(today, -7), to: today };
  const summary = financeSummary(range, WHOLE_SCOPE);
  const bucket = summary.buckets[0];
  const efficiency = projectEfficiency(range, WHOLE_SCOPE).find(
    (row) => row.projectId === projectId
  );

  result.bucket = bucket;
  result.efficiency = efficiency;

  if (bucket === undefined || efficiency === undefined) return result;

  // Заработок за неделю — это отрезки из проверок тарифа: пересчитанный час
  // по 1000 ₽, час с ручной ценой 999 ₽ и двухчасовой после пересчёта.
  // Позавчерашний час по 2500 ₽ в неделю тоже попадает.
  result.ok =
    bucket.paidMinor === 300000 &&
    bucket.expensesMinor === 150000 &&
    bucket.earnedMinor === bucket.accrualProfitMinor + bucket.expensesMinor &&
    bucket.cashProfitMinor === bucket.paidMinor - bucket.expensesMinor &&
    // Ожидание оплаты — разница между заработанным и полученным, не меньше нуля.
    bucket.awaitingMinor === Math.max(0, bucket.earnedMinor - bucket.paidMinor) &&
    bucket.overpaidMinor === Math.max(0, bucket.paidMinor - bucket.earnedMinor) &&
    // Отдача часа: заработок, делённый на часы.
    efficiency.perHourMinor ===
      Math.round((efficiency.earnedMinor * 60) / Math.max(1, efficiency.minutes)) &&
    efficiency.profitMinor === efficiency.earnedMinor - efficiency.expensesMinor;

  // Область (0.9.2): у единственного клиента и его единственного проекта
  // итоги обязаны совпасть с общими — вся работа здесь их.
  const clientScope = { clientId, projectId: null };
  const projectScope = { clientId: null, projectId };
  const byClient = financeSummary(range, clientScope).buckets[0];
  const byProject = financeSummary(range, projectScope).buckets[0];
  const sameAsWhole = (row: typeof bucket | undefined): boolean =>
    row !== undefined && JSON.stringify(row) === JSON.stringify(bucket);

  // Шкала дохода: сумма столбцов равна заработку, шкала сплошная.
  const byDay = incomeChart(range, WHOLE_SCOPE, 'day');
  const columnsTotal = (byDay.currencies[0]?.columns ?? [])
    .flat()
    .reduce((sum, part) => sum + part.amountMinor, 0);
  const byHour = incomeChart({ from: today, to: today }, WHOLE_SCOPE, 'hour');
  const byMonth = incomeChart({ from: '2026-11-15', to: '2027-02-03' }, WHOLE_SCOPE, 'month');
  const byWeek = incomeChart({ from: '2026-11-04', to: '2026-11-17' }, WHOLE_SCOPE, 'week');
  // Внутри проекта ряды — задачи, а не сам проект.
  const tasksSeries = incomeChart(range, projectScope, 'day').currencies[0]?.series ?? [];
  let tooFineRejected = false;
  try {
    incomeChart({ from: '2026-01-01', to: '2026-12-31' }, WHOLE_SCOPE, 'hour');
  } catch {
    tooFineRejected = true;
  }
  const moneyOfProject = moneyRows(range, projectScope).length;

  result.scope = {
    clientSame: sameAsWhole(byClient),
    projectSame: sameAsWhole(byProject),
    dayKeys: byDay.keys.length,
    columnsTotal,
    hourKeys: byHour.keys.length,
    monthKeys: byMonth.keys,
    weekKeys: byWeek.keys,
    tasksSeries: tasksSeries.map((row) => row.label),
    tooFineRejected,
    moneyOfProject
  };
  const scopeOk =
    sameAsWhole(byClient) &&
    sameAsWhole(byProject) &&
    byDay.keys.length === 8 &&
    byDay.keys[0] === range.from &&
    columnsTotal === bucket.earnedMinor &&
    byHour.keys.length === 24 &&
    byMonth.keys.join(',') === '2026-11,2026-12,2027-01,2027-02' &&
    byWeek.keys.join(',') === '2026-11-02,2026-11-09,2026-11-16' &&
    tasksSeries.length > 0 &&
    tasksSeries.every((row) => row.id === taskId) &&
    tooFineRejected &&
    // Расход и поступление этого проекта.
    moneyOfProject === 2;

  result.ok = result.ok === true && scopeOk;
  return result;
}

/**
 * Отчёты клиенту (БТ4) — сценарий M8.
 *
 * Проверяется путь отчёта целиком: черновик считает ровно ту работу, что
 * лежит в базе, и ничего не меняет; три формата выгрузки действительно
 * записываются; выдача замораживает отрезки и не даёт выставить их второй
 * раз; отзыв возвращает их в работу, а номер не освобождает.
 */
async function reportChecks(projectId: string, taskId: string): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = { ok: false };
  const db = openDatabase();
  const today = dayKey(Date.now());
  const range = { from: addDays(today, -7), to: today };
  const request = { projectId, range, includeNonBillable: false };

  // Ожидание считается прямо по базе, мимо службы отчётов.
  const inRange = db
    .select()
    .from(workSessions)
    .where(
      and(
        eq(workSessions.projectId, projectId),
        isNotNull(workSessions.endedAt),
        gte(workSessions.startedAt, startOfDay(range.from)),
        lte(workSessions.startedAt, endOfDay(range.to))
      )
    )
    .all();
  const open = inRange.filter((row) => row.state !== 'invoiced' && row.isBillable === 1);
  const expectedAmount = open.reduce((sum, row) => sum + row.amountMinor, 0);
  const expectedMinutes = open.reduce((sum, row) => sum + row.minutes, 0);
  const alreadyInvoiced = inRange.filter((row) => row.state === 'invoiced').length;
  const stateOf = (id: string): string | undefined =>
    db.select().from(workSessions).where(eq(workSessions.id, id)).get()?.state;

  // 1. Черновик ничего не меняет в базе.
  const statesBefore = inRange.map((row) => row.state).join(',');
  const draft = buildReport(request);
  const works = draft.tasks.flatMap((task) => task.works);
  const statesAfter = inRange.map((row) => stateOf(row.id)).join(',');

  result.draft = {
    works: works.length,
    expectedWorks: open.length,
    amount: draft.totals[0]?.amountMinor ?? 0,
    expectedAmount,
    minutes: draft.minutes,
    excluded: draft.excluded.count,
    task: draft.tasks[0]?.title ?? null,
    status: draft.tasks[0]?.status ?? null
  };
  const draftOk =
    works.length === open.length &&
    works.length > 0 &&
    draft.totals.length === 1 &&
    draft.totals[0]?.amountMinor === expectedAmount &&
    draft.minutes === expectedMinutes &&
    draft.excluded.count === alreadyInvoiced &&
    draft.projectName === 'Корпоративный сайт' &&
    draft.tasks[0]?.taskId === taskId &&
    draft.tasks[0]?.status === 'todo' &&
    // Ручной ввод виден в документе (БП4).
    works.every((work) => work.isManual) &&
    statesBefore === statesAfter;

  // 2. Выгрузка во все три формата.
  const dir = app.getPath('userData');
  const csvPath = join(dir, 'report.csv');
  const xlsxPath = join(dir, 'report.xlsx');
  const pdfPath = join(dir, 'report.pdf');
  await writeReportFile(draft, 'csv', csvPath);
  await writeReportFile(draft, 'xlsx', xlsxPath);
  await writeReportFile(draft, 'pdf', pdfPath);

  const csv = readFileSync(csvPath, 'utf8');
  const csvLines = csv.split('\r\n').filter((line) => line !== '');
  const xlsx = readFileSync(xlsxPath);
  const pdf = readFileSync(pdfPath);
  result.files = {
    csvLines: csvLines.length,
    csvBom: csv.charCodeAt(0) === 0xfeff,
    xlsxBytes: xlsx.length,
    pdfBytes: pdf.length
  };
  const filesOk =
    csv.charCodeAt(0) === 0xfeff &&
    // Заголовок, по строке на работу и строка итога.
    csvLines.length === works.length + 2 &&
    (csvLines[0] ?? '').includes('Описание работы;') &&
    csv.includes('Вёрстка главной страницы') &&
    xlsx.subarray(0, 2).toString('latin1') === 'PK' &&
    xlsx.readUInt32LE(xlsx.length - 22) === 0x06054b50 &&
    pdf.subarray(0, 5).toString('latin1') === '%PDF-' &&
    statSync(pdfPath).size > 2000;

  // Текст из базы не превращается в разметку документа.
  const hostile = reportHtml({
    ...draft,
    tasks: draft.tasks.map((task) => ({
      ...task,
      works: task.works.map((work) => ({ ...work, note: '<script>alert(1)</script>' }))
    }))
  });
  const escaped = !hostile.includes('<script>') && hostile.includes('&lt;script&gt;');

  // 3. Выдача замораживает работу.
  const issued = issueReport(request);
  const firstHtml = reportHtml(issued);
  const otherZone = currentZone() === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo';
  setTimeZone(otherZone);
  const frozenZone = reportHtml(getReport(issued.reportId!)) === firstHtml;
  setTimeZone('system');
  result.frozenZone = frozenZone;
  const frozen = db
    .select()
    .from(workSessions)
    .where(eq(workSessions.reportId, issued.reportId ?? ''))
    .all();
  let editBlocked = false;
  const sample = frozen[0];
  if (sample !== undefined) {
    try {
      updateSession(sample.id, {
        taskId: sample.taskId,
        projectId: sample.projectId,
        isBillable: true,
        note: 'попытка правки',
        startedAt: sample.startedAt,
        endedAt: sample.endedAt ?? sample.startedAt + 60_000,
        amount: '',
        tagIds: []
      });
    } catch {
      editBlocked = true;
    }
  }
  const second = buildReport(request);
  let doubleIssueBlocked = false;
  try {
    issueReport(request);
  } catch {
    doubleIssueBlocked = true;
  }
  result.issued = {
    number: issued.number,
    frozen: frozen.length,
    editBlocked,
    secondDraftTasks: second.tasks.length,
    secondExcluded: second.excluded,
    doubleIssueBlocked
  };
  const issueOk =
    frozenZone &&
    issued.number === 1 &&
    frozen.length === works.length &&
    frozen.every((row) => row.state === 'invoiced') &&
    editBlocked &&
    second.tasks.length === 0 &&
    second.excluded.count === alreadyInvoiced + works.length &&
    second.excluded.reportNumbers.join(',') === '1' &&
    doubleIssueBlocked;

  // 4. Отзыв возвращает работу и не освобождает номер.
  revokeReport(issued.reportId ?? '');
  const released = db
    .select()
    .from(workSessions)
    .where(eq(workSessions.reportId, issued.reportId ?? ''))
    .all().length;
  const back = frozen.map((row) => stateOf(row.id));
  const reissued = issueReport(request);
  const list = listReports(projectId);
  const revokedDoc = getReport(issued.reportId ?? '');
  result.revoke = {
    released,
    back,
    reissuedNumber: reissued.number,
    list: list.map((row) => `${row.number}:${row.revokedAt === null ? 'выдан' : 'отозван'}`)
  };
  const revokeOk =
    released === 0 &&
    back.every((state) => state === 'confirmed') &&
    reissued.number === 2 &&
    list.length === 2 &&
    list[0]?.number === 2 &&
    list[0]?.revokedAt === null &&
    list[1]?.revokedAt !== null &&
    revokedDoc.revokedAt !== null &&
    reportHtml(revokedDoc).includes('Отозван');

  result.checks = { draftOk, filesOk, escaped, issueOk, revokeOk };
  result.ok = draftOk && filesOk && escaped && issueOk && revokeOk;
  return result;
}

/**
 * Темы оформления (БП7) — сценарий M9.
 *
 * Тема из файла должна применяться, а всё опасное — отсекаться: адрес в
 * значении цвета (сеть, БП6), неизвестные ключи, путь за пределы папки тем.
 * Сломанный файл не оставляет приложение без оформления.
 */
function themeChecks(): Record<string, unknown> {
  const result: Record<string, unknown> = { ok: false };
  const folder = themesFolder();

  const builtin = listThemes().filter((theme) => theme.kind === 'builtin').length;
  const template = createThemeTemplate('dark');
  const fromTemplate = resolveTheme(template.id);

  writeFileSync(
    join(folder, 'опасная.json'),
    JSON.stringify({
      name: 'Опасная',
      base: 'light',
      colors: { bg: '#000000', accent: 'url(http://example.com/x)', radius: '9999px', foo: '#fff' }
    }),
    'utf8'
  );
  const hostile = resolveTheme('file:опасная.json');

  writeFileSync(join(folder, 'битая.json'), '{ не json', 'utf8');
  const broken = resolveTheme('file:битая.json');
  const escape = resolveTheme('file:../solostudio.db');

  saveSettings({ theme: template.id });
  const chosen = currentTheme();

  result.template = { id: template.id, tokens: Object.keys(fromTemplate.tokens).length };
  result.hostile = { tokens: hostile.tokens, error: hostile.error };
  result.broken = broken.error;
  result.escape = escape.error;
  result.ok =
    builtin === 3 &&
    fromTemplate.error === null &&
    fromTemplate.base === 'dark' &&
    Object.keys(fromTemplate.tokens).length === THEME_TOKENS.length &&
    JSON.stringify(hostile.tokens) === JSON.stringify({ bg: '#000000' }) &&
    hostile.base === 'light' &&
    (hostile.error ?? '').includes('accent') &&
    broken.base === 'system' &&
    broken.error !== null &&
    escape.base === 'system' &&
    escape.error !== null &&
    chosen.id === template.id &&
    listThemes().some((theme) => theme.id === template.id && theme.error === null);
  return result;
}

/**
 * Резервная копия (БТ5) — сценарий M9.
 *
 * Копия должна возвращать данные строка в строку, а всё, что могло бы
 * сломать замену на полпути, — отклоняться до неё: чужой формат, копия из
 * будущей версии, лишние таблицы и столбцы, висячие ссылки. Отклонённый
 * импорт не меняет ни одной строки.
 */
function backupChecks(): Record<string, unknown> {
  const result: Record<string, unknown> = { ok: false };
  const dir = app.getPath('userData');
  const path = join(dir, 'backup.json');
  const count = (table: string): number =>
    (rawConnection().prepare(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n;

  const summary = writeBackup(path);
  const original = JSON.parse(readFileSync(path, 'utf8')) as {
    schema: number;
    tables: Record<string, Record<string, unknown>[]>;
  };

  const variant = (name: string, change: (copy: typeof original) => void): string => {
    const copy = JSON.parse(JSON.stringify(original)) as typeof original;
    change(copy);
    const target = join(dir, name);
    writeFileSync(target, JSON.stringify(copy), 'utf8');
    return target;
  };
  const rejected = (target: string): boolean => {
    try {
      readBackup(target);
      return false;
    } catch {
      return true;
    }
  };

  writeFileSync(join(dir, 'not-json.json'), 'просто текст', 'utf8');
  const oldPlan =
    readBackup(
      variant('old-plan.json', (copy) => {
        copy.schema -= 1;
        for (const row of copy.tables.tasks ?? []) delete row.plan_order;
      })
    ).backup.tables.tasks ?? [];
  const previousOrder = [...oldPlan].sort(
    (a, b) =>
      Number(a.board_order) - Number(b.board_order) || Number(a.created_at) - Number(b.created_at)
  );
  const oldPlanKept = oldPlan.length === 4 && previousOrder.every((row, i) => row.plan_order === i);
  const rejections = {
    notJson: rejected(join(dir, 'not-json.json')),
    contacts: rejected(
      variant('contacts.json', (copy) => {
        const client = copy.tables.clients?.[0];
        if (client) client.contacts_json = '[{"value":"no type"}]';
      })
    ),
    links: rejected(
      variant('links.json', (copy) => {
        const client = copy.tables.clients?.[0];
        if (client) client.resources_json = 'broken';
      })
    ),
    future: rejected(variant('future.json', (copy) => (copy.schema += 1))),
    unknownTable: rejected(variant('table.json', (copy) => (copy.tables['чужая'] = []))),
    unknownColumn: rejected(
      variant('column.json', (copy) => {
        const first = copy.tables['clients']?.[0];
        if (first) first['лишний'] = 1;
      })
    )
  };

  // Висячая ссылка проходит проверку формата, но откатывается при замене.
  const dangling = readBackup(
    variant('dangling.json', (copy) => {
      const first = copy.tables['work_sessions']?.[0];
      if (first) first['project_id'] = 'prj_нет_такого';
    })
  ).backup;
  const sessionsBefore = count('work_sessions');
  const tagsBefore = count('tags');
  let danglingRolledBack = false;
  try {
    importBackup(dangling);
  } catch {
    danglingRolledBack = count('work_sessions') === sessionsBefore && count('tags') === tagsBefore;
  }

  // Обратный ход: всё, что появилось после копии, после загрузки исчезает,
  // а остальное совпадает строка в строку.
  saveTag('session', null, { name: 'после копии', colour: '#8b96ff', outlined: false });
  const { snapshot } = importBackup(readBackup(path).backup);
  const tagGone = !rawConnection().prepare("SELECT 1 FROM tags WHERE name = 'после копии'").get();
  const restored = buildBackup().tables;
  const same = Object.entries(original.tables).every(
    ([table, rows]) => JSON.stringify(restored[table]) === JSON.stringify(rows)
  );

  result.summary = {
    clients: summary.counts['clients'],
    sessions: summary.counts['work_sessions'],
    reports: summary.counts['reports']
  };
  result.rejections = rejections;
  result.danglingRolledBack = danglingRolledBack;
  result.oldPlanKept = oldPlanKept;
  result.roundTrip = { tagGone, same, snapshot: existsSync(snapshot) };
  result.ok =
    summary.counts['clients'] === 1 &&
    (summary.counts['work_sessions'] ?? 0) > 0 &&
    summary.counts['reports'] === 2 &&
    Object.values(rejections).every(Boolean) &&
    danglingRolledBack &&
    oldPlanKept &&
    tagGone &&
    same &&
    existsSync(snapshot);
  return result;
}

function rateChangeChecks(projectId: string, taskId: string): Record<string, unknown> {
  const result: Record<string, unknown> = { ok: false };
  const db = openDatabase();

  const day = (shift: number): number => startOfDay(addDays(dayKey(Date.now()), shift));

  // Три часа работы: позавчера, вчера и сегодня, все по ставке 2500 ₽/ч.
  const older = createManualSession({
    taskId,
    projectId: null,
    isBillable: true,
    note: 'позавчера',
    startedAt: day(-2) + 10 * 60 * 60_000,
    endedAt: day(-2) + 11 * 60 * 60_000,
    amount: '',
    tagIds: []
  });
  const middle = createManualSession({
    taskId,
    projectId: null,
    isBillable: true,
    note: 'вчера',
    startedAt: day(-1) + 10 * 60 * 60_000,
    endedAt: day(-1) + 11 * 60 * 60_000,
    amount: '',
    tagIds: []
  });
  const manual = createManualSession({
    taskId,
    projectId: null,
    isBillable: true,
    note: 'со своей ценой',
    startedAt: day(-1) + 12 * 60 * 60_000,
    endedAt: day(-1) + 13 * 60 * 60_000,
    amount: '999',
    tagIds: []
  });

  result.startAmounts = [older.amountMinor, middle.amountMinor, manual.amountMinor];

  // Отрезок в выданном отчёте: его не трогает никакой пересчёт (допущение А7).
  db.update(workSessions).set({ state: 'invoiced' }).where(eq(workSessions.id, older.id)).run();

  const base = {
    projectId,
    rate: '5000',
    effectiveFrom: dayKey(day(-1)),
    from: null,
    to: null,
    note: 'подняли ставку'
  };

  // 1. Только с даты изменения: позавчерашний час остаётся по старой цене.
  const forward = applyRateChange({ ...base, scope: 'forward' as const });
  result.forward = {
    sessions: forward.sessions,
    before: forward.beforeMinor,
    after: forward.afterMinor,
    skippedInvoiced: forward.skippedInvoiced,
    skippedManual: forward.skippedManual
  };

  const afterForward = [older.id, middle.id, manual.id].map(
    (id) => db.select().from(workSessions).where(eq(workSessions.id, id)).get()?.amountMinor ?? -1
  );
  result.afterForward = afterForward;

  // 2. Весь проект: теперь и позавчерашний? Нет — он в отчёте, его не трогаем.
  const all = applyRateChange({ ...base, rate: '1000', scope: 'all' as const });
  const afterAll = [older.id, middle.id, manual.id].map(
    (id) => db.select().from(workSessions).where(eq(workSessions.id, id)).get()?.amountMinor ?? -1
  );
  result.all = { sessions: all.sessions, skippedInvoiced: all.skippedInvoiced };
  result.afterAll = afterAll;

  // 3. Предварительный показ ничего не меняет.
  const before = db.select().from(workSessions).where(eq(workSessions.id, middle.id)).get();
  previewRateChange({ ...base, rate: '9999', scope: 'all' as const });
  const untouched =
    db.select().from(workSessions).where(eq(workSessions.id, middle.id)).get()?.amountMinor ===
    before?.amountMinor;
  result.previewIsSafe = untouched;

  // 4. Период требует обеих дат.
  let periodNeedsDates = false;
  try {
    previewRateChange({ ...base, scope: 'period' as const });
  } catch {
    periodNeedsDates = true;
  }
  result.periodNeedsDates = periodNeedsDates;

  result.history = listRateHistory(projectId).map((row) => row.rateMinorPerHour);

  result.ok =
    older.amountMinor === 250000 &&
    middle.amountMinor === 250000 &&
    manual.amountMinor === 99900 &&
    // «С даты изменения» захватывает вчерашний час и двухчасовой отрезок,
    // заведённый сегодня для сводок. Позавчерашний в диапазон не попадает
    // вовсе, поэтому он не «пропущен», а просто вне охвата; ручной пропущен.
    forward.sessions === 2 &&
    forward.skippedInvoiced === 0 &&
    forward.skippedManual === 1 &&
    afterForward[0] === 250000 &&
    afterForward[1] === 500000 &&
    afterForward[2] === 99900 &&
    // «Весь проект» видит и позавчерашний — и именно его пропускает как
    // попавший в выданный отчёт.
    all.sessions === 2 &&
    all.skippedInvoiced === 1 &&
    afterAll[0] === 250000 &&
    afterAll[1] === 100000 &&
    afterAll[2] === 99900 &&
    untouched &&
    periodNeedsDates &&
    (result.history as number[]).length === 2;

  return result;
}

export async function runCatalogSmokeTest(
  reportPath: string,
  phase: 'write' | 'read'
): Promise<boolean> {
  const report: Record<string, unknown> = {
    ok: false,
    phase,
    startedAt: new Date().toISOString(),
    packaged: app.isPackaged,
    userDataPath: app.getPath('userData')
  };

  try {
    if (phase === 'write') {
      const client = catalog.createClient({
        name: 'ООО «Ромашка»',
        contact: 'anna@romashka.ru',
        note: 'проверка сохранности данных',
        // Однопиксельный PNG: проверяем, что фото доезжает до базы и обратно.
        avatar:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        links: 'https://example.com/repo\nhttps://example.com/макеты',
        tagIds: [
          saveTag('client', null, { name: 'постоянный', colour: '#8b96ff', outlined: false }).id
        ]
      });
      const project = catalog.createProject({
        clientId: client.id,
        name: 'Корпоративный сайт',
        note: '',
        currency: 'RUB',
        billingMode: 'mixed',
        rate: '2500',
        fixedFee: '30000',
        budget: '',
        startsOn: null,
        endsOn: null
      });
      const task = catalog.createTask({
        projectId: project.id,
        title: 'Вёрстка главной страницы',
        description: '',
        status: 'todo',
        priority: 'high',
        isBillable: true,
        estimateMinutes: 480,
        fixedPrice: '',
        plannedFrom: null,
        plannedTo: null
      });

      // Доска (БТ1.12): три задачи, которые сейчас разложим по колонкам.
      const first = catalog.createTask({
        projectId: project.id,
        title: 'Первая',
        description: '',
        status: 'todo',
        priority: 'normal',
        isBillable: true,
        estimateMinutes: null,
        fixedPrice: '',
        plannedFrom: null,
        plannedTo: null
      });
      const second = catalog.createTask({
        projectId: project.id,
        title: 'Вторая',
        description: '',
        status: 'todo',
        priority: 'normal',
        isBillable: true,
        estimateMinutes: null,
        fixedPrice: '',
        plannedFrom: null,
        plannedTo: null
      });
      const third = catalog.createTask({
        projectId: project.id,
        title: 'Третья',
        description: '',
        status: 'todo',
        priority: 'normal',
        isBillable: true,
        estimateMinutes: null,
        fixedPrice: '5000',
        plannedFrom: null,
        plannedTo: null
      });

      // «Третью» поднимаем в начало колонки, «Первую» уводим в работу.
      moveTask(third.id, 'todo', 0);
      moveTask(first.id, 'doing', 0);
      setTaskTags(second.id, [
        saveTag('task', null, { name: 'срочное', colour: '#8b96ff', outlined: false }).id
      ]);

      report.clientId = client.id;
      report.projectId = project.id;
      report.taskId = task.id;
      // Двухчасовой отрезок по задаче: без него сводки считали бы нули и
      // проверяли сами себя. Ставка проекта 2500 ₽/ч, значит два часа — это
      // 5000 ₽, и ровно это должно оказаться в карточке клиента.
      createManualSession({
        taskId: task.id,
        projectId: null,
        isBillable: true,
        note: 'работа для сводки',
        startedAt: Date.now() - 3 * 60 * 60_000,
        endedAt: Date.now() - 60 * 60_000,
        amount: '',
        tagIds: []
      });

      // Смена тарифа и историческая стоимость (БП1, БТ1.7).
      const rateChange = rateChangeChecks(project.id, task.id);
      report.rateChange = rateChange;

      // Финансовые итоги (БТ3).
      const finance = financeChecks(project.id, client.id, task.id);
      report.finance = finance;

      // Отчёты клиенту (БТ4): после денег, потому что выдача замораживает
      // отрезки, а проверкам тарифа и итогов нужны живые.
      const reportsCheck = await reportChecks(project.id, task.id);
      report.reports = reportsCheck;

      // Темы (БП7) и резервная копия (БТ5). Копия — последней из проверок
      // данных: она снимает и тут же возвращает всё, что заведено выше.
      const themesCheck = themeChecks();
      report.themes = themesCheck;

      // Таймлайн (БТ1.13): план ставится на дни и не должен ничего знать об
      // учтённом времени.
      setTaskPlan(first.id, '2026-10-05', '2026-10-07');
      setTaskPlan(second.id, '2026-10-06', '2026-10-06');
      movePlanRow({
        id: second.id,
        targetId: task.id,
        placement: 'before',
        filter: { projectId: project.id, includeDone: true }
      });

      let badRangeRejected = false;
      try {
        setTaskPlan(third.id, '2026-10-09', '2026-10-02');
      } catch {
        badRangeRejected = true;
      }
      let halfPlanRejected = false;
      try {
        setTaskPlan(third.id, '2026-10-09', null);
      } catch {
        halfPlanRejected = true;
      }
      report.planRejections = { badRangeRejected, halfPlanRejected };

      const backupCheck = backupChecks();
      report.backup = backupCheck;

      report.boardOrderAfterMove = listBoard({
        projectId: project.id,
        tagId: null,
        billableOnly: false
      })
        .filter((card) => card.status === 'todo')
        .map((card) => card.title);
      // Проверяем, что суммы легли целыми копейками, а не как есть строкой.
      report.rateMinorPerHour = project.rateMinorPerHour;
      report.fixedFeeMinor = project.fixedFeeMinor;
      report.taskFixedPriceMinor = third.fixedPriceMinor;
      report.ok =
        project.rateMinorPerHour === 250000 &&
        project.fixedFeeMinor === 3000000 &&
        task.fixedPriceMinor === null &&
        third.fixedPriceMinor === 500000 &&
        // Смена тарифа (БП1) и отказы неверного плана (БТ1.13).
        rateChange.ok === true &&
        finance.ok === true &&
        reportsCheck.ok === true &&
        themesCheck.ok === true &&
        backupCheck.ok === true &&
        badRangeRejected &&
        halfPlanRejected;
    } else {
      const clients = catalog.listClients();
      const projects = clients[0] ? catalog.listProjects(clients[0].id) : [];
      const tasks = projects[0] ? catalog.listTasks(projects[0].id) : [];

      // Доска после перезапуска: порядок карточек хранится в базе, а не
      // выводится из даты создания, поэтому обязан совпасть с тем, как его
      // оставили (БТ1.12).
      const board = listBoard({ projectId: null, tagId: null, billableOnly: false });
      const todo = board.filter((card) => card.status === 'todo').map((card) => card.title);
      const doing = board.filter((card) => card.status === 'doing').map((card) => card.title);
      const tagged = board.find((card) => card.title === 'Вторая');
      const byTag = listBoard({
        projectId: null,
        tagId: tagged?.tags[0]?.id ?? null,
        billableOnly: false
      });

      const planRows = listPlan({ projectId: null, includeDone: false });
      const planned = planRows
        .filter((row) => row.plannedFrom !== null)
        .map((row) => `${row.title}: ${row.plannedFrom}..${row.plannedTo}`)
        .sort();
      const unplanned = planRows.filter((row) => row.plannedFrom === null).map((row) => row.title);

      // Независимость плана от факта: у задачи с планом нет ни одной рабочей
      // сессии, и наоборот — постановка в план её не завела (БТ1.13).
      const plannedIds = new Set(planRows.filter((row) => row.plannedFrom).map((row) => row.id));
      const sessionsOfPlanned = listSessions(0, Date.now() + 365 * 24 * 60 * 60_000).filter(
        (session) => session.taskId !== null && plannedIds.has(session.taskId)
      );

      report.planAfterRestart = planned;
      report.planOrderAfterRestart = planRows.map((row) => row.title);
      report.unplanned = unplanned.sort();
      report.sessionsTouchedByPlan = sessionsOfPlanned.length;

      report.boardAfterRestart = { todo, doing };
      report.taggedTask = tagged?.tags.map((tag) => tag.name) ?? [];
      report.filteredByTag = byTag.map((card) => card.title);

      // Сводки по клиентам и проектам: деньги и часы считаются из рабочих
      // сессий, а фото, ссылки и теги клиента обязаны пережить перезапуск.
      const clientCards = listClientCards('all');
      const card = clientCards[0];
      const detail = card === undefined ? null : clientDetail(card.id, 'all');
      const projectCards = listProjectCards('all', null);
      const projectCard = projectCards[0];

      if (projectCard !== undefined) setProjectCompleted(projectCard.id, true);
      const completed = listProjectCards('all', null)[0]?.completedAt !== null;
      if (projectCard !== undefined) setProjectCompleted(projectCard.id, false);

      report.overview = {
        clients: clientCards.length,
        projectsOfClient: card?.projectsCount ?? 0,
        minutes: card?.minutes ?? 0,
        amountMinor: card?.totals[0]?.amountMinor ?? 0,
        avatarKept: (detail?.avatar ?? '').startsWith('data:image/png'),
        linksKept: (detail?.links ?? '').split('\n').length,
        tagsKept: detail?.tags.map((tag) => tag.name) ?? [],
        projectBillable: projectCard?.isBillable ?? false,
        projectTasks: projectCard?.tasksCount ?? 0,
        completedToggled: completed,
        backToWork: listProjectCards('all', null)[0]?.completedAt === null
      };

      // Выданные отчёты после перезапуска: оба на месте, отозванный помечен,
      // а отрезки действующего по-прежнему заморожены.
      const issuedReports = listReports(null);
      const activeReport = issuedReports[0];
      const activeDoc = activeReport === undefined ? null : getReport(activeReport.id);
      const activeWorks = activeDoc?.tasks.reduce((sum, item) => sum + item.works.length, 0) ?? 0;
      const frozenAfterRestart =
        activeReport === undefined
          ? []
          : openDatabase()
              .select()
              .from(workSessions)
              .where(eq(workSessions.reportId, activeReport.id))
              .all();
      report.reportsAfterRestart = {
        list: issuedReports.map(
          (row) => `${row.number}:${row.revokedAt === null ? 'выдан' : 'отозван'}`
        ),
        works: activeWorks,
        frozen: frozenAfterRestart.length
      };
      const reportsKept =
        issuedReports.length === 2 &&
        activeReport?.number === 2 &&
        activeReport.revokedAt === null &&
        issuedReports[1]?.revokedAt !== null &&
        activeWorks > 0 &&
        frozenAfterRestart.length === activeWorks &&
        frozenAfterRestart.every((row) => row.state === 'invoiced');

      // Выбранная тема — это настройка в базе: она переживает перезапуск.
      const themeAfterRestart = currentTheme();
      const themeKept =
        themeAfterRestart.id.startsWith('file:') && themeAfterRestart.error === null;
      report.themeAfterRestart = themeAfterRestart.id;

      report.clients = clients.length;
      report.projects = projects.length;
      report.tasks = tasks.length;
      report.clientName = clients[0]?.name ?? null;
      report.projectName = projects[0]?.name ?? null;
      report.taskTitle = tasks[0]?.title ?? null;
      report.rateAfterRestart = projects[0]?.rateMinorPerHour ?? null;
      report.ok =
        clients.length === 1 &&
        projects.length === 1 &&
        // Четыре задачи: одна из проверки каталога и три с доски.
        tasks.length === 4 &&
        // Ставка проекта — 1000 ₽/ч: столько осталось после проверок смены
        // тарифа в фазе записи. Снимок в 2500 ₽/ч там же и проверяется.
        projects[0]?.rateMinorPerHour === 100000 &&
        todo.length === 3 &&
        todo[0] === 'Третья' &&
        doing.length === 1 &&
        doing[0] === 'Первая' &&
        tagged?.tags.length === 1 &&
        tagged.tags[0]?.name === 'срочное' &&
        byTag.length === 1 &&
        byTag[0]?.title === 'Вторая' &&
        planRows[0]?.title === 'Вторая' &&
        planRows[1]?.title === 'Вёрстка главной страницы' &&
        planRows[2]?.title === 'Первая' &&
        planRows[3]?.title === 'Третья' &&
        planned.length === 2 &&
        planned[0] === 'Вторая: 2026-10-06..2026-10-06' &&
        planned[1] === 'Первая: 2026-10-05..2026-10-07' &&
        unplanned.includes('Третья') &&
        sessionsOfPlanned.length === 0 &&
        clientCards.length === 1 &&
        card?.projectsCount === 1 &&
        // Пять часов работы: два для сводки и три из проверок тарифа.
        card.minutes === 300 &&
        // 2 500,00 ₽ отчётного часа + 1 000,00 ₽ пересчитанного +
        // 999,00 ₽ с ручной ценой + 2 000,00 ₽ двухчасового после пересчёта.
        card.totals[0]?.amountMinor === 649900 &&
        (detail?.avatar ?? '').startsWith('data:image/png') &&
        detail?.links.split('\n').length === 2 &&
        detail.tags[0]?.name === 'постоянный' &&
        projectCards.length === 1 &&
        projectCard?.isBillable === true &&
        projectCard.tasksCount === 4 &&
        completed &&
        listProjectCards('all', null)[0]?.completedAt === null &&
        reportsKept &&
        themeKept;
    }
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  return report.ok === true;
}

/** Отрезок, которым закрывается восстановленная сессия: ровно полтора часа. */
const RECOVERY_SPAN_MS = 90 * 60_000;
/** Сколько «простоя» подставляется в фазе start. */
const IDLE_MS = 5 * 60_000;

/**
 * Самопроверка таймера — автоматический прогон сценария из Definition of Done
 * для M2: приложение закрывается с запущенным таймером, а после перезапуска
 * незакрытая сессия находится и закрывается без потери времени (БП5).
 *
 * Почему в два запуска. Восстановление по самой своей природе проверяется
 * только на новом процессе: фаза start оставляет сессию открытой и выходит —
 * это и есть имитация аварийного завершения, — а второй запуск должен найти
 * её в базе. Заодно проверяются инварианты, которые нельзя доверять
 * интерфейсу: единственность активной сессии (БП3) и то, что время простоя
 * в счёт не попадает (БТ2.6).
 *
 * Сам простой подделать нельзя: вместо него проверяется решение о паузе на
 * подставленных значениях и последствия паузы в базе.
 */

/**
 * Правка отрезка по БТ2.8 — отдельной функцией, чтобы фаза восстановления
 * не превратилась в простыню.
 *
 * Проверяются вещи, которые легко сломать незаметно: ставка при смене
 * привязки, сохранность тегов при переносе границ и стоимость, заданная
 * руками. Последнее особенно важно: перенос блока по сетке не должен
 * пересчитывать сумму, которую человек вписал сам.
 */
function editingChecks(sessionId: string, projectId: string | null): Record<string, unknown> {
  const result: Record<string, unknown> = { ok: false };

  const first = saveTag('session', null, { name: 'созвон', colour: '#8b96ff', outlined: false });
  const second = saveTag('session', null, {
    name: '  Созвон ',
    colour: '#8b96ff',
    outlined: false
  });
  result.sameTagReused = first.id === second.id;

  const other = saveTag('session', null, { name: 'правки', colour: '#8b96ff', outlined: false });
  const before = getSessionById(sessionId);
  if (before === undefined) throw new Error('Отрезок для правки не найден');

  // Привязка меняется с задачи на проект целиком, добавляются теги.
  const moved = updateSession(sessionId, {
    taskId: null,
    projectId,
    isBillable: true,
    note: before.note,
    startedAt: before.startedAt,
    endedAt: before.endedAt ?? before.startedAt,
    amount: '',
    tagIds: [first.id, other.id]
  });
  result.taskCleared = moved.taskId === null;
  result.projectKept = moved.projectId === projectId;
  result.rateFromProject = moved.rateMinorPerHour;
  result.tagsAttached = listSessionTags(sessionId).length;

  // Стоимость задаётся руками, потом отрезок переносится на час вперёд:
  // сумма обязана остаться, а теги — уцелеть.
  updateSession(sessionId, {
    taskId: null,
    projectId,
    isBillable: true,
    note: moved.note,
    startedAt: moved.startedAt,
    endedAt: moved.endedAt ?? moved.startedAt,
    amount: '777',
    tagIds: [first.id, other.id]
  });

  const shifted = updateSession(sessionId, {
    taskId: null,
    projectId,
    isBillable: true,
    note: moved.note,
    startedAt: moved.startedAt + 60 * 60_000,
    endedAt: (moved.endedAt ?? moved.startedAt) + 60 * 60_000,
    amount: '777',
    tagIds: [first.id, other.id]
  });
  result.amountKept = shifted.amountMinor;
  result.overriddenKept = shifted.isAmountOverridden;
  result.tagsAfterMove = listSessionTags(sessionId).length;
  result.movedByHour = shifted.startedAt === moved.startedAt + 60 * 60_000;

  // Перенос на уже занятое время отклоняется (БП2).
  let overlapRejected = false;
  const neighbour = createManualSession({
    taskId: null,
    projectId,
    isBillable: true,
    note: 'соседний отрезок',
    startedAt: shifted.startedAt + 3 * 60 * 60_000,
    endedAt: shifted.startedAt + 4 * 60 * 60_000,
    amount: '',
    tagIds: []
  });
  try {
    updateSession(sessionId, {
      taskId: null,
      projectId,
      isBillable: true,
      note: shifted.note,
      startedAt: neighbour.startedAt,
      endedAt: neighbour.endedAt ?? neighbour.startedAt,
      amount: '',
      tagIds: []
    });
  } catch {
    overlapRejected = true;
  }
  result.overlapRejected = overlapRejected;

  result.ok =
    result.sameTagReused === true &&
    result.taskCleared === true &&
    result.projectKept === true &&
    moved.rateMinorPerHour === 250000 &&
    result.tagsAttached === 2 &&
    shifted.amountMinor === 77700 &&
    shifted.isAmountOverridden === 1 &&
    result.tagsAfterMove === 2 &&
    result.movedByHour === true &&
    overlapRejected;

  return result;
}

export function runTimerSmokeTest(reportPath: string, phase: 'start' | 'recover'): boolean {
  const report: Record<string, unknown> = {
    ok: false,
    phase,
    startedAt: new Date().toISOString(),
    packaged: app.isPackaged,
    userDataPath: app.getPath('userData')
  };

  try {
    if (phase === 'start') {
      const client = catalog.createClient({
        name: 'ИП Сидоров',
        contact: '',
        note: '',
        avatar: null,
        links: '',
        tagIds: []
      });
      const project = catalog.createProject({
        clientId: client.id,
        name: 'Мобильное приложение',
        note: '',
        currency: 'RUB',
        billingMode: 'hourly',
        rate: '2500',
        fixedFee: '',
        budget: '',
        startsOn: null,
        endsOn: null
      });
      const task = catalog.createTask({
        projectId: project.id,
        title: 'Экран профиля',
        description: '',
        status: 'doing',
        priority: 'normal',
        isBillable: true,
        estimateMinutes: null,
        fixedPrice: '',
        plannedFrom: null,
        plannedTo: null
      });

      const started = timer.startTimer({
        taskId: task.id,
        confirmed: true,
        plan: { mode: 'countdown', minutes: 180 },
        note: 'вёрстка',
        isBillable: true
      });
      report.sessionId = started.id;
      report.rateSnapshot = started.rateMinorPerHour;

      // Сессию отодвигаем на два часа назад. Иначе проверить автопаузу нечем:
      // pauseTimer намеренно не пускает момент паузы раньше начала сессии, а
      // только что запущенный таймер идёт миллисекунды. Ждать два часа в
      // самопроверке нельзя, поэтому начало правится прямо в базе — это
      // единственное место, где проверка обходит службы.
      const backdatedStart = started.startedAt - 2 * 60 * 60_000;
      openDatabase()
        .update(workSessions)
        .set({ startedAt: backdatedStart })
        .where(eq(workSessions.id, started.id))
        .run();
      report.backdatedStart = backdatedStart;

      // БП3: вторая сессия поверх идущей не заводится.
      let secondStartRejected = false;
      try {
        timer.startTimer({
          taskId: task.id,
          confirmed: true,
          plan: { mode: 'countdown', minutes: 180 },
          note: 'вторая',
          isBillable: true
        });
      } catch {
        secondStartRejected = true;
      }
      report.secondStartRejected = secondStartRejected;
      // БП3 проверяется по числу незакрытых сессий, а не по дате: начало
      // только что было переписано.
      const openCount = listOpenSessions().length;
      report.openSessionsAfterSecondStart = openCount;

      // Решение об автопаузе — на подставленных значениях простоя.
      const running = { running: true, paused: false };
      const idleDecisions = {
        overThreshold: shouldAutoPauseOnIdle(10 * 60, 5, running),
        underThreshold: shouldAutoPauseOnIdle(60, 5, running),
        watchingDisabled: shouldAutoPauseOnIdle(10 * 60, 0, running),
        alreadyPaused: shouldAutoPauseOnIdle(10 * 60, 5, { running: true, paused: true })
      };
      report.idleDecisions = idleDecisions;

      // Автопауза по простою: момент паузы отодвигается назад на длительность
      // бездействия, поэтому эти пять минут в счёт не попадут.
      const paused = timer.pauseTimer('idle', Date.now() - IDLE_MS);
      const shiftedBack = paused.pausedAt !== null && Date.now() - paused.pausedAt >= IDLE_MS;
      report.pausedAtShiftedBack = shiftedBack;
      report.autoPauseReason = paused.autoPauseReason;

      const resumed = timer.resumeTimer();
      report.pausedMs = resumed.pausedMs;
      report.pausedAtCleared = resumed.pausedAt === null;

      timer.heartbeat();
      const alive = timer.getActiveSession();
      const heartbeatWritten = alive !== null && alive.lastHeartbeatAt !== null;
      report.heartbeatWritten = heartbeatWritten;

      // Сессия остаётся открытой намеренно: следующий запуск должен её найти.
      report.ok =
        secondStartRejected &&
        openCount === 1 &&
        started.rateMinorPerHour === 250000 &&
        shiftedBack &&
        paused.autoPauseReason === 'idle' &&
        resumed.pausedAt === null &&
        resumed.pausedMs >= IDLE_MS &&
        heartbeatWritten &&
        idleDecisions.overThreshold &&
        !idleDecisions.underThreshold &&
        !idleDecisions.watchingDisabled &&
        !idleDecisions.alreadyPaused;
    } else {
      // БП5: незакрытая сессия найдена при старте, решение за пользователем.
      const found = timer.detectRecoveryOnStartup();
      report.recoveryFound = found !== null;
      report.recoveryPending = timer.isRecoveryPending();
      if (found === null) throw new Error('После перезапуска незакрытая сессия не найдена');

      report.sessionId = found.id;
      const restored = timer.getTimerRun(found);
      if (restored.plan.mode !== 'countdown' || restored.plan.minutes !== 180)
        throw new Error('Настройки таймера потеряны после перезапуска');
      report.restoredPlan = restored.plan;
      report.pausedMsAfterRestart = found.pausedMs;
      report.taskLinkSurvived = found.taskId !== null;

      // Закрываем ровно полутора часами от начала: из них пять минут были
      // простоем, значит в счёт должны попасть 85 минут, а не 90.
      const endedAt = found.startedAt + RECOVERY_SPAN_MS;
      const closed = timer.resolveRecovery('close', endedAt);
      if (closed === null) throw new Error('Закрытие восстановленной сессии не вернуло запись');

      const expectedMinutes = minutesFromMs(RECOVERY_SPAN_MS - found.pausedMs);
      const expectedAmount = amountMinor(expectedMinutes, 250000);
      const pendingAfter = timer.isRecoveryPending();
      const stillOpen = timer.getActiveSession() !== null;

      const edited = updateSession(closed.id, {
        taskId: closed.taskId,
        projectId: closed.projectId,
        startedAt: closed.startedAt,
        endedAt,
        isBillable: true,
        note: 'Уточнили описание после паузы',
        amount: '',
        tagIds: []
      });
      report.pausePreserved =
        edited.minutes === closed.minutes && edited.amountMinor === closed.amountMinor;
      report.minutes = closed.minutes;
      report.expectedMinutes = expectedMinutes;
      report.amountMinor = closed.amountMinor;
      report.expectedAmountMinor = expectedAmount;
      report.recoveryPendingAfter = pendingAfter;
      report.stillOpen = stillOpen;

      const view = listSessions(found.startedAt - 1, found.startedAt + 1)[0];
      report.clientName = view?.clientName ?? null;
      report.projectName = view?.projectName ?? null;
      report.taskTitle = view?.taskTitle ?? null;
      report.state = view?.state ?? null;

      // Работа в пределах суток может перейти через полночь: начал в 23:00,
      // закончил в 01:00 — это два часа одной работы. Запись остаётся одной,
      // а в сетке недели рисуется двумя кусками, по куску в каждом столбце.
      const crossDay = addDays(dayKey(found.startedAt), -3);
      const nextDay = addDays(crossDay, 1);
      const crossStart = startOfDay(crossDay) + 23 * 60 * 60_000;
      const crossEnd = startOfDay(nextDay) + 60 * 60_000;

      const crossing = createManualSession({
        taskId: found.taskId,
        projectId: null,
        isBillable: true,
        note: 'работа через полночь',
        startedAt: crossStart,
        endedAt: crossEnd,
        amount: '',
        tagIds: []
      });

      const firstPiece = sliceForDay(
        crossStart,
        crossEnd,
        startOfDay(crossDay),
        startOfDay(nextDay)
      );
      const secondPiece = sliceForDay(
        crossStart,
        crossEnd,
        startOfDay(nextDay),
        startOfDay(addDays(nextDay, 1))
      );
      // Отрезок принадлежит тому дню, когда работа началась.
      const inStartDay = listSessions(startOfDay(crossDay), endOfDay(crossDay)).some(
        (row) => row.id === crossing.id
      );

      report.crossesMidnight = {
        minutes: crossing.minutes,
        amountMinor: crossing.amountMinor,
        firstPiece,
        secondPiece,
        listedInStartDay: inStartDay
      };

      const crossingOk =
        crossing.minutes === 120 &&
        crossing.amountMinor === amountMinor(120, 250000) &&
        firstPiece !== null &&
        firstPiece.topMinutes === 23 * 60 &&
        firstPiece.lengthMinutes === 60 &&
        firstPiece.cutEnd &&
        secondPiece !== null &&
        secondPiece.topMinutes === 0 &&
        secondPiece.lengthMinutes === 60 &&
        secondPiece.cutStart &&
        inStartDay;

      // БТ2.8: у отрезка правится всё — привязка, теги, границы, длительность
      // и стоимость. Проверяем самое опасное: смену привязки с задачи на
      // проект целиком, сохранность тегов при переносе и то, что заданная
      // руками стоимость переносом не стирается (БП8).
      const editable = editingChecks(crossing.id, found.projectId);
      report.editing = editable;

      report.ok =
        report.pausePreserved === true &&
        editable.ok &&
        crossingOk &&
        found.pausedMs >= IDLE_MS &&
        closed.minutes === expectedMinutes &&
        expectedMinutes === 85 &&
        closed.amountMinor === expectedAmount &&
        closed.endedAt === endedAt &&
        !pendingAfter &&
        !stillOpen &&
        view?.clientName === 'ИП Сидоров' &&
        view?.projectName === 'Мобильное приложение' &&
        view?.taskTitle === 'Экран профиля' &&
        view?.state === 'draft';
    }
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? error.name + ': ' + error.message : String(error);
  }

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  return report.ok === true;
}

/**
 * Самопроверка отрисовки.
 *
 * Сборка и проверка типов не запускают ни одной строчки интерфейса: экран,
 * падающий на первом же обращении к несуществующему полю, собирается без
 * единого замечания. Поэтому окно поднимается по-настоящему, в него грузится
 * тот же файл, что и в рабочем режиме, и проверяется, что React отрисовал
 * содержимое, а в консоли нет ошибок.
 *
 * Окно невидимое: проверка должна работать и в CI, где её запускают под xvfb.
 */
export async function runRendererSmokeTest(
  reportPath: string,
  shotPath?: string,
  shotTab?: string,
  workflow = false
): Promise<boolean> {
  const report: Record<string, unknown> = {
    ok: false,
    startedAt: new Date().toISOString(),
    packaged: app.isPackaged
  };

  const consoleErrors: string[] = [];
  let window: BrowserWindow | null = null;

  try {
    window = new BrowserWindow({
      width: 1280,
      height: 800,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    // level 3 — error. Предупреждения не считаем поводом для отказа: их
    // печатают и сторонние библиотеки, а ошибка в отрисовке — это отказ.
    window.webContents.on('console-message', (event) => {
      if (event.level === 'error') consoleErrors.push(event.message);
    });
    window.webContents.on('render-process-gone', (_event, details) => {
      consoleErrors.push('процесс отрисовки упал: ' + details.reason);
    });
    window.webContents.on('preload-error', (_event, path, error) => {
      consoleErrors.push('preload не загрузился (' + path + '): ' + error.message);
    });

    const loaded = new Promise<void>((resolve, reject) => {
      window?.webContents.once('did-finish-load', () => resolve());
      window?.webContents.once('did-fail-load', (_e, code, description) =>
        reject(new Error('страница не загрузилась: ' + description + ' (' + code + ')'))
      );
      setTimeout(() => reject(new Error('страница не загрузилась за 30 секунд')), 30_000);
    });

    const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devServerUrl !== undefined) {
      await window.loadURL(devServerUrl);
    } else {
      await window.loadFile(join(__dirname, '../renderer/index.html'));
    }
    await loaded;

    // React монтируется в микрозадаче после загрузки документа, а данные
    // приходят из IPC ещё позже — даём экрану дойти до содержимого.
    await new Promise((resolve) => setTimeout(resolve, 2_000));

    const probe = (await window.webContents.executeJavaScript(
      `(() => {
        const root = document.getElementById('root');
        const text = document.body.innerText;
        const blockGeometry = Array.from(document.querySelectorAll('[data-session]')).map((el) => {
          const column = el.parentElement;
          const height = column === null ? 0 : column.getBoundingClientRect().height;
          const expectedTop = (Number(el.getAttribute('data-top')) / 1440) * height;
          const actualTop = parseFloat(el.style.top);
          return {
            top: Math.round(actualTop),
            expectedTop: Math.round(expectedTop),
            offBy: Math.abs(actualTop - expectedTop)
          };
        });
        return {
          bridge: typeof window.solostudio === 'object' && window.solostudio !== null,
          mounted: root !== null && root.childElementCount > 0,
          heading: text.includes('SoloStudio'),
          tabs: ['Время', 'Задачи', 'План', 'Клиенты', 'Проекты', 'Настройки'].filter((t) =>
            text.includes(t)
          ),
          counter: /\\d\\d:\\d\\d:\\d\\d/.test(text),
          weekColumns: ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].filter((d) => text.includes(d)),
          stepButtons: ['1 ч', '30 м', '15 м', '5 м'].filter((s) => text.includes(s)),
          hourRuler: /\\b12:00\\b/.test(text) && /\\b23:00\\b/.test(text),
          blocks: blockGeometry.length,
          misplacedBlocks: blockGeometry.filter((b) => b.offBy > 1).length,
          blockGeometry,
          bridgeMissingScreen: text.includes('Мост preload не загрузился')
        };
      })()`
    )) as {
      bridge: boolean;
      mounted: boolean;
      heading: boolean;
      tabs: string[];
      counter: boolean;
      blocks: number;
      misplacedBlocks: number;
      blockGeometry: { top: number; expectedTop: number; offBy: number }[];
      weekColumns: string[];
      stepButtons: string[];
      hourRuler: boolean;
      bridgeMissingScreen: boolean;
    };

    report.bridge = probe.bridge;
    report.mounted = probe.mounted;
    report.heading = probe.heading;
    report.tabs = probe.tabs;
    report.counter = probe.counter;
    report.blocks = probe.blocks;
    report.misplacedBlocks = probe.misplacedBlocks;
    report.blockGeometry = probe.blockGeometry;
    report.weekColumns = probe.weekColumns;
    report.stepButtons = probe.stepButtons;
    report.hourRuler = probe.hourRuler;
    report.bridgeMissingScreen = probe.bridgeMissingScreen;
    report.consoleErrors = consoleErrors;

    // Доска на своей вкладке: проба нажимает её, как это сделал бы человек.
    const boardProbe = (await window.webContents.executeJavaScript(
      `(async () => {
        const open = async (label) => {
          const tab = Array.from(document.querySelectorAll('button')).find(
            (b) => b.textContent.trim() === label
          );
          if (!tab) return null;
          tab.click();
          await new Promise((r) => setTimeout(r, 600));
          return document.body.innerText;
        };

        const tasksText = await open('Задачи');
        if (tasksText === null) {
          return { opened: false, columns: [], filters: [], plan: [], pages: [], preview: null };
        }

        // Проверяем саму опцию, а не регистр или поведение innerText у select.
        const projectFilter = document.querySelector('main select[aria-label="Фильтр по проекту"]');
        const allProjects = projectFilter?.querySelector('option[value=""]')?.textContent.trim().toLowerCase() === 'все проекты';

        const planText = await open('План');
        const clientsText = await open('Клиенты');
        const projectsText = await open('Проекты');
        const moneyText = await open('Деньги');
        const reportsText = await open('Отчёты');

        // Предпросмотр отчёта — фрейм с документом: он должен получить HTML
        // и занять место на экране, а не схлопнуться в полоску.
        const frame = document.querySelector('iframe[title="Предпросмотр отчёта"]');
        const preview = frame === null
          ? {
              found: false,
              html: 0,
              height: 0,
              emptyHint: (reportsText ?? '').includes('Отчёт строится по проекту')
            }
          : {
              found: true,
              emptyHint: false,
              html: (frame.getAttribute('srcdoc') ?? '').length,
              height: Math.round(frame.getBoundingClientRect().height)
            };
        // innerText отдаёт текст уже преобразованным: у заголовков стоит
        // text-transform: uppercase, поэтому сравниваем без учёта регистра.
        const has = (value, needle) =>
          value !== null && value.toLowerCase().includes(needle.toLowerCase());
        const settingsText = await open('Настройки');
        const pages = [
          has(moneyText, '+ расход') ? 'деньги' : '',
          has(clientsText, 'Заработано') && has(clientsText, 'К получению') ? 'клиенты' : '',
          has(projectsText, 'Начислено') && has(projectsText, 'По клиентам') ? 'проекты' : '',
          has(tasksText, 'Список') && has(tasksText, 'Новая задача') ? 'задачи' : '',
          has(reportsText, 'Выдать клиенту') && has(reportsText, 'Выданные отчёты') ? 'отчёты' : '',
          has(settingsText, 'Оформление') && has(settingsText, 'Резервная копия') ? 'настройки' : ''
        ].filter((value) => value !== '');

        return {
          opened: true,
          preview,
          columns: ['к работе', 'в работе', 'на проверке', 'готово'].filter((c) =>
            has(tasksText, c)
          ),
          filters: [
            allProjects ? 'все проекты' : '',
            ...['все теги', 'только оплачиваемые'].filter((f) => has(tasksText, f))
          ].filter(Boolean),
          pages,
          plan:
            planText === null
              ? []
              : ['скрыть готовые', 'только без дат', '2 нед.', '4 нед.', '8 нед.'].filter((p) =>
                  planText.includes(p)
                )
        };
      })()`
    )) as {
      opened: boolean;
      columns: string[];
      filters: string[];
      plan: string[];
      pages: string[];
      preview: { found: boolean; html: number; height: number; emptyHint: boolean } | null;
    };

    report.board = boardProbe;

    // Запись только в специально выделенную новую БД (см. main.ts).
    // Проверяем цепочку, которую чтение заголовков и прямые вызовы IPC пропускали.
    if (workflow) {
      report.workflow = await window.webContents.executeJavaScript(
        `(async () => {
          const sleep = () => new Promise(resolve => setTimeout(resolve, 50));
          const wait = async (probe, label) => {
            for(let attempt = 0; attempt < 90; attempt++) {
              const value = probe();
              if (value) return value;
              await sleep();
            }
            const error = document.querySelector('[role=alert]')?.innerText || '';
            throw new Error('Проверка интерфейса: ' + label + ' ' + error);
          };
          const modal = () => [...document.querySelectorAll('dialog[open]')].at(-1);
          const click = async (label, area = document) => {
            const button = await wait(() => [...area.querySelectorAll('button')].find(
              item => item.textContent.trim() === label && !item.disabled
            ), label);
            button.click();
            await sleep();
          };
          const enter = (field, value) => {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set;
            setter.call(field, value);
            field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', {bubbles:true}));
          };
          const enterTitle = async (title) => {
            const field = await wait(() => modal()?.querySelector('input[required]'), title);
            enter(field, title);
            await sleep();
          };
          const save = async () => {
            const form = modal();
            await click('Сохранить', form);
            await wait(() => !form.isConnected, 'сохранение ' + form.querySelector('h2')?.textContent);
          };
          const nav = document.querySelector('.sidebar');
          await click('Задачи', nav);
          await click('Список');
          await click('Новая задача');
          await enterTitle('Согласовать структуру сайта');
          await click('+ Создать проект', modal());
          await enterTitle('Новый сайт');
          await click('+ Создать клиента', modal());
          await enterTitle('Студия «Север»');
          await save();
          await wait(() => modal()?.querySelector('select')?.value, 'новый клиент выбран');
          const setChoice=async(label,value)=>{
            const element=await wait(()=>modal()?.querySelector('[aria-label="'+label+'"]'),label);
            element.value=value; element.dispatchEvent(new Event('change',{bubbles:true}));await sleep();
          };
          await setChoice('Способ расчёта','mixed');
          await save();
          await wait(() => modal()?.querySelector('select')?.value, 'новый проект выбран');
          await click('Новый тег', modal());
          enter(modal().querySelector('[aria-label="Новый тег"]'), 'Дизайн');
          await click('Добавить тег', modal());
          await save();
          await wait(() => document.querySelector('.task-row')?.innerText.includes('Согласовать структуру сайта'), 'задача в списке');
          await click('Доска');
          const add = async (status, title, fixedPrice) => {
            const button = await wait(() => document.querySelector('[data-status="' + status + '"] header button'), status);
            button.click();
            await enterTitle(title);
            await wait(() => !modal()?.querySelector('select[required]') || modal().querySelector('select[required]').value, 'выбор проекта');
            if (fixedPrice) {
              await setChoice('Оплата задачи','fixed');
              enter(modal().querySelector('input[inputmode="decimal"]'), fixedPrice);
              await sleep();
            }
            await save();
            await wait(() => document.querySelector('[data-status="' + status + '"]')?.innerText.includes(title), title);
          };
          await add('doing', 'Подготовить макет главной');
          await click('Проекты', nav);
          const project = await wait(() => [...document.querySelectorAll('main button')].find(b => b.innerText.includes('Новый сайт')), 'карточка проекта');
          project.click();
          const projectNav = await wait(() => document.querySelector('main nav'), 'меню проекта');
          await click('Доска', projectNav);
          await add('review', 'Проверить мобильную версию', '5000');
          await wait(() => document.querySelector('[data-status="review"] .task-card')?.innerText.includes('5 000,00 ₽'), 'цена на канбане проекта');
          await click('Задачи', nav);
          const filter = await wait(() => document.querySelector('[aria-label="Фильтр по проекту"]'), 'общая доска');
          if (filter.value !== '') throw new Error('Проект изменил общий фильтр');
          await wait(() => document.querySelector('[data-status="review"] .task-card')?.innerText.includes('5 000,00 ₽'), 'цена на общем канбане');
          await add('done', 'Собрать материалы');
          const rows = await window.solostudio.board.list({projectId:null,tagId:null,billableOnly:false});
          if (rows.length !== 4 || new Set(rows.map(r => r.status)).size !== 4 ||
              !rows.some(r => r.tags.some(t => t.name === 'Дизайн'))) throw new Error('Потеряны статусы, задачи или теги');
          await click('Настройки',nav);
          enter(await wait(() => document.querySelector('select[aria-label="Рабочий часовой пояс"]'), 'настройки'), 'Europe/Berlin');
          enter(document.querySelector('input[aria-label="Лимит задач в работе"]'), '1');
          await click('Сохранить', document.querySelector('main form'));
          await wait(() => document.querySelector('.zone-link')?.innerText === 'Europe/Berlin', 'смена пояса');
          await click('Задачи',nav);
          await add('doing', 'Описать состояния формы');
          await wait(() => document.querySelector('[role=status]')?.innerText.includes('Лимит превышен'), 'мягкий лимит задач');
          await click('Отчёты', nav);
          await wait(() => document.querySelector('iframe')?.getAttribute('srcdoc')?.includes('нет работы'), 'отчёт без работы');
          await click('Время', nav);
          await click('Внести время вручную');
          const target = await wait(() => [...modal().querySelectorAll('option')].find(o => o.textContent === 'Подготовить макет главной'), 'задача в таймере');
          const fixedTarget = [...modal().querySelectorAll('option')].find(o => o.textContent === 'Проверить мобильную версию');
          enter(modal().querySelector('select'), fixedTarget.value);
          await wait(() => modal().innerText.includes('5 000,00 ₽ за задачу') && !modal().innerText.includes('Стоимость'), 'фиксированная цена при вводе времени');
          enter(modal().querySelector('select'), target.value);
          await wait(() => modal().innerText.includes('Стоимость'), 'возврат к почасовому вводу');
          // До 09:00 стандартное начало ещё в будущем и не попадает в сводку «всё время».
          enter(modal().querySelector('input[type=time]'), '00:00');
          await sleep();
          enter(modal().querySelector('[placeholder="1:30"]'), '1:30');
          const textFields = modal().querySelectorAll('input:not([type]):not([placeholder]):not([aria-label])');
          enter(textFields[0], 'Первый вариант макета');
          enter(textFields[1], '4500');
          await sleep();
          await save();
          await click('Отчёты', nav);
          await wait(() => document.querySelector('iframe')?.getAttribute('srcdoc')?.includes('Первый вариант макета'), 'отчёт с работой');
          const sessions = await window.solostudio.sessions.list(0, Date.now()+86400000);
          if (sessions.length !== 1 || sessions[0].minutes !== 90 || sessions[0].amountMinor !== 450000) throw new Error('Время или сумма не сохранились');
          return { manualTime:true, report:true, list:true, nestedCreation:true, tags:true, allColumns:true, projectScope:true, timeZone:true, wip:true };
        })()`
      );
      report.fixedPrice = fixedPriceChecks();
      report.planning = await planningChecks(window);
      report.clients = await clientChecks(window);
      report.navigation = await navigationChecks(window);
      report.timerSetup = await timerPlanChecks(window);
      report.demo = await checkDemoLaunch(window);
      report.projectBilling = projectBillingChecks();
      report.archive = archiveChecks();
      report.boards = await boardChecks(window);
      report.clientCash = await clientCashChecks(window);
      report.projectDirectory = projectDirectoryChecks();
    }

    // Снимок окна: текстовые проверки не покажут, что сетка разъехалась
    // или что блоки легли мимо делений. Делается по требованию, ключом
    // --smoke-shot, и в обычном прогоне самопроверки не участвует.
    if (shotPath !== undefined && shotTab !== undefined) {
      // Снимок нужной вкладки: проба перед этим обошла все, и без явного
      // выбора картинка досталась бы последней из них.
      //
      // Вкладка задаётся номером, а не названием: кириллица в аргументах
      // командной строки Windows доезжает искажённой, и сравнение с текстом
      // кнопки не срабатывает.
      const index = Number(shotTab);
      report.shotTab = await window.webContents.executeJavaScript(
        `(async () => {
          const tabs = Array.from(document.querySelectorAll('nav button'));
          const tab = tabs[${Number.isFinite(index) ? index : 0}];
          if (tab) tab.click();
          await new Promise((r) => setTimeout(r, 700));
          return tab ? tab.textContent.trim() : 'вкладка не найдена';
        })()`
      );
    }

    if (shotPath !== undefined) {
      // Скрытое окно не рисует новых кадров: Chromium не композитит то, чего
      // не видно, и снимок отдаёт кадр полуторасекундной давности. Поэтому
      // на время съёмки окно показывается — без захвата фокуса, чтобы не
      // отбирать клавиатуру у того, кто в это время работает.
      window.showInactive();
      await new Promise((resolve) => setTimeout(resolve, 800));
      const image = await window.webContents.capturePage();
      writeFileSync(shotPath, image.toPNG());
      report.shot = shotPath;
    }

    report.ok =
      probe.bridge &&
      probe.mounted &&
      probe.heading &&
      probe.tabs.length === 6 &&
      probe.counter &&
      probe.misplacedBlocks === 0 &&
      boardProbe.opened &&
      boardProbe.columns.length === 4 &&
      boardProbe.filters.length === 3 &&
      boardProbe.plan.length === 5 &&
      boardProbe.pages.length === 6 &&
      // На пустой базе вместо документа — объяснение, с чего начать.
      (boardProbe.preview?.found === true
        ? boardProbe.preview.html > 0 && boardProbe.preview.height > 200
        : boardProbe.preview?.emptyHint === true) &&
      probe.weekColumns.length === 7 &&
      probe.stepButtons.length === 4 &&
      probe.hourRuler &&
      !probe.bridgeMissingScreen &&
      consoleErrors.length === 0;
  } catch (error) {
    report.ok = false;
    report.consoleErrors = consoleErrors;
    report.error = error instanceof Error ? error.name + ': ' + error.message : String(error);
  } finally {
    window?.destroy();
  }

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  return report.ok === true;
}

function getSessionById(id: string) {
  return openDatabase().select().from(workSessions).where(eq(workSessions.id, id)).get();
}

function listSessionTags(id: string): unknown[] {
  return tagsBySession([id]).get(id) ?? [];
}

export function runDbSmokeTest(reportPath: string): boolean {
  const dbPath = join(app.getPath('userData'), 'smoke-test.db');

  const report: SmokeReport = {
    ok: false,
    startedAt: new Date().toISOString(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? 'неизвестно',
    node: process.versions.node,
    dbPath
  };

  try {
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix, { force: true });
    }

    const sqlite = new Database(dbPath);
    sqlite.pragma('journal_mode = WAL');

    const version = sqlite.prepare('select sqlite_version() as v').get() as { v: string };
    report.sqliteVersion = version.v;

    sqlite.exec('create table probe (id integer primary key autoincrement, note text not null)');
    sqlite
      .prepare('insert into probe (note) values (?)')
      .run('better-sqlite3 работает в собранном приложении');

    const row = sqlite.prepare('select id, note from probe').get() as
      { id: number; note: string } | undefined;

    // Проверяем и Drizzle: важно, что ORM грузится и выполняет запрос через
    // тот же дескриптор соединения, а не только что модуль импортировался.
    const db = drizzle(sqlite);
    const counted = db.all<{ n: number }>(sql`select count(*) as n from probe`);

    sqlite.close();
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(dbPath + suffix, { force: true });
    }

    report.rowId = row?.id ?? null;
    report.note = row?.note ?? null;
    report.countViaDrizzle = counted[0]?.n ?? null;
    report.ok = row?.note !== undefined && counted[0]?.n === 1;
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  return report.ok;
}
