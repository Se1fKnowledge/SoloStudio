import { saveBoard } from './services/workflow';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { IPC, type AppInfo } from '../src/shared/ipc-api';
import { externalUrl } from '../src/shared/client-profile';
import type {
  AppSettings,
  TagScope,
  TagInput,
  ClientInput,
  ProjectInput,
  RecoveryAction,
  SessionInput,
  StartTimerInput,
  TaskInput,
  TimerState,
  BoardFilter,
  PlanFilter,
  PlanMove,
  Period,
  RateChangeInput,
  FinanceRange,
  FinanceScope,
  IncomeStep,
  ExpenseInput,
  MoneyInput,
  ReportFormat,
  ReportRequest,
  ReportSource,
  TaskStatus
} from '../src/shared/ipc-api';
import { closeDatabase, databaseFile, openDatabase, replaceDemoDatabase } from './db';
import { demoMode, isolateDemoProfile, openDemo } from './demo/launch';
import { seedDemo } from './demo/seed';
import { demoCheckPath, runDemoChecks } from './demo/smoke';
import {
  runCatalogSmokeTest,
  runDbSmokeTest,
  runRendererSmokeTest,
  runTimerSmokeTest
} from './db/smoke';
import { archivedItems, deleteItem, previewDelete } from './services/archive';
import * as catalog from './services/catalog';
import * as sessions from './services/sessions';
import * as timer from './services/timer';
import { startScheduler, stopScheduler, tick } from './services/scheduler';
import { setTimeZone } from '../src/shared/dates';
import { getSettings, saveSettings } from './services/settings';
import * as tags from './services/tags';
import * as board from './services/board';
import * as plan from './services/plan';
import * as overview from './services/overview';
import * as billing from './services/billing';
import * as finance from './services/finance';
import * as reports from './services/reports';
import { reportFileName, reportHtml, writeReportFile } from './services/report-export';
import * as themes from './services/themes';
import * as backup from './services/backup';

/**
 * Ключи запуска для самопроверок:
 *   --smoke-db=<файл>                   нативный модуль и доступ к SQLite
 *   --smoke-catalog=<файл> --smoke-phase=write|read
 *                                       сценарий DoD для M1 в два запуска
 *   --smoke-timer=<файл> --smoke-phase=start|recover
 *                                       сценарий DoD для M2 в два запуска
 *   --smoke-renderer=<файл>             окно отрисовывается без ошибок
 *   --smoke-shot=<файл.png>             вдобавок снять окно в картинку
 *   --smoke-tab=<название>              какую вкладку снимать
 *   --solostudio-demo --smoke-demo=<файл>   примеры и сброс в отдельном окне
 */
isolateDemoProfile();
const SMOKE_DB_PREFIX = '--smoke-db=';
const SMOKE_CATALOG_PREFIX = '--smoke-catalog=';
const SMOKE_TIMER_PREFIX = '--smoke-timer=';
const SMOKE_RENDERER_PREFIX = '--smoke-renderer=';
const SMOKE_SHOT_PREFIX = '--smoke-shot=';
const SMOKE_TAB_PREFIX = '--smoke-tab=';
const SMOKE_PHASE_PREFIX = '--smoke-phase=';

