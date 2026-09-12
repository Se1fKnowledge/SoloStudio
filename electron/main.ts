import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { IPC, type AppInfo } from '../src/shared/ipc-api';
import type { ClientInput, ProjectInput, TaskInput } from '../src/shared/ipc-api';
import { closeDatabase, databaseFile, openDatabase } from './db';
import { runCatalogSmokeTest, runDbSmokeTest } from './db/smoke';
import * as catalog from './services/catalog';

/**
 * Ключи запуска для самопроверок:
 *   --smoke-db=<файл>                   нативный модуль и доступ к SQLite
 *   --smoke-catalog=<файл> --smoke-phase=write|read
 *                                       сценарий DoD для M1 в два запуска
 */
const SMOKE_DB_PREFIX = '--smoke-db=';
const SMOKE_CATALOG_PREFIX = '--smoke-catalog=';
const SMOKE_PHASE_PREFIX = '--smoke-phase=';

function argValue(prefix: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

const smokeReportPath = argValue(SMOKE_DB_PREFIX);
const catalogReportPath = argValue(SMOKE_CATALOG_PREFIX);
const catalogPhase = argValue(SMOKE_PHASE_PREFIX) === 'read' ? 'read' : 'write';

function collectAppInfo(): AppInfo {
  return {
    appVersion: app.getVersion(),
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
    void shell.openExternal(url);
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
function registerIpcHandlers(): void {
  ipcMain.handle(IPC.appInfo, () => collectAppInfo());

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
}

function main(): void {
  app.on('second-instance', () => {
    const [existing] = BrowserWindow.getAllWindows();
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.focus();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // База закрывается явно: WAL-файл должен корректно слиться при выходе.
  app.on('will-quit', () => closeDatabase());

  registerIpcHandlers();

  void app.whenReady().then(() => {
    if (smokeReportPath !== undefined) {
      const ok = runDbSmokeTest(smokeReportPath);
      app.exit(ok ? 0 : 1);
      return;
    }

    if (catalogReportPath !== undefined) {
      const ok = runCatalogSmokeTest(catalogReportPath, catalogPhase);
      app.exit(ok ? 0 : 1);
      return;
    }

    // Базу открываем до окна: если миграции не применились, лучше узнать об
    // этом сразу и из главного процесса, а не из пустого списка в интерфейсе.
    openDatabase();
    createWindow();
  });
}

// Два одновременно запущенных экземпляра писали бы в один файл SQLite —
// раздел 2 промпта прямо предупреждает, что так файл можно повредить.
// В режиме самопроверки блокировка не нужна: он не открывает окон и не
// трогает рабочую базу.
const isSmokeRun = smokeReportPath !== undefined || catalogReportPath !== undefined;
if (!isSmokeRun && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  main();
}
