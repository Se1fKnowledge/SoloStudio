import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type AppInfo, type SoloStudioApi } from '../src/shared/ipc-api';

/**
 * Мост между интерфейсом и главным процессом.
 *
 * Раздел 2 промпта фиксирует contextIsolation: true и nodeIntegration: false,
 * поэтому renderer не получает ни Node, ни Electron напрямую — только этот
 * явно перечисленный набор функций.
 */
const api: SoloStudioApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo) as Promise<AppInfo>
};

contextBridge.exposeInMainWorld('solostudio', api);
