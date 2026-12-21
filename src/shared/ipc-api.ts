/**
 * Единственный контракт между главным процессом и интерфейсом.
 *
 * Файл лежит в src/shared и импортируется обеими сторонами, поэтому здесь
 * не должно быть ни импортов Electron, ни типов Node, ни типов Drizzle:
 * интерфейс собирается с другим набором типов и споткнётся на них. Строки
 * таблиц описаны простыми интерфейсами — по составу полей они совпадают со
 * схемой в electron/db/schema.ts, и компилятор проверяет это структурно.
 */

import type { ResolvedTheme, ThemeInfo } from './themes';
import type { ClientContact, ClientResource } from './client-profile';

export type { ResolvedTheme, ThemeInfo };

/** Сведения о запущенном приложении — для диагностики и раздела «О программе». */
export interface AppInfo {
  demo: boolean;
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  packaged: boolean;
  userDataPath: string;
  databaseFile: string;
}

export type ProjectStatus = 'active' | 'paused' | 'complete';
export interface DeletePreview {
  name: string;
  projects: number;
  tasks: number;
  sessions: number;
  blockers: string[];
  revision: string;
}
export type ArchiveKind = 'client' | 'project' | 'task';
export interface ArchiveItem {
  id: string;
  kind: ArchiveKind;
  name: string;
  parent: string;
  at: number | null;
  blockedBy: string;
}
export type BillingMode = 'hourly' | 'fixed' | 'mixed';
export type TaskStatus = 'todo' | 'doing' | 'review' | 'done';
export interface BoardLane {
  id: string;
  name: string;
  status: TaskStatus;
}
export interface ProjectBoard {
  id: string;
  name: string;
  lanes: BoardLane[];
}
export type TaskPriority = 'low' | 'normal' | 'high';

export const BILLING_MODES: readonly BillingMode[] = ['hourly', 'fixed', 'mixed'];
export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'doing', 'review', 'done'];
export const TASK_PRIORITIES: readonly TaskPriority[] = ['low', 'normal', 'high'];

export const BILLING_MODE_RU: Record<BillingMode, string> = {
  hourly: 'по времени',
  fixed: 'фиксированная сумма',
  mixed: 'смешанный'
};

export const TASK_STATUS_RU: Record<TaskStatus, string> = {
  todo: 'к работе',
  doing: 'в работе',
  review: 'на проверке',
  done: 'готово'
};

export const TASK_PRIORITY_RU: Record<TaskPriority, string> = {
  low: 'низкий',
  normal: 'обычный',
  high: 'высокий'
};

export interface ClientRow {
  id: string;
  name: string;
  contact: string;
  note: string;
  /** Фото как data-URL: картинка живёт в базе и переезжает вместе с ней. */
  avatar: string | null;
  /** Исходные текстовые поля сохраняются для клиентов из старых версий. */
  links: string;
  contacts: ClientContact[] | null;
  resources: ClientResource[] | null;
  createdAt: number;
  archivedAt: number | null;
}

export interface ProjectRow {
  logo: string | null;
  boards: ProjectBoard[];
  id: string;
  clientId: string;
  name: string;
  note: string;
  currency: string;
  billingMode: BillingMode;
  rateMinorPerHour: number | null;
  fixedFeeMinor: number | null;
  budgetMinor: number | null;
  plannedMinutes: number | null;
  pausedAt: number | null;
  startsOn: string | null;
  endsOn: string | null;
  isFavourite: number;
  /** Момент, когда проект объявлен завершённым. null — ещё в работе. */
  completedAt: number | null;
  createdAt: number;
  archivedAt: number | null;
}

export interface TaskRow {
  boardId: string;
  laneId: string | null;
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  isBillable: number;
  estimateMinutes: number | null;
  fixedPriceMinor: number | null;
  includedInFee: number;
  completedAt: number | null;
  plannedFrom: string | null;
  plannedTo: string | null;
  boardOrder: number;
  planOrder: number;
  createdAt: number;
  archivedAt: number | null;
}

/** Суммы приходят из формы строками и разбираются в главном процессе:
 *  разбор денег должен жить в одном месте, рядом с расчётами. */
