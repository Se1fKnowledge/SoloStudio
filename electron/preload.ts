import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC,
  type AppInfo,
  type AppSettings,
  type ClientInput,
  type ClientRow,
  type ProjectInput,
  type ProjectRow,
  type RecoveryAction,
  type SessionInput,
  type SessionRow,
  type SessionView,
  type SoloStudioApi,
  type StartTimerInput,
  type TaskInput,
  BoardCard,
  ActivityRow,
  ClientCard,
  ClientDetail,
  EarningSlice,
  Period,
  ProjectRateRow,
  RateChangeInput,
  ExpenseInput,
  ExpenseRow,
  FinanceRange,
  FinanceScope,
  FinanceSummary,
  IncomeChart,
  IncomeStep,
  MoneyInput,
  MoneyRow,
  PaymentRow,
  BackupSummary,
  ResolvedTheme,
  ThemeInfo,
  ReportDocument,
  ReportFormat,
  ReportListRow,
  ReportRequest,
  ReportSource,
  ProjectEfficiency,
  RateChangePreview,
  PlanFilter,
  PlanMove,
  ProjectCard,
  ProjectDetail,
  PlanRow,
  BoardFilter,
  ProjectPickerRow,
  type TagRow,
  type TaskPickerRow,
  type TaskRow,
  type TimerEvent,
  type TimerState,
  type TaskStatus
} from '../src/shared/ipc-api';

/**
 * Мост между интерфейсом и главным процессом.
 *
 * Раздел 2 промпта фиксирует contextIsolation: true и nodeIntegration: false,
 * поэтому интерфейс не получает ни Node, ни Electron напрямую — только этот
 * явно перечисленный набор функций. Ничего, кроме проброса вызовов, здесь
 * быть не должно: вся логика живёт в сервисах главного процесса.
 */
