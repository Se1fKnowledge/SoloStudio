import { create } from 'zustand';
import { api } from '@/api';
import type {
  ClientInput,
  ClientRow,
  ProjectInput,
  ProjectRow,
  TaskInput,
  TaskRow
} from '@shared/ipc-api';

/**
 * Состояние каталога: клиенты → проекты → задачи.
 *
 * Данные не кешируются хитро: после любой записи соответствующий список
 * перезапрашивается у главного процесса. Источником истины остаётся база,
 * а не состояние в памяти интерфейса — так исключены расхождения, которые
 * потом пришлось бы отлаживать.
 */
interface CatalogState {
  clients: ClientRow[];
  projects: ProjectRow[];
  tasks: TaskRow[];
  clientId: string | null;
  projectId: string | null;
  busy: boolean;
  error: string | null;

  bootstrap: () => Promise<void>;
  selectClient: (id: string) => Promise<void>;
  selectProject: (id: string) => Promise<void>;

  saveClient: (id: string | null, input: ClientInput) => Promise<void>;
  saveProject: (id: string | null, input: ProjectInput) => Promise<void>;
  saveTask: (
    id: string | null,
    input: TaskInput,
    onCreated?: (task: TaskRow) => void
  ) => Promise<void>;

  archiveClient: (id: string, archived: boolean) => Promise<void>;
  archiveProject: (id: string, archived: boolean) => Promise<void>;
  archiveTask: (id: string, archived: boolean) => Promise<void>;

  dismissError: () => void;
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    // Electron добавляет к сообщению префикс вида
    // «Error invoking remote method 'clients:create': Error: …».
    // Пользователю нужна только последняя, человеческая часть.
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}

export const useCatalog = create<CatalogState>((set, get) => {
  /** Выполнить операцию, показав ошибку вместо падения интерфейса. */
  async function guard(action: () => Promise<void>): Promise<void> {
    set({ busy: true, error: null });
    try {
      await action();
    } catch (cause) {
      set({ error: message(cause) });
    } finally {
      set({ busy: false });
    }
  }

  async function loadTasks(projectId: string | null): Promise<void> {
    const tasks = projectId === null ? [] : await api().tasks.list(projectId);
    set({ tasks });
  }

  async function loadProjects(clientId: string | null): Promise<void> {
    const projects = clientId === null ? [] : await api().projects.list(clientId);
    // Если выбранный ранее проект исчез или не относится к этому клиенту,
    // выбираем первый доступный, чтобы правая колонка не осталась пустой.
    const current = get().projectId;
    const stillThere = projects.some((project) => project.id === current);
    const projectId = stillThere ? current : (projects[0]?.id ?? null);
    set({ projects, projectId });
    await loadTasks(projectId);
  }

  async function loadClients(): Promise<void> {
    const clients = await api().clients.list();
    const current = get().clientId;
    const stillThere = clients.some((client) => client.id === current);
    const clientId = stillThere ? current : (clients[0]?.id ?? null);
    set({ clients, clientId });
    await loadProjects(clientId);
  }

  return {
    clients: [],
    projects: [],
    tasks: [],
    clientId: null,
    projectId: null,
    busy: false,
    error: null,

    bootstrap: () => guard(loadClients),

    selectClient: (id) =>
      guard(async () => {
        set({ clientId: id, projectId: null });
        await loadProjects(id);
      }),

    selectProject: (id) =>
      guard(async () => {
        set({ projectId: id });
        await loadTasks(id);
      }),

    saveClient: (id, input) =>
      guard(async () => {
        const saved =
          id === null ? await api().clients.create(input) : await api().clients.update(id, input);
        set({ clientId: saved.id });
        await loadClients();
      }),

    saveProject: (id, input) =>
      guard(async () => {
        const saved =
          id === null ? await api().projects.create(input) : await api().projects.update(id, input);
        set({ projectId: saved.id });
        await loadProjects(input.clientId);
      }),

    saveTask: (id, input, onCreated) =>
      guard(async () => {
        const saved =
          id === null ? await api().tasks.create(input) : await api().tasks.update(id, input);
        await loadTasks(input.projectId);
        if (id === null) onCreated?.(saved);
      }),

    archiveClient: (id, archived) =>
      guard(async () => {
        await api().clients.setArchived(id, archived);
        await loadClients();
      }),

    archiveProject: (id, archived) =>
      guard(async () => {
        await api().projects.setArchived(id, archived);
        await loadProjects(get().clientId);
      }),

    archiveTask: (id, archived) =>
      guard(async () => {
        await api().tasks.setArchived(id, archived);
        await loadTasks(get().projectId);
      }),

    dismissError: () => set({ error: null })
  };
});