export interface ClientInput {
  name: string;
  contact: string | ClientContact[];
  note?: string;
  avatar: string | null;
  links: string | ClientResource[];
  tagIds: string[];
}

export interface ProjectInput {
  /** undefined сохраняет прежний логотип; null включает инициалы. */
  logo?: string | null;
  tagIds?: string[];
  clientId: string;
  name: string;
  note: string;
  currency: string;
  billingMode: BillingMode;
  rate: string;
  fixedFee: string;
  budget: string;
  plannedMinutes?: number | null;
  startsOn: string | null;
  endsOn: string | null;
}

export interface TaskInput {
  boardId?: string;
  laneId?: string | null;
  tagIds?: string[];
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  isBillable: boolean;
  estimateMinutes: number | null;
  fixedPrice: string;
  includedInFee?: boolean;
  plannedFrom: string | null;
  plannedTo: string | null;
}

export const TAG_SCOPES = ['client', 'project', 'task', 'session'] as const;
export type TagScope = (typeof TAG_SCOPES)[number];
export interface TagInput {
  name: string;
  colour: string;
  outlined: boolean;
}
export interface TagRow extends TagInput {
  id: string;
}

/** Проект для выбора: время можно учитывать и на проект целиком, без задачи. */
export interface ProjectPickerRow {
  boards: ProjectBoard[];
  billingMode: BillingMode;
  currency: string;
  fixedFeeMinor: number | null;
  startsOn: string | null;
  endsOn: string | null;
  id: string;
  name: string;
  clientId: string;
  clientName: string;
}

export interface TaskPickerRow {
  payment: import('./project-billing').TaskPayment;
  id: string;
  rateMinorPerHour: number | null;
  title: string;
  fixedPriceMinor: number | null;
  currency: string;
  isBillable: number;
  projectId: string;
  projectName: string;
  clientName: string;
}

// ─────────────────────────────────────────────── финансы (БТ3)

/** Границы периода, обе включительно, «ГГГГ-ММ-ДД». */
export interface FinanceRange {
  from: string;
  to: string;
}

/**
 * Чьи деньги считать: все, одного клиента или одного проекта.
 *
 * Экран «Деньги» один и тот же и в приложении целиком, и в карточках клиента
 * и проекта — отличается только область. Копии экрана разошлись бы в
 * поведении на первой же правке.
 */
export interface FinanceScope {
  clientId: string | null;
  projectId: string | null;
}

export const WHOLE_SCOPE: FinanceScope = { clientId: null, projectId: null };

/**
 * Шаг шкалы дохода: час для дня, день для недели и месяца, месяц для года.
 * Неделя — для длинного своего периода, где дни сливаются в частокол.
 */
export type IncomeStep = 'hour' | 'day' | 'week' | 'month';

/**
 * Ряд на диаграмме дохода — проект, а внутри одного проекта задача.
 * Ряды идут по убыванию заработка: так цвета совпадают с кольцом долей.
 */
export interface IncomeSeries {
  /** Пустая строка — работа без проекта (или без задачи внутри проекта). */
  id: string;
  label: string;
  amountMinor: number;
  minutes: number;
}

/** Доля ряда в одном столбце. */
export interface IncomePart {
  seriesId: string;
  amountMinor: number;
  minutes: number;
}

/** Доход одной валюты: складывать рубли с долларами система не берётся. */
export interface IncomeByCurrency {
  currency: string;
  series: IncomeSeries[];
  /** Столбцы в порядке шкалы: `columns[i]` относится к `keys[i]`. */
  columns: IncomePart[][];
}

/** Доход за период по шкале. */
export interface IncomeChart {
  step: IncomeStep;
  /**
   * Начала столбцов по порядку, в том числе пустых — шкала сплошная:
   * «2026-09-28T14» для часа, «2026-09-28» для дня и недели (её
   * понедельник), «2026-09» для месяца.
   */
  keys: string[];
  currencies: IncomeByCurrency[];
}