function argValue(prefix: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

const smokeReportPath = argValue(SMOKE_DB_PREFIX);
const catalogReportPath = argValue(SMOKE_CATALOG_PREFIX);
const timerReportPath = argValue(SMOKE_TIMER_PREFIX);
const rendererReportPath = argValue(SMOKE_RENDERER_PREFIX);
const rendererShotPath = argValue(SMOKE_SHOT_PREFIX);
const rendererShotTab = argValue(SMOKE_TAB_PREFIX);
const smokePhase = argValue(SMOKE_PHASE_PREFIX);
const catalogPhase = smokePhase === 'read' ? 'read' : 'write';
const timerPhase = smokePhase === 'recover' ? 'recover' : 'start';

function collectAppInfo(): AppInfo {
  return {
    appVersion: app.getVersion(),
    demo: demoMode,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    userDataPath: app.getPath('userData'),
    databaseFile: databaseFile()
  };
}

/**
 * Состояние таймера для интерфейса.
 *
 * Собирается в одном месте и возвращается из каждой операции: интерфейс
 * никогда не досчитывает состояние сам, иначе он мог бы разойтись с базой.
 */
function timerState(): TimerState {
  const active = timer.getActiveSession();
  return {
    active: active === null ? null : (sessions.listOpenSessions()[0] ?? null),
    recoveryPending: timer.isRecoveryPending(),
    run: active ? timer.getTimerRun(active) : null
  };
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // Раздел 2 промпта: от этих двух настроек не отступаем.
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Окно показываем готовым, чтобы не мелькал белый фон.
  window.on('ready-to-show', () => window.show());

  // Внешние ссылки уходят в системный браузер, а не открываются внутри
  // приложения: окно Electron с чужим сайтом — это лишняя поверхность атаки.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (demoMode) return { action: 'deny' };
    const target = externalUrl(url);
    if (target)
      void shell.openExternal(target).catch(() => console.warn('Не удалось открыть ссылку'));
    return { action: 'deny' };
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl !== undefined) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return window;
}

/**
 * Обработчики IPC.
 *
 * Каждый вызов синхронный внутри: better-sqlite3 работает без промисов, а
 * ipcMain.handle всё равно оборачивает результат в промис для интерфейса.
 * Исключения превращаются в отказ промиса, и интерфейс показывает текст
 * ошибки — поэтому сообщения в сервисах написаны человеческим языком.
 */
const EXPORT_FILTERS: Record<ReportFormat, { name: string; extensions: string[] }> = {
  pdf: { name: 'PDF', extensions: ['pdf'] },
  csv: { name: 'CSV — таблица с разделителем «;»', extensions: ['csv'] },
  xlsx: { name: 'Книга Excel', extensions: ['xlsx'] }
};

/** Файлы отчётов, сохранённые за этот запуск. */
const exportedFiles = new Set<string>();

/** Проверенная копия, ждущая подтверждения импорта. */
let pendingImport: ReturnType<typeof backup.readBackup>['backup'] | null = null;