const api: SoloStudioApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo) as Promise<AppInfo>,

  demo: {
    open: () => ipcRenderer.invoke(IPC.demoOpen) as Promise<void>,
    reset: () => ipcRenderer.invoke(IPC.demoReset) as Promise<void>,
    exit: () => ipcRenderer.invoke(IPC.demoExit) as Promise<void>
  },

  archive: {
    list: () => ipcRenderer.invoke(IPC.archiveList),
    preview: (kind, id) => ipcRenderer.invoke(IPC.archivePreview, kind, id),
    remove: (kind, id, name, revision) =>
      ipcRenderer.invoke(IPC.archiveRemove, kind, id, name, revision)
  },
  setProjectStatus: (id, status) => ipcRenderer.invoke(IPC.projectStatus, id, status),
  clients: {
    list: () => ipcRenderer.invoke(IPC.clientsList) as Promise<ClientRow[]>,
    create: (input: ClientInput) =>
      ipcRenderer.invoke(IPC.clientsCreate, input) as Promise<ClientRow>,
    update: (id: string, input: ClientInput) =>
      ipcRenderer.invoke(IPC.clientsUpdate, id, input) as Promise<ClientRow>,
    updateNote: (id, note) =>
      ipcRenderer.invoke(IPC.clientsUpdateNote, id, note) as Promise<string>,
    setArchived: (id: string, archived: boolean) =>
      ipcRenderer.invoke(IPC.clientsArchive, id, archived) as Promise<ClientRow>
  },

  projects: {
    list: (clientId: string | null) =>
      ipcRenderer.invoke(IPC.projectsList, clientId) as Promise<ProjectRow[]>,
    create: (input: ProjectInput) =>
      ipcRenderer.invoke(IPC.projectsCreate, input) as Promise<ProjectRow>,
    update: (id: string, input: ProjectInput) =>
      ipcRenderer.invoke(IPC.projectsUpdate, id, input) as Promise<ProjectRow>,
    setArchived: (id: string, archived: boolean) =>
      ipcRenderer.invoke(IPC.projectsArchive, id, archived) as Promise<ProjectRow>,
    listAll: () => ipcRenderer.invoke(IPC.projectsListAll) as Promise<ProjectPickerRow[]>
  },

  tasks: {
    list: (projectId: string) => ipcRenderer.invoke(IPC.tasksList, projectId) as Promise<TaskRow[]>,
    create: (input: TaskInput) => ipcRenderer.invoke(IPC.tasksCreate, input) as Promise<TaskRow>,
    update: (id: string, input: TaskInput) =>
      ipcRenderer.invoke(IPC.tasksUpdate, id, input) as Promise<TaskRow>,
    setArchived: (id: string, archived: boolean) =>
      ipcRenderer.invoke(IPC.tasksArchive, id, archived) as Promise<TaskRow>,
    listAll: () => ipcRenderer.invoke(IPC.tasksListAll) as Promise<TaskPickerRow[]>
  },

  finance: {
    summary: (range: FinanceRange, scope: FinanceScope) =>
      ipcRenderer.invoke(IPC.financeSummary, range, scope) as Promise<FinanceSummary>,
    income: (range: FinanceRange, scope: FinanceScope, step: IncomeStep) =>
      ipcRenderer.invoke(IPC.financeIncome, range, scope, step) as Promise<IncomeChart>,
    efficiency: (range: FinanceRange, scope: FinanceScope) =>
      ipcRenderer.invoke(IPC.financeEfficiency, range, scope) as Promise<ProjectEfficiency[]>,
    money: (range: FinanceRange, scope: FinanceScope) =>
      ipcRenderer.invoke(IPC.financeMoney, range, scope) as Promise<MoneyRow[]>,
    saveExpense: (id: string | null, input: ExpenseInput) =>
      ipcRenderer.invoke(IPC.financeSaveExpense, id, input) as Promise<ExpenseRow>,
    removeExpense: (id: string) =>
      ipcRenderer.invoke(IPC.financeRemoveExpense, id) as Promise<void>,
    savePayment: (id: string | null, input: MoneyInput) =>
      ipcRenderer.invoke(IPC.financeSavePayment, id, input) as Promise<PaymentRow>,
    removePayment: (id: string) => ipcRenderer.invoke(IPC.financeRemovePayment, id) as Promise<void>
  },

  reports: {
    build: (request: ReportRequest) =>
      ipcRenderer.invoke(IPC.reportsBuild, request) as Promise<ReportDocument>,
    html: (source: ReportSource) => ipcRenderer.invoke(IPC.reportsHtml, source) as Promise<string>,
    issue: (request: ReportRequest) =>
      ipcRenderer.invoke(IPC.reportsIssue, request) as Promise<ReportDocument>,
    list: (projectId: string | null) =>
      ipcRenderer.invoke(IPC.reportsList, projectId) as Promise<ReportListRow[]>,
    get: (reportId: string) =>
      ipcRenderer.invoke(IPC.reportsGet, reportId) as Promise<ReportDocument>,
    revoke: (reportId: string) => ipcRenderer.invoke(IPC.reportsRevoke, reportId) as Promise<void>,
    export: (source: ReportSource, format: ReportFormat) =>
      ipcRenderer.invoke(IPC.reportsExport, source, format) as Promise<string | null>,
    reveal: (path: string) => ipcRenderer.invoke(IPC.reportsReveal, path) as Promise<void>
  },

  billing: {
    previewRateChange: (input: RateChangeInput) =>
      ipcRenderer.invoke(IPC.billingPreviewRate, input) as Promise<RateChangePreview>,
    applyRateChange: (input: RateChangeInput) =>
      ipcRenderer.invoke(IPC.billingApplyRate, input) as Promise<RateChangePreview>,
    rateHistory: (projectId: string) =>
      ipcRenderer.invoke(IPC.billingRateHistory, projectId) as Promise<ProjectRateRow[]>
  },

  overview: {
    clients: (period: Period) =>
      ipcRenderer.invoke(IPC.overviewClients, period) as Promise<ClientCard[]>,
    client: (id: string, period: Period) =>
      ipcRenderer.invoke(IPC.overviewClient, id, period) as Promise<ClientDetail>,
    earningsByClient: (period: Period) =>
      ipcRenderer.invoke(IPC.overviewEarningsByClient, period) as Promise<EarningSlice[]>,
    activity: (period: Period, clientId: string | string[] | null) =>
      ipcRenderer.invoke(IPC.overviewActivity, period, clientId) as Promise<ActivityRow[]>,
    projects: (period: Period, clientId: string | null) =>
      ipcRenderer.invoke(IPC.overviewProjects, period, clientId) as Promise<ProjectCard[]>,
    project: (id: string, period: Period) =>
      ipcRenderer.invoke(IPC.overviewProject, id, period) as Promise<ProjectDetail>,
    earningsByTask: (projectId: string, period: Period) =>
      ipcRenderer.invoke(IPC.overviewEarningsByTask, projectId, period) as Promise<EarningSlice[]>,
    setProjectCompleted: (id: string, completed: boolean) =>
      ipcRenderer.invoke(IPC.overviewCompleteProject, id, completed) as Promise<ProjectRow>
  },

  plan: {
    list: (filter: PlanFilter) => ipcRenderer.invoke(IPC.planList, filter) as Promise<PlanRow[]>,
    move: (input: PlanMove) => ipcRenderer.invoke(IPC.planMove, input) as Promise<void>,
    set: (id: string, from: string | null, to: string | null) =>
      ipcRenderer.invoke(IPC.planSet, id, from, to) as Promise<TaskRow>
  },

  board: {
    list: (filter: BoardFilter) =>
      ipcRenderer.invoke(IPC.boardList, filter) as Promise<BoardCard[]>,
    save: (projectId, board) => ipcRenderer.invoke(IPC.boardSave, projectId, board),
    move: (id: string, status: TaskStatus, index: number, laneId?: string) =>
      ipcRenderer.invoke(IPC.boardMove, id, status, index, laneId) as Promise<void>,
    setBillable: (id: string, isBillable: boolean) =>
      ipcRenderer.invoke(IPC.boardBillable, id, isBillable) as Promise<TaskRow>,
    setTags: (id: string, tagIds: string[]) =>
      ipcRenderer.invoke(IPC.boardTags, id, tagIds) as Promise<void>
  },

  tags: {
    list: (scope) => ipcRenderer.invoke(IPC.tagsList, scope) as Promise<TagRow[]>,
    save: (scope, id, input) =>
      ipcRenderer.invoke(IPC.tagsSave, scope, id, input) as Promise<TagRow>,
    remove: (scope, id) => ipcRenderer.invoke(IPC.tagsRemove, scope, id) as Promise<void>
  },

  timer: {
    state: () => ipcRenderer.invoke(IPC.timerState) as Promise<TimerState>,
    start: (input: StartTimerInput) =>
      ipcRenderer.invoke(IPC.timerStart, input) as Promise<TimerState>,
    pause: () => ipcRenderer.invoke(IPC.timerPause) as Promise<TimerState>,
    resume: () => ipcRenderer.invoke(IPC.timerResume) as Promise<TimerState>,
    stop: () => ipcRenderer.invoke(IPC.timerStop) as Promise<TimerState>,
    discard: () => ipcRenderer.invoke(IPC.timerDiscard) as Promise<TimerState>,
    resolveRecovery: (action: RecoveryAction, endedAt: number | null) =>
      ipcRenderer.invoke(IPC.timerRecovery, action, endedAt) as Promise<TimerState>
  },

  sessions: {
    list: (fromMs: number, toMs: number) =>
      ipcRenderer.invoke(IPC.sessionsList, fromMs, toMs) as Promise<SessionView[]>,
    createManual: (input: SessionInput) =>
      ipcRenderer.invoke(IPC.sessionsCreate, input) as Promise<SessionRow>,
    update: (id: string, input: SessionInput) =>
      ipcRenderer.invoke(IPC.sessionsUpdate, id, input) as Promise<SessionRow>,
    remove: (id: string) => ipcRenderer.invoke(IPC.sessionsRemove, id) as Promise<void>,
    confirm: (ids: string[], confirmed: boolean) =>
      ipcRenderer.invoke(IPC.sessionsConfirm, ids, confirmed) as Promise<number>
  },

  themes: {
    list: () => ipcRenderer.invoke(IPC.themesList) as Promise<ThemeInfo[]>,
    current: () => ipcRenderer.invoke(IPC.themesCurrent) as Promise<ResolvedTheme>,
    choose: (id: string) => ipcRenderer.invoke(IPC.themesChoose, id) as Promise<ResolvedTheme>,
    openFolder: () => ipcRenderer.invoke(IPC.themesOpenFolder) as Promise<void>,
    createTemplate: (base: 'light' | 'dark') =>
      ipcRenderer.invoke(IPC.themesTemplate, base) as Promise<ThemeInfo>
  },

  backup: {
    export: () => ipcRenderer.invoke(IPC.backupExport) as Promise<string | null>,
    pickImport: () => ipcRenderer.invoke(IPC.backupPick) as Promise<BackupSummary | null>,
    confirmImport: () => ipcRenderer.invoke(IPC.backupConfirm) as Promise<void>
  },

  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet) as Promise<AppSettings>,
    save: (patch: Partial<AppSettings>) =>
      ipcRenderer.invoke(IPC.settingsSave, patch) as Promise<AppSettings>
  },

  /**
   * Подписка на события главного процесса: смена состояния таймера, начало и
   * конец перерыва, автопауза из-за простоя.
   *
   * Наружу отдаётся только функция отписки — сам объект слушателя ipcRenderer
   * в интерфейс не попадает, иначе через него можно было бы добраться до
   * произвольных каналов.
   */
  onTimerEvent: (listener: (event: TimerEvent) => void) => {
    const wrapped = (_event: unknown, payload: TimerEvent): void => listener(payload);
    ipcRenderer.on(IPC.timerEvent, wrapped);
    return () => ipcRenderer.removeListener(IPC.timerEvent, wrapped);
  }
};

contextBridge.exposeInMainWorld('solostudio', api);