/** Итоги по одной валюте: складывать разные валюты система не берётся. */
export interface FinanceBucket {
  currency: string;
  /** Стоимость учтённой работы. */
  earnedMinor: number;
  /** Деньги, которые действительно пришли. */
  paidMinor: number;
  /** Заработано, но ещё не оплачено. Считается по проектам. */
  awaitingMinor: number;
  /** Оплачено сверх заработанного — аванс или переплата. */
  overpaidMinor: number;
  expensesMinor: number;
  /** Прибыль по начислению: заработано минус расходы. */
  accrualProfitMinor: number;
  /** Прибыль по деньгам: получено минус расходы. */
  cashProfitMinor: number;
  minutes: number;
}

export interface FinanceSummary {
  from: string;
  to: string;
  buckets: FinanceBucket[];
}

/** Строка сравнения проектов (БТ3.7). */
export interface ProjectEfficiency {
  projectId: string;
  name: string;
  clientName: string;
  currency: string;
  completed: boolean;
  minutes: number;
  earnedMinor: number;
  expensesMinor: number;
  paidMinor: number;
  profitMinor: number;
  /** Сколько денег приносит час работы. */
  perHourMinor: number;
}

export interface ExpenseRow {
  id: string;
  projectId: string;
  title: string;
  amountMinor: number;
  currency: string;
  spentOn: string;
  note: string;
  createdAt: number;
}

export interface PaymentRow {
  id: string;
  projectId: string;
  amountMinor: number;
  currency: string;
  paidOn: string;
  note: string;
  createdAt: number;
}

export interface ExpenseInput {
  projectId: string;
  title: string;
  amount: string;
  spentOn: string;
  note: string;
}

export interface MoneyInput {
  projectId: string;
  amount: string;
  paidOn: string;
  note: string;
}

/** Расход и поступление в одном списке. */
export interface MoneyRow {
  id: string;
  kind: 'expense' | 'payment';
  projectId: string;
  title: string;
  amountMinor: number;
  currency: string;
  day: string;
  note: string;
}

// ─────────────────────────────────────────────── отчёты клиенту (БТ4)

/** Что попадает в отчёт: проект, период и нужно ли показывать неоплачиваемое. */
export interface ReportRequest {
  projectId: string;
  range: FinanceRange;
  /**
   * Показывать ли неоплачиваемую работу (по нулевой цене). По умолчанию
   * нет: «бесплатные» часы в документе клиенту — решение человека, а не
   * системы.
   */
  includeNonBillable: boolean;
}

/** Сумма в одной валюте. Разные валюты не складываются. */
export interface ReportTotal {
  currency: string;
  amountMinor: number;
}

/** Строка отчёта. У отдельного начисления нет привязки к отрезку. */
export interface ReportWork {
  charge?: 'task' | 'project';
  sessionId: string | null;
  /** День начала, «ГГГГ-ММ-ДД». */
  day: string;
  startedAt: number;
  endedAt: number;
  minutes: number;
  /** Описание работы — примечание к отрезку. */
  note: string;
  rateMinorPerHour: number | null;
  amountMinor: number;
  currency: string;
  isBillable: boolean;
  /** Внесено руками, а не засечено таймером: в документе это видно. */
  isManual: boolean;
  /** Правилось задним числом (в том числе пересчётом тарифа). */
  isEdited: boolean;
}

/** Задача отчёта со своими работами. */
export interface ReportTask {
  /** null — работа по проекту без задачи. */
  taskId: string | null;
  title: string;
  /** Статус на момент сборки; у выданного отчёта — на момент выдачи. */
  status: TaskStatus | null;
  minutes: number;
  totals: ReportTotal[];
  works: ReportWork[];
}

/** Документ отчёта: черновик или выданный. */
export interface ReportDocument {
  /** Пояс на момент формирования. Отсутствует в старых снимках. */
  timeZone?: string;
  /** null — черновик, ещё не выданный клиенту. */
  reportId: string | null;
  number: number | null;
  issuedAt: number | null;
  revokedAt: number | null;
  projectId: string;
  projectName: string;
  clientName: string;
  from: string;
  to: string;
  includeNonBillable: boolean;
  tasks: ReportTask[];
  minutes: number;
  totals: ReportTotal[];
  /**
   * Отрезки периода, уже выставленные другим отчётом. В этот документ они
   * не входят: дважды выставить одну и ту же работу нельзя.
   */
  excluded: { count: number; minutes: number; reportNumbers: number[] };
  /** Идёт ли сейчас таймер по этому проекту: незакрытый отрезок в отчёт не попадает. */
  hasActiveSession: boolean;
  /** Когда документ собран. */
  builtAt: number;
}