function reloadDemo(sender: Electron.WebContents): void {
  pendingImport = null;
  exportedFiles.clear();
  setTimeZone(getSettings().timeZone);
  timer.detectRecoveryOnStartup();
  setImmediate(() => {
    if (!sender.isDestroyed()) sender.reload();
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC.demoOpen, () =>
    openDemo(rendererReportPath && smokePhase === 'workflow' ? demoCheckPath() : undefined)
  );
  ipcMain.handle(IPC.demoReset, (event) => {
    try {
      replaceDemoDatabase(seedDemo);
    } catch (error) {
      if (demoMode) setTimeZone(getSettings().timeZone);
      throw error;
    }
    reloadDemo(event.sender);
  });
  ipcMain.handle(IPC.demoExit, (event) => {
    if (!demoMode) throw new Error('Это основное окно');
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  ipcMain.handle(IPC.appInfo, () => collectAppInfo());

  ipcMain.handle(IPC.archiveList, archivedItems);
  ipcMain.handle(IPC.archivePreview, (_event, kind, id) => previewDelete(kind, id));
  ipcMain.handle(IPC.archiveRemove, (_event, kind, id, name, revision) =>
    deleteItem(kind, id, name, revision)
  );
  ipcMain.handle(IPC.projectStatus, (_event, id, status) => overview.setProjectStatus(id, status));
  ipcMain.handle(IPC.clientsList, () => {
    const rows = catalog.listClients();
    // В разработке видно в терминале, что цепочка интерфейс → preload →
    // главный процесс → SQLite действительно замкнулась.
    if (!app.isPackaged) console.log(`[ipc] ${IPC.clientsList} → строк: ${rows.length}`);
    return rows;
  });
  ipcMain.handle(IPC.clientsCreate, (_event, input: ClientInput) => catalog.createClient(input));
  ipcMain.handle(IPC.clientsUpdate, (_event, id: string, input: ClientInput) =>
    catalog.updateClient(id, input)
  );
  ipcMain.handle(IPC.clientsUpdateNote, (_event, id: string, note: string) =>
    catalog.updateClientNote(id, note)
  );
  ipcMain.handle(IPC.clientsArchive, (_event, id: string, archived: boolean) =>
    catalog.setClientArchived(id, archived)
  );

  ipcMain.handle(IPC.projectsList, (_event, clientId: string | null) =>
    catalog.listProjects(clientId)
  );
  ipcMain.handle(IPC.projectsCreate, (_event, input: ProjectInput) => catalog.createProject(input));
  ipcMain.handle(IPC.projectsUpdate, (_event, id: string, input: ProjectInput) =>
    catalog.updateProject(id, input)
  );
  ipcMain.handle(IPC.projectsArchive, (_event, id: string, archived: boolean) =>
    catalog.setProjectArchived(id, archived)
  );

  ipcMain.handle(IPC.tasksList, (_event, projectId: string) => catalog.listTasks(projectId));
  ipcMain.handle(IPC.tasksCreate, (_event, input: TaskInput) => catalog.createTask(input));
  ipcMain.handle(IPC.tasksUpdate, (_event, id: string, input: TaskInput) =>
    catalog.updateTask(id, input)
  );
  ipcMain.handle(IPC.tasksArchive, (_event, id: string, archived: boolean) =>
    catalog.setTaskArchived(id, archived)
  );

  ipcMain.handle(IPC.tasksListAll, () => catalog.listAllTasks());
  ipcMain.handle(IPC.projectsListAll, () => catalog.listAllProjects());

  ipcMain.handle(IPC.financeSummary, (_event, range: FinanceRange, scope: FinanceScope) =>
    finance.financeSummary(range, scope)
  );
  ipcMain.handle(
    IPC.financeIncome,
    (_event, range: FinanceRange, scope: FinanceScope, step: IncomeStep) =>
      finance.incomeChart(range, scope, step)
  );
  ipcMain.handle(IPC.financeEfficiency, (_event, range: FinanceRange, scope: FinanceScope) =>
    finance.projectEfficiency(range, scope)
  );
  ipcMain.handle(IPC.financeMoney, (_event, range: FinanceRange, scope: FinanceScope) =>
    finance.moneyRows(range, scope)
  );
  ipcMain.handle(IPC.financeSaveExpense, (_event, id: string | null, input: ExpenseInput) =>
    finance.saveExpense(id, input)
  );
  ipcMain.handle(IPC.financeRemoveExpense, (_event, id: string) => finance.deleteExpense(id));
  ipcMain.handle(IPC.financeSavePayment, (_event, id: string | null, input: MoneyInput) =>
    finance.savePayment(id, input)
  );
  ipcMain.handle(IPC.financeRemovePayment, (_event, id: string) => finance.deletePayment(id));

  // ── отчёты клиенту (БТ4) ──
  ipcMain.handle(IPC.reportsBuild, (_event, request: ReportRequest) =>
    reports.buildReport(request)
  );
  ipcMain.handle(IPC.reportsHtml, (_event, source: ReportSource) =>
    reportHtml(reports.resolveSource(source))
  );
  ipcMain.handle(IPC.reportsIssue, (_event, request: ReportRequest) =>
    reports.issueReport(request)
  );
  ipcMain.handle(IPC.reportsList, (_event, projectId: string | null) =>
    reports.listReports(projectId)
  );
  ipcMain.handle(IPC.reportsGet, (_event, reportId: string) => reports.getReport(reportId));
  ipcMain.handle(IPC.reportsRevoke, (_event, reportId: string) => reports.revokeReport(reportId));
  ipcMain.handle(
    IPC.reportsExport,
    async (event, source: ReportSource, format: ReportFormat): Promise<string | null> => {
      // Документ собирается здесь, а не берётся из интерфейса: в файл
      // уходит ровно то, что лежит в базе.
      const document = reports.resolveSource(source);
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: 'Сохранить отчёт',
        defaultPath: join(
          app.getPath('documents'),
          (demoMode ? 'Демо — ' : '') + reportFileName(document, format)
        ),
        filters: [EXPORT_FILTERS[format]]
      };
      const choice =
        owner === null
          ? await dialog.showSaveDialog(options)
          : await dialog.showSaveDialog(owner, options);
      if (choice.canceled || choice.filePath === undefined) return null;
      await writeReportFile(document, format, choice.filePath);
      exportedFiles.add(choice.filePath);
      return choice.filePath;
    }
  );
  // Показать можно только файл, который приложение само только что сохранило:
  // произвольный путь из интерфейса сюда не пропускается.
  ipcMain.handle(IPC.reportsReveal, (_event, path: string) => {
    if (exportedFiles.has(path)) shell.showItemInFolder(path);
  });

  ipcMain.handle(IPC.billingPreviewRate, (_event, input: RateChangeInput) =>
    billing.previewRateChange(input)
  );
  ipcMain.handle(IPC.billingApplyRate, (_event, input: RateChangeInput) =>
    billing.applyRateChange(input)
  );
  ipcMain.handle(IPC.billingRateHistory, (_event, projectId: string) =>
    billing.listRateHistory(projectId)
  );

  ipcMain.handle(IPC.overviewClients, (_event, period: Period) => overview.listClientCards(period));
  ipcMain.handle(IPC.overviewClient, (_event, id: string, period: Period) =>
    overview.clientDetail(id, period)
  );
  ipcMain.handle(IPC.overviewEarningsByClient, (_event, period: Period) =>
    overview.earningsByClient(period)
  );
  ipcMain.handle(
    IPC.overviewActivity,
    (_event, period: Period, clientId: string | string[] | null) =>
      overview.activityByDay(period, clientId)
  );
  ipcMain.handle(IPC.overviewProjects, (_event, period: Period, clientId: string | null) =>
    overview.listProjectCards(period, clientId)
  );
  ipcMain.handle(IPC.overviewProject, (_event, id: string, period: Period) =>
    overview.projectDetail(id, period)
  );
  ipcMain.handle(IPC.overviewEarningsByTask, (_event, projectId: string, period: Period) =>
    overview.earningsByTask(projectId, period)
  );
  ipcMain.handle(IPC.overviewCompleteProject, (_event, id: string, completed: boolean) =>
    overview.setProjectCompleted(id, completed)
  );

  ipcMain.handle(IPC.planList, (_event, filter: PlanFilter) => plan.listPlan(filter));
  ipcMain.handle(IPC.planMove, (_event, input: PlanMove) => plan.movePlanRow(input));
  ipcMain.handle(IPC.planSet, (_event, id: string, from: string | null, to: string | null) =>
    plan.setTaskPlan(id, from, to)
  );

  ipcMain.handle(IPC.boardList, (_event, filter: BoardFilter) => board.listBoard(filter));
  ipcMain.handle(IPC.boardSave, (_event, projectId, input) => saveBoard(projectId, input));
  ipcMain.handle(
    IPC.boardMove,
    (_event, id: string, status: TaskStatus, index: number, laneId?: string) =>
      board.moveTask(id, status, index, laneId)
  );
  ipcMain.handle(IPC.boardBillable, (_event, id: string, isBillable: boolean) =>
    board.setTaskBillable(id, isBillable)
  );
  ipcMain.handle(IPC.boardTags, (_event, id: string, tagIds: string[]) =>
    board.setTaskTags(id, tagIds)
  );

  ipcMain.handle(IPC.tagsList, (_event, scope: TagScope) => tags.listTags(scope));
  ipcMain.handle(IPC.tagsSave, (_event, scope: TagScope, id: string | null, input: TagInput) =>
    tags.saveTag(scope, id, input)
  );
  ipcMain.handle(IPC.tagsRemove, (_event, scope: TagScope, id: string) =>
    tags.removeTag(scope, id)
  );

  // ── таймер. Каждая операция возвращает полное состояние ──
  ipcMain.handle(IPC.timerState, () => timerState());
  ipcMain.handle(IPC.timerStart, (_event, input: StartTimerInput) => {
    timer.startTimer(input);
    return timerState();
  });
  ipcMain.handle(IPC.timerPause, () => {
    tick();
    if (timer.getActiveSession()) timer.pauseTimer('manual');
    return timerState();
  });
  ipcMain.handle(IPC.timerResume, () => {
    timer.resumeTimer();
    return timerState();
  });
  ipcMain.handle(IPC.timerStop, () => {
    timer.stopTimer();
    return timerState();
  });
  ipcMain.handle(IPC.timerDiscard, () => {
    timer.discardTimer();
    return timerState();
  });
  ipcMain.handle(IPC.timerRecovery, (_event, action: RecoveryAction, endedAt: number | null) => {
    timer.resolveRecovery(action, endedAt ?? undefined);
    return timerState();
  });

  // ── учтённые отрезки ──
  ipcMain.handle(IPC.sessionsList, (_event, fromMs: number, toMs: number) =>
    sessions.listSessions(fromMs, toMs)
  );
  ipcMain.handle(IPC.sessionsCreate, (_event, input: SessionInput) =>
    sessions.createManualSession(input)
  );
  ipcMain.handle(IPC.sessionsUpdate, (_event, id: string, input: SessionInput) =>
    sessions.updateSession(id, input)
  );
  ipcMain.handle(IPC.sessionsRemove, (_event, id: string) => {
    sessions.deleteSession(id);
  });
  ipcMain.handle(IPC.sessionsConfirm, (_event, ids: string[], confirmed: boolean) =>
    sessions.confirmSessions(ids, confirmed)
  );

  // ── темы (БП7) ──
  ipcMain.handle(IPC.themesList, () => themes.listThemes());
  ipcMain.handle(IPC.themesCurrent, () => themes.currentTheme());
  ipcMain.handle(IPC.themesChoose, (_event, id: string) => {
    const resolved = themes.resolveTheme(id);
    saveSettings({ theme: resolved.id });
    return resolved;
  });
  ipcMain.handle(IPC.themesOpenFolder, async () => {
    await shell.openPath(themes.themesFolder());
  });
  ipcMain.handle(IPC.themesTemplate, (_event, base: 'light' | 'dark') =>
    themes.createThemeTemplate(base === 'dark' ? 'dark' : 'light')
  );

  // ── резервная копия (БТ5) ──
  ipcMain.handle(IPC.backupExport, async (event): Promise<string | null> => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const stamp = new Date().toISOString().slice(0, 10);
    const options = {
      title: 'Сохранить резервную копию',
      defaultPath: join(
        app.getPath('documents'),
        `${demoMode ? 'Демо — ' : ''}SoloStudio — копия ${stamp}.json`
      ),
      filters: [{ name: 'Резервная копия SoloStudio', extensions: ['json'] }]
    };
    const choice =
      owner === null
        ? await dialog.showSaveDialog(options)
        : await dialog.showSaveDialog(owner, options);
    if (choice.canceled || choice.filePath === undefined) return null;
    backup.writeBackup(choice.filePath);
    exportedFiles.add(choice.filePath);
    return choice.filePath;
  });
  ipcMain.handle(IPC.backupPick, async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: 'Загрузить резервную копию',
      properties: ['openFile' as const],
      filters: [{ name: 'Резервная копия SoloStudio', extensions: ['json'] }]
    };
    const choice =
      owner === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(owner, options);
    const path = choice.filePaths[0];
    pendingImport = null;
    if (choice.canceled || path === undefined) return null;
    // Файл выбирает главный процесс и держит у себя: интерфейс подтверждает
    // импорт, но не может подсунуть другой путь.
    const checked = backup.readBackup(path);
    pendingImport = checked.backup;
    return checked.summary;
  });
  ipcMain.handle(IPC.backupConfirm, (event) => {
    if (pendingImport === null) throw new Error('Сначала выберите файл копии');
    backup.importBackup(pendingImport);
    if (demoMode) return reloadDemo(event.sender);
    pendingImport = null;
    // Перезапуск сбрасывает всё, что жило в памяти поверх старых данных:
    // таймер, планировщик перерывов, открытые экраны. Незакрытый отрезок из
    // копии подхватит обычное восстановление при запуске (БП5).
    stopScheduler();
    closeDatabase();
    app.relaunch();
    app.exit(0);
  });

  // ── настройки ──
  ipcMain.handle(IPC.settingsGet, () => getSettings());
  ipcMain.handle(IPC.settingsSave, (_event, patch: Partial<AppSettings>) => saveSettings(patch));
}

