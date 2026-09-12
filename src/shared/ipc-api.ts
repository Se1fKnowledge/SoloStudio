/**
 * Единственный контракт между главным процессом и интерфейсом.
 *
 * Файл лежит в src/shared и импортируется обеими сторонами, поэтому здесь
 * не должно быть ни импортов Electron, ни типов Node, ни типов Drizzle:
 * интерфейс собирается с другим набором типов и споткнётся на них. Строки
 * таблиц описаны простыми интерфейсами — по составу полей они совпадают со
 * схемой в electron/db/schema.ts, и компилятор проверяет это структурно.
 */

/** Сведения о запущенном приложении — для диагностики и раздела «О программе». */
export interface AppInfo {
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

export type BillingMode = 'hourly' | 'fixed' | 'mixed';
export type TaskStatus = 'todo' | 'doing' | 'review' | 'done';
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
  createdAt: number;
  archivedAt: number | null;
}

export interface ProjectRow {
  id: string;
  clientId: string;
  name: string;
  note: string;
  currency: string;
  billingMode: BillingMode;
  rateMinorPerHour: number | null;
  fixedFeeMinor: number | null;
  budgetMinor: number | null;
  startsOn: string | null;
  endsOn: string | null;
  isFavourite: number;
  createdAt: number;
  archivedAt: number | null;
}

export interface TaskRow {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  isBillable: number;
  estimateMinutes: number | null;
  fixedPriceMinor: number | null;
  plannedFrom: string | null;
  plannedTo: string | null;
  boardOrder: number;
  createdAt: number;
  archivedAt: number | null;
}

/** Суммы приходят из формы строками и разбираются в главном процессе:
 *  разбор денег должен жить в одном месте, рядом с расчётами. */
export interface ClientInput {
  name: string;
  contact: string;
  note: string;
}

export interface ProjectInput {
  clientId: string;
  name: string;
  note: string;
  currency: string;
  billingMode: BillingMode;
  rate: string;
  fixedFee: string;
  budget: string;
  startsOn: string | null;
  endsOn: string | null;
}

export interface TaskInput {
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  isBillable: boolean;
  estimateMinutes: number | null;
  fixedPrice: string;
  plannedFrom: string | null;
  plannedTo: string | null;
}

/** То, что доступно в интерфейсе как window.solostudio. */
export interface SoloStudioApi {
  getAppInfo(): Promise<AppInfo>;
  clients: {
    list(): Promise<ClientRow[]>;
    create(input: ClientInput): Promise<ClientRow>;
    update(id: string, input: ClientInput): Promise<ClientRow>;
    setArchived(id: string, archived: boolean): Promise<ClientRow>;
  };
  projects: {
    list(clientId: string | null): Promise<ProjectRow[]>;
    create(input: ProjectInput): Promise<ProjectRow>;
    update(id: string, input: ProjectInput): Promise<ProjectRow>;
    setArchived(id: string, archived: boolean): Promise<ProjectRow>;
  };
  tasks: {
    list(projectId: string): Promise<TaskRow[]>;
    create(input: TaskInput): Promise<TaskRow>;
    update(id: string, input: TaskInput): Promise<TaskRow>;
    setArchived(id: string, archived: boolean): Promise<TaskRow>;
  };
}

/** Имена каналов IPC. Задаются здесь один раз, чтобы не расходились. */
export const IPC = {
  appInfo: 'app:info',

  clientsList: 'clients:list',
  clientsCreate: 'clients:create',
  clientsUpdate: 'clients:update',
  clientsArchive: 'clients:archive',

  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsUpdate: 'projects:update',
  projectsArchive: 'projects:archive',

  tasksList: 'tasks:list',
  tasksCreate: 'tasks:create',
  tasksUpdate: 'tasks:update',
  tasksArchive: 'tasks:archive'
} as const;