/** Строка списка выданных отчётов. */
export interface ReportListRow {
  id: string;
  projectId: string;
  projectName: string;
  clientName: string;
  number: number;
  from: string;
  to: string;
  issuedAt: number;
  revokedAt: number | null;
  minutes: number;
  totals: ReportTotal[];
}

export type ReportFormat = 'pdf' | 'csv' | 'xlsx';

export const REPORT_FORMATS: readonly ReportFormat[] = ['pdf', 'csv', 'xlsx'];

/** Откуда брать документ для показа и выгрузки. */
export type ReportSource =
  { kind: 'draft'; request: ReportRequest } | { kind: 'issued'; reportId: string };

// ─────────────────────────────────────────────── тарифы и пересчёт (БП1, БТ1.7)

/** Запись в истории ставок проекта. */
export interface ProjectRateRow {
  id: string;
  projectId: string;
  rateMinorPerHour: number;
  effectiveFrom: string;
  note: string;
  createdAt: number;
}

/**
 * Что пересчитывать при смене тарифа.
 *
 * `all` — весь проект, `period` — выбранный отрезок дат, `forward` — только
 * с даты изменения и дальше. Ровно эти три варианта названы в БП1.
 */
export type RateScope = 'all' | 'period' | 'forward';

export const RATE_SCOPE_RU: Record<RateScope, string> = {
  all: 'весь проект',
  period: 'выбранный период',
  forward: 'только с даты изменения'
};

export interface RateChangeInput {
  projectId: string;
  /** Новая ставка так, как её ввёл человек. */
  rate: string;
  /** С какой даты действует новый тариф, «ГГГГ-ММ-ДД». */
  effectiveFrom: string;
  scope: RateScope;
  from: string | null;
  to: string | null;
  note: string;
}

/** Что изменится при смене тарифа — показывается до применения. */
export interface RateChangePreview {
  rateMinorPerHour: number;
  currency: string;
  currentRateMinorPerHour: number | null;
  sessions: number;
  minutes: number;
  beforeMinor: number;
  afterMinor: number;
  /** Причины исключения из почасового пересчёта. */
  skippedInvoiced: number;
  skippedManual: number;
  skippedFixed: number;
}

// ─────────────────────────────────────────────── сводки по клиентам и проектам

/** За какой срок считать итоги. */
export type Period = 'month' | 'quarter' | 'year' | 'all' | FinanceRange;

/** Строка списка клиентов. */
export interface ClientCard extends ClientRow {
  projectsCount: number;
  activeProjectsCount: number;
  minutes: number;
  totals: ReportTotal[];
  lastActivityAt: number | null;
  lastTaskAt: number | null;
  hourly: ReportTotal[];
  received: ReportTotal[];
  awaiting: ReportTotal[];
  /** Календарная дата среза по текущим записям, не снимок выданных счетов. */
  awaitingAsOf: string;
  tags: TagRow[];
}

/** Карточка клиента вместе с его проектами. */
export interface ClientDetail extends ClientRow {
  tags: TagRow[];
  projects: {
    id: string;
    name: string;
    currency: string;
    completedAt: number | null;
    pausedAt: number | null;
    minutes: number;
    totals: ReportTotal[];
  }[];
}

/** Строка списка проектов. */
export interface ProjectCard extends ProjectRow {
  earnedMinor: number;
  tags: TagRow[];
  clientName: string;
  minutes: number;
  totals: ReportTotal[];
  isBillable: boolean;
  /** Первая и последняя учтённая работа по проекту. */
  firstAt: number | null;
  lastAt: number | null;
  tasksCount: number;
}

/** Карточка проекта вместе с задачами и итогами по каждой. */
export interface ProjectDetail extends ProjectRow {
  earnedMinor: number;
  paidMinor: number;
  totalMinutes: number;
  baseEarnedMinor: number;
  hourlyMinor: number | null;
  tags: TagRow[];
  clientName: string;
  minutes: number;
  totals: ReportTotal[];
  tasks: (TaskRow & {
    minutes: number;
    totals: ReportTotal[];
    tags: TagRow[];
    hasTimeCharges: boolean;
  })[];
}

