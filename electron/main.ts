import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { IPC, type AppInfo } from '../src/shared/ipc-api';
import { runDbSmokeTest } from './db/smoke';

/** Ключ запуска для самопроверки БД: --smoke-db=<путь к файлу отчёта>. */
const SMOKE_PREFIX = '--smoke-db=';

const smokeReportPath = process.argv
  .find((arg) => arg.startsWith(SMOKE_PREFIX))
  ?.slice(SMOKE_PREFIX.length);

function collectAppInfo(): AppInfo {
  return {
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    userDataPath: app.getPath('userData')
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

  ipcMain.handle(IPC.appInfo, () => {
    const info = collectAppInfo();
    // В разработке видно в терминале, что цепочка
    // интерфейс → preload → главный процесс действительно замкнулась.
    if (!app.isPackaged) {
      console.log(`[ipc] ${IPC.appInfo} → ${info.platform}/${info.arch}, Electron ${info.electron}`);
    }
    return info;
  });

  void app.whenReady().then(() => {
    if (smokeReportPath !== undefined) {
      const ok = runDbSmokeTest(smokeReportPath);
      app.exit(ok ? 0 : 1);
      return;
    }
    createWindow();
  });
}

// Два одновременно запущенных экземпляра писали бы в один файл SQLite —
// раздел 2 промпта прямо предупреждает, что так файл можно повредить.
// В режиме самопроверки блокировка не нужна: он не открывает окон и не
// трогает рабочую базу.
const isSmokeRun = smokeReportPath !== undefined;
if (!isSmokeRun && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  main();
}
