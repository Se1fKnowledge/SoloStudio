import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC,
  type AppInfo,
  type ClientInput,
  type ClientRow,
  type ProjectInput,
  type ProjectRow,
  type SoloStudioApi,
  type TaskInput,
  type TaskRow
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

  clients: {
    list: () => ipcRenderer.invoke(IPC.clientsList) as Promise<ClientRow[]>,
    create: (input: ClientInput) =>
      ipcRenderer.invoke(IPC.clientsCreate, input) as Promise<ClientRow>,
    update: (id: string, input: ClientInput) =>
      ipcRenderer.invoke(IPC.clientsUpdate, id, input) as Promise<ClientRow>,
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
      ipcRenderer.invoke(IPC.projectsArchive, id, archived) as Promise<ProjectRow>
  },

  tasks: {
    list: (projectId: string) =>
      ipcRenderer.invoke(IPC.tasksList, projectId) as Promise<TaskRow[]>,
    create: (input: TaskInput) => ipcRenderer.invoke(IPC.tasksCreate, input) as Promise<TaskRow>,
    update: (id: string, input: TaskInput) =>
      ipcRenderer.invoke(IPC.tasksUpdate, id, input) as Promise<TaskRow>,
    setArchived: (id: string, archived: boolean) =>
      ipcRenderer.invoke(IPC.tasksArchive, id, archived) as Promise<TaskRow>
  }
};

contextBridge.exposeInMainWorld('solostudio', api);