/** Доля в заработке — для круговой диаграммы. */
export interface EarningSlice {
  id: string;
  label: string;
  amountMinor: number;
  currency: string;
  minutes: number;
}

/** Строка таблицы активности: один день. */
export interface ActivityRow {
  day: string;
  minutes: number;
  totals: ReportTotal[];
  sessions: number;
}

// ─────────────────────────────────────────────── канбан-доска

/** Карточка доски: задача с контекстом, тегами и фактом по времени. */
export interface BoardCard extends TaskRow {
  projectName: string;
  clientName: string;
  currency: string;
  tags: TagRow[];
  /** Сколько минут уже учтено по этой задаче. */
  loggedMinutes: number;
}

export interface BoardFilter {
  projectId: string | null;
  tagId: string | null;
  billableOnly: boolean;
}

// ─────────────────────────────────────────────── планирование (Гант)

/** Строка таймлайна: задача с контекстом и плановыми датами. */
export interface PlanRow extends TaskRow {
  projectName: string;
  clientName: string;
  tags: TagRow[];
}

export interface PlanFilter {
  projectId: string | null;
  /** Готовые задачи по умолчанию скрыты: план — про то, что впереди. */
  includeDone: boolean;
  undatedOnly?: boolean;
}

export interface PlanMove {
  id: string;
  targetId: string;
  placement: 'before' | 'after';
  filter: PlanFilter;
}

// ─────────────────────────────────────────────── таймер и учтённое время

export interface SessionRow {
  id: string;
  taskId: string | null;
  projectId: string | null;
  startedAt: number;
  /** null — сессия ещё идёт. Такая может быть только одна (БП3). */
  endedAt: number | null;
  minutes: number;
  pausedAt: number | null;
  pausedMs: number;
  autoPauseReason: 'idle' | 'break' | null;
  lastHeartbeatAt: number | null;
  isBillable: number;
  note: string;
  rateMinorPerHour: number | null;
  rateSource: string | null;
  amountMinor: number;
  isAmountOverridden: number;
  currency: string;
  source: 'timer' | 'manual';
  state: 'draft' | 'confirmed' | 'invoiced';
  isEdited: number;
  /** Выданный отчёт, в который попал отрезок. */
  reportId: string | null;
  createdAt: number;
}

/** Отрезок вместе с названиями задачи, проекта и клиента — для списков. */
export interface SessionView extends SessionRow {
  taskTitle: string | null;
  projectName: string | null;
  clientName: string | null;
  tags: TagRow[];
}

export interface PomodoroPlan {
  mode: 'pomodoro';
  focusMinutes: number;
  shortMinutes: number;
  longMinutes: number;
  longEvery: number;
  cycles: number;
  autoResume: boolean;
}

export type TimerPlan =
  { mode: 'unlimited' } | { mode: 'countdown'; minutes: number } | PomodoroPlan;

/** Состояние одного запуска. Время работы по-прежнему хранится в отрезке. */
export interface TimerRun {
  plan: TimerPlan;
  completed: number;
  lastBreakMs: number;
  breakEndsAt: number | null;
  resumedAt: number | null;
}

export interface StartTimerInput {
  taskId: string;
  confirmed: true;
  plan: TimerPlan;
  note: string;
  isBillable: boolean;
}

/** Ручной ввод и правка отрезка (БТ2.7, БТ2.8). */
export interface SessionInput {
  taskId: string | null;
  /**
   * Проект без задачи. Учитывается, только когда задача не выбрана: у задачи
   * свой проект, и два источника правды разошлись бы.
   */
  projectId: string | null;
  isBillable: boolean;
  note: string;
  /** Границы передаются миллисекундами: интерфейс знает часовой пояс. */
  startedAt: number;
  endedAt: number;
  /** Пусто — посчитать из времени и ставки; иначе задать стоимость руками. */
  amount: string;
  tagIds: string[];
}

export type ResolvedRate =
  | {
      source: 'fixed' | 'included' | 'free';
      rateMinorPerHour: null;
      currency: string;
      isBillable: number;
    }
  | { source: 'project' | 'default' | 'none'; rateMinorPerHour: number | null; currency: string };