function main(): void {
  function focusWindow(): void {
    const [existing] = BrowserWindow.getAllWindows();
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.focus();
    }
  }
  app.on('second-instance', focusWindow);
  if (demoMode) {
    process.on('message', (message) => {
      if (message === 'show-demo') focusWindow();
    });
  }

  app.on('window-all-closed', () => {
    // В самопроверке выходом управляет сам прогон: скрытое окно печати PDF,
    // закрывшись, иначе уронило бы приложение посреди проверки вместе с базой.
    if (isSmokeRun) return;
    if (demoMode || process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // База закрывается явно: WAL-файл должен корректно слиться при выходе.
  app.on('will-quit', () => {
    stopScheduler();
    closeDatabase();
  });

  registerIpcHandlers();

  void app.whenReady().then(async () => {
    if (demoMode) {
      try {
        replaceDemoDatabase(seedDemo);
        startScheduler();
        const window = createWindow();
        const checkPath = argValue('--smoke-demo=');
        window.webContents.once('did-finish-load', () => {
          if (process.connected) process.send?.('demo-ready');
          if (checkPath) void runDemoChecks(window, checkPath, rendererShotPath);
        });
      } catch (error) {
        console.error('Ошибка подготовки деморежима', error);
        app.exit(1);
      }
      return;
    }
    if (smokeReportPath !== undefined) {
      const ok = runDbSmokeTest(smokeReportPath);
      app.exit(ok ? 0 : 1);
      return;
    }

    if (catalogReportPath !== undefined) {
      const ok = await runCatalogSmokeTest(catalogReportPath, catalogPhase);
      app.exit(ok ? 0 : 1);
      return;
    }

    if (timerReportPath !== undefined) {
      const ok = runTimerSmokeTest(timerReportPath, timerPhase);
      app.exit(ok ? 0 : 1);
      return;
    }

    if (rendererReportPath !== undefined) {
      // Экран обращается к базе через IPC сразу после появления, поэтому
      // соединение открывается до окна — как и в рабочем режиме.
      const workflow = smokePhase === 'workflow';
      const profile = argValue('--user-data-dir=');
      if (
        workflow &&
        (!profile ||
          profile !== app.getPath('userData') ||
          !basename(profile).startsWith('solostudio-renderer-') ||
          existsSync(databaseFile()))
      ) {
        console.error('Для проверки создания задач нужен новый временный профиль.');
        app.exit(1);
        return;
      }
      openDatabase();
      setTimeZone(getSettings().timeZone);
      const ok = await runRendererSmokeTest(
        rendererReportPath,
        rendererShotPath,
        rendererShotTab,
        workflow
      );
      app.exit(ok ? 0 : 1);
      return;
    }

    // Базу открываем до окна: если миграции не применились, лучше узнать об
    // этом сразу и из главного процесса, а не из пустого списка в интерфейсе.
    openDatabase();
    setTimeZone(getSettings().timeZone);

    // БП5: незакрытая сессия после аварийного завершения не теряется.
    // Решение по ней принимает пользователь, поэтому фоновый планировщик
    // её пока не трогает — он проверяет этот признак на каждом шаге.
    const open = timer.detectRecoveryOnStartup();
    if (open !== null && !app.isPackaged) {
      console.log(`[timer] найдена незакрытая сессия ${open.id}, ждём решения пользователя`);
    }

    startScheduler();
    createWindow();
  });
}

// Два одновременно запущенных экземпляра писали бы в один файл SQLite —
// раздел 2 промпта прямо предупреждает, что так файл можно повредить.
// В режиме самопроверки блокировка не нужна: он не открывает окон и не
// трогает рабочую базу.
const isSmokeRun =
  !demoMode &&
  (smokeReportPath !== undefined ||
    catalogReportPath !== undefined ||
    timerReportPath !== undefined ||
    rendererReportPath !== undefined);
if (!isSmokeRun && !app.requestSingleInstanceLock()) {
  if (demoMode && process.connected) process.send?.('demo-ready');
  app.quit();
} else {
  main();
}