export interface AppSettings {
  /** 'system' или идентификатор IANA. */
  timeZone: string;
  /** 0 отключает предупреждения о числе задач в работе. */
  wipLimit: number;
  idlePauseMinutes: number;
  breakEveryMinutes: number;
  breakDurationMinutes: number;
  breakSound: boolean;
  defaultRateMinorPerHour: number;
  defaultCurrency: string;
  /** Шаг разметки сетки недели в минутах: 60, 30, 15 или 5. */
  gridStepMinutes: number;
  /** Сколько недель показывать на таймлайне планирования. */
  planWeeks: number;
  /** Тема оформления: system, light, dark или file:<имя файла> (БП7). */
  theme: string;
}

// ─────────────────────────────────────────────── резервная копия (БТ5)

/** Что лежит в файле резервной копии — показывается до импорта. */
export interface BackupSummary {
  appVersion: string;
  exportedAt: string;
  schema: number;
  /** Число строк по таблицам. */
  counts: Record<string, number>;
}

export interface TimerState {
  active: SessionView | null;
  /** При запуске нашлась незакрытая сессия и ждёт решения пользователя (БП5). */
  recoveryPending: boolean;
  run: TimerRun | null;
}

/** События, которые главный процесс присылает интерфейсу сам. */
export type TimerEvent =
  | { type: 'break-start'; durationMinutes: number }
  | { type: 'break-end'; resumed: boolean }
  | { type: 'timer-finished'; minutes: number }
  | { type: 'idle-pause'; idleMinutes: number };

export type RecoveryAction = 'continue' | 'close' | 'discard';

/** То, что доступно в интерфейсе как window.solostudio. */
export interface SoloStudioApi {
  archive: {
    list(): Promise<ArchiveItem[]>;
    preview(kind: ArchiveKind, id: string): Promise<DeletePreview>;
    remove(kind: ArchiveKind, id: string, confirmation: string, revision: string): Promise<void>;
  };
  setProjectStatus(id: string, status: ProjectStatus): Promise<ProjectRow>;
  getAppInfo(): Promise<AppInfo>;
  demo: {
    open(): Promise<void>;
    reset(): Promise<void>;
    exit(): Promise<void>;
  };
  clients: {
    list(): Promise<ClientRow[]>;
    create(input: ClientInput): Promise<ClientRow>;
    update(id: string, input: ClientInput): Promise<ClientRow>;
    updateNote(id: string, note: string): Promise<string>;
    setArchived(id: string, archived: boolean): Promise<ClientRow>;
  };
  projects: {
    list(clientId: string | null): Promise<ProjectRow[]>;
    create(input: ProjectInput): Promise<ProjectRow>;
    update(id: string, input: ProjectInput): Promise<ProjectRow>;
    setArchived(id: string, archived: boolean): Promise<ProjectRow>;
    /** Все незаархивированные проекты — для выбора, когда задачи нет. */
    listAll(): Promise<ProjectPickerRow[]>;
  };
  tasks: {
    list(projectId: string): Promise<TaskRow[]>;
    create(input: TaskInput): Promise<TaskRow>;
    update(id: string, input: TaskInput): Promise<TaskRow>;
    setArchived(id: string, archived: boolean): Promise<TaskRow>;
    /** Все незаархивированные задачи с контекстом — для выбора в таймере. */
    listAll(): Promise<TaskPickerRow[]>;
  };
  finance: {
    summary(range: FinanceRange, scope: FinanceScope): Promise<FinanceSummary>;
    /** Доход по шкале: по столбцу на час, день, неделю или месяц. */
    income(range: FinanceRange, scope: FinanceScope, step: IncomeStep): Promise<IncomeChart>;
    efficiency(range: FinanceRange, scope: FinanceScope): Promise<ProjectEfficiency[]>;
    money(range: FinanceRange, scope: FinanceScope): Promise<MoneyRow[]>;
    saveExpense(id: string | null, input: ExpenseInput): Promise<ExpenseRow>;
    removeExpense(id: string): Promise<void>;
    savePayment(id: string | null, input: MoneyInput): Promise<PaymentRow>;
    removePayment(id: string): Promise<void>;
  };
  reports: {
    /** Собрать черновик отчёта. Ничего не пишет. */
    build(request: ReportRequest): Promise<ReportDocument>;
    /** Документ в виде HTML — тот же, что уходит в PDF. */
    html(source: ReportSource): Promise<string>;
    /** Выдать отчёт клиенту: отрезки замораживаются. */
    issue(request: ReportRequest): Promise<ReportDocument>;
    list(projectId: string | null): Promise<ReportListRow[]>;
    get(reportId: string): Promise<ReportDocument>;
    /** Отозвать отчёт: отрезки возвращаются в работу, номер не освобождается. */
    revoke(reportId: string): Promise<void>;
    /** Сохранить файл. Возвращает путь или null, если человек передумал. */
    export(source: ReportSource, format: ReportFormat): Promise<string | null>;
    /** Показать сохранённый файл в папке. */
    reveal(path: string): Promise<void>;
  };
  billing: {
    /** Что изменится, если сменить тариф. Ничего не пишет. */
    previewRateChange(input: RateChangeInput): Promise<RateChangePreview>;
    applyRateChange(input: RateChangeInput): Promise<RateChangePreview>;
    rateHistory(projectId: string): Promise<ProjectRateRow[]>;
  };
  overview: {
    clients(period: Period): Promise<ClientCard[]>;
    client(id: string, period: Period): Promise<ClientDetail>;
    earningsByClient(period: Period): Promise<EarningSlice[]>;
    activity(period: Period, clientId: string | string[] | null): Promise<ActivityRow[]>;
    projects(period: Period, clientId: string | null): Promise<ProjectCard[]>;
    project(id: string, period: Period): Promise<ProjectDetail>;
    earningsByTask(projectId: string, period: Period): Promise<EarningSlice[]>;
    setProjectCompleted(id: string, completed: boolean): Promise<ProjectRow>;
  };
  plan: {
    list(filter: PlanFilter): Promise<PlanRow[]>;
    move(input: PlanMove): Promise<void>;
    /** Обе границы включительные; null в обеих — снять с плана. */
    set(id: string, from: string | null, to: string | null): Promise<TaskRow>;
  };
  board: {
    list(filter: BoardFilter): Promise<BoardCard[]>;
    /** Перенести задачу в колонку `status` на место `index`. */
    save(projectId: string, board: ProjectBoard): Promise<ProjectBoard>;
    move(id: string, status: TaskStatus, index: number, laneId?: string): Promise<void>;
    setBillable(id: string, isBillable: boolean): Promise<TaskRow>;
    setTags(id: string, tagIds: string[]): Promise<void>;
  };
  tags: {
    list(scope: TagScope): Promise<TagRow[]>;
    save(scope: TagScope, id: string | null, input: TagInput): Promise<TagRow>;
    remove(scope: TagScope, id: string): Promise<void>;
  };
  timer: {
    state(): Promise<TimerState>;
    start(input: StartTimerInput): Promise<TimerState>;
    pause(): Promise<TimerState>;
    resume(): Promise<TimerState>;
    stop(): Promise<TimerState>;
    discard(): Promise<TimerState>;
    resolveRecovery(action: RecoveryAction, endedAt: number | null): Promise<TimerState>;
  };
  sessions: {
    list(fromMs: number, toMs: number): Promise<SessionView[]>;
    createManual(input: SessionInput): Promise<SessionRow>;
    update(id: string, input: SessionInput): Promise<SessionRow>;
    remove(id: string): Promise<void>;
    confirm(ids: string[], confirmed: boolean): Promise<number>;
  };
  settings: {
    get(): Promise<AppSettings>;
    save(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  themes: {
    list(): Promise<ThemeInfo[]>;
    /** Тема из настроек, готовая к применению. */
    current(): Promise<ResolvedTheme>;
    /** Выбрать тему: сохраняет выбор и возвращает её. */
    choose(id: string): Promise<ResolvedTheme>;
    /** Открыть папку тем в проводнике. */
    openFolder(): Promise<void>;
    /** Положить в папку тем заготовку на основе светлой или тёмной темы. */
    createTemplate(base: 'light' | 'dark'): Promise<ThemeInfo>;
  };
  backup: {
    /** Сохранить копию всех данных. Путь или null, если человек передумал. */
    export(): Promise<string | null>;
    /** Выбрать файл копии и проверить его. Ничего не меняет. */
    pickImport(): Promise<BackupSummary | null>;
    /** Заменить данные выбранной копией и перезапустить приложение. */
    confirmImport(): Promise<void>;
  };
  /** Подписка на события главного процесса. Возвращает функцию отписки. */
  onTimerEvent(listener: (event: TimerEvent) => void): () => void;
}

/** Имена каналов IPC. Задаются здесь один раз, чтобы не расходились. */
export const IPC = {
  appInfo: 'app:info',
  demoOpen: 'demo:open',
  demoReset: 'demo:reset',
  demoExit: 'demo:exit',

  archiveList: 'archive:list',
  archivePreview: 'archive:preview',
  archiveRemove: 'archive:remove',
  projectStatus: 'projects:status',
  clientsList: 'clients:list',
  clientsCreate: 'clients:create',
  clientsUpdate: 'clients:update',
  clientsUpdateNote: 'clients:update-note',
  clientsArchive: 'clients:archive',

  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsUpdate: 'projects:update',
  projectsArchive: 'projects:archive',

  tasksList: 'tasks:list',
  tasksCreate: 'tasks:create',
  tasksUpdate: 'tasks:update',
  tasksArchive: 'tasks:archive',
  tasksListAll: 'tasks:list-all',
  projectsListAll: 'projects:list-all',
  financeSummary: 'finance:summary',
  financeIncome: 'finance:income-chart',
  financeEfficiency: 'finance:efficiency',
  financeMoney: 'finance:money',
  financeSaveExpense: 'finance:save-expense',
  financeRemoveExpense: 'finance:remove-expense',
  financeSavePayment: 'finance:save-payment',
  financeRemovePayment: 'finance:remove-payment',
  reportsBuild: 'reports:build',
  reportsHtml: 'reports:html',
  reportsIssue: 'reports:issue',
  reportsList: 'reports:list',
  reportsGet: 'reports:get',
  reportsRevoke: 'reports:revoke',
  reportsExport: 'reports:export',
  reportsReveal: 'reports:reveal',
  billingPreviewRate: 'billing:preview-rate',
  billingApplyRate: 'billing:apply-rate',
  billingRateHistory: 'billing:rate-history',
  overviewClients: 'overview:clients',
  overviewClient: 'overview:client',
  overviewEarningsByClient: 'overview:earnings-by-client',
  overviewActivity: 'overview:activity',
  overviewProjects: 'overview:projects',
  overviewProject: 'overview:project',
  overviewEarningsByTask: 'overview:earnings-by-task',
  overviewCompleteProject: 'overview:complete-project',
  planList: 'plan:list',
  planMove: 'plan:move',
  planSet: 'plan:set',
  boardList: 'board:list',
  boardSave: 'board:save',
  boardMove: 'board:move',
  boardBillable: 'board:billable',
  boardTags: 'board:tags',
  tagsList: 'tags:list',
  tagsSave: 'tags:save',
  tagsRemove: 'tags:remove',

  timerState: 'timer:state',
  timerStart: 'timer:start',
  timerPause: 'timer:pause',
  timerResume: 'timer:resume',
  timerStop: 'timer:stop',
  timerDiscard: 'timer:discard',
  timerRecovery: 'timer:recovery',

  sessionsList: 'sessions:list',
  sessionsCreate: 'sessions:create',
  sessionsUpdate: 'sessions:update',
  sessionsRemove: 'sessions:remove',
  sessionsConfirm: 'sessions:confirm',

  themesList: 'themes:list',
  themesCurrent: 'themes:current',
  themesChoose: 'themes:choose',
  themesOpenFolder: 'themes:open-folder',
  themesTemplate: 'themes:template',
  backupExport: 'backup:export',
  backupPick: 'backup:pick',
  backupConfirm: 'backup:confirm',

  settingsGet: 'settings:get',
  settingsSave: 'settings:save',

  /** Канал событий из главного процесса в интерфейс. */
  timerEvent: 'timer:event'
} as const;
