import { projectLogo } from './project-logo';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../db';
import { boardLane, laneKey } from '../../src/shared/boards';
import { checkArchive } from './archive';
import { taskPayment } from '../../src/shared/project-billing';
import {
  clients,
  projects,
  tasks,
  reportCharges,
  workSessions,
  payments,
  reports
} from '../db/schema';
import { newId } from './ids';
import { replaceTags } from './tags';
import { hourlyRate } from './rates';
import { getSettings } from './settings';
import { isCalendarDay } from '../../src/shared/dates';
import { parseMinor } from '../../src/shared/money';
import {
  AVATAR_LIMIT,
  LINK_CATEGORIES,
  contactError,
  linkRows,
  resourceErrors
} from '../../src/shared/client-profile';
import type {
  ClientInput,
  ClientRow,
  ProjectInput,
  ProjectRow,
  TaskInput,
  ProjectPickerRow,
  TaskPickerRow,
  TaskStatus,
  TaskRow
} from '../../src/shared/ipc-api';

/**
 * Работа с каталогом: клиенты, проекты, задачи.
 *
 * Весь разбор пользовательского ввода живёт здесь, а не в интерфейсе: суммы
 * приходят строками и превращаются в целые копейки одной функцией, а не
 * рассыпаются по формам. БП8 требует, чтобы итоговые значения считала система.
 *
 * Удаления нет намеренно — только архивирование. БП4 запрещает терять данные
 * без явного согласия пользователя; настоящее удаление с подтверждением и
 * корзиной появится вместе с экраном настроек.
 */

function requireText(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`Не заполнено обязательное поле: ${field}`);
  return trimmed;
}

/** Пустая строка даты означает «не указано», а не 1 января 1970 года. */
function normaliseDate(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isCalendarDay(trimmed)) throw new Error(`Неверная дата: ${trimmed}`);
  return trimmed;
}

// ─────────────────────────────────────────────────────────── клиенты

export function listClients(): ClientRow[] {
  const db = openDatabase();
  return db.select().from(clients).orderBy(asc(clients.name)).all();
}

function getClient(id: string): ClientRow {
  const db = openDatabase();
  const row = db.select().from(clients).where(eq(clients.id, id)).get();
  if (!row) throw new Error('Клиент не найден');
  return row;
}

function clientFields(input: ClientInput, current?: ClientRow) {
  const contacts =
    typeof input.contact === 'string'
      ? null
      : input.contact.map((row) => {
          const error = contactError(row);
          if (error) throw new Error(error);
          return { type: row.type, value: row.value.trim() };
        });
  const previous = linkRows(current?.resources ?? current?.links ?? '');
  const resources =
    typeof input.links === 'string'
      ? null
      : input.links.map((row) => {
          if (!Object.hasOwn(LINK_CATEGORIES, row.category))
            throw new Error('Неизвестная категория ссылки');
          const errors = resourceErrors(row, previous);
          if (errors.label || errors.url) throw new Error(errors.label || errors.url);
          return { category: row.category, label: row.label.trim(), url: row.url.trim() };
        });

  return {
    name: requireText(input.name, 'название клиента'),
    avatar: normaliseAvatar(input.avatar),
    contact: typeof input.contact === 'string' ? input.contact : '',
    links: typeof input.links === 'string' ? input.links : '',
    contacts,
    resources
  };
}

export function createClient(input: ClientInput): ClientRow {
  const db = openDatabase();
  const row = {
    id: newId('cli'),
    ...clientFields(input),
    note: input.note?.trim() ?? '',
    createdAt: Date.now(),
    archivedAt: null
  };
  db.transaction((tx) => {
    tx.insert(clients).values(row).run();
    replaceTags(tx, 'client', row.id, input.tagIds);
  });
  return row;
}

function normaliseAvatar(avatar: string | null): string | null {
  if (avatar === null || avatar === '') return null;
  if (!avatar.startsWith('data:image/')) {
    throw new Error('Фото должно быть картинкой');
  }
  if (avatar.length > AVATAR_LIMIT) {
    throw new Error('Фото больше 512 КБ — возьмите файл поменьше');
  }
  return avatar;
}

export function updateClient(id: string, input: ClientInput): ClientRow {
  const db = openDatabase();
  const values = { ...clientFields(input, getClient(id)), note: input.note?.trim() };
  db.transaction((tx) => {
    tx.update(clients).set(values).where(eq(clients.id, id)).run();
    replaceTags(tx, 'client', id, input.tagIds);
  });
  return getClient(id);
}

export function updateClientNote(id: string, note: string): string {
  const saved = openDatabase()
    .update(clients)
    .set({ note: note.trim() })
    .where(eq(clients.id, id))
    .returning({ note: clients.note })
    .get();
  if (!saved) throw new Error('Клиент не найден');
  return saved.note;
}

export function setClientArchived(id: string, archived: boolean): ClientRow {
  checkArchive('client', id, archived);
  const db = openDatabase();
  db.update(clients)
    .set({ archivedAt: archived ? Date.now() : null })
    .where(eq(clients.id, id))
    .run();
  return getClient(id);
}

// ─────────────────────────────────────────────────────────── проекты

export function listProjects(clientId: string | null): ProjectRow[] {
  const db = openDatabase();
  const query = db.select().from(projects);
  const rows =
    clientId === null
      ? query.orderBy(asc(projects.name)).all()
      : query.where(eq(projects.clientId, clientId)).orderBy(asc(projects.name)).all();
  return rows as ProjectRow[];
}

function getProject(id: string): ProjectRow {
  const db = openDatabase();
  const row = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!row) throw new Error('Проект не найден');
  return row as ProjectRow;
}

/** Общая часть создания и изменения: разбор сумм и дат. */
function positive(raw: string, currency: string) {
  const value = parseMinor(raw.trim(), currency);
  if (value !== null && value <= 0) throw new Error('Сумма должна быть больше нуля');
  return value;
}
function projectFields(input: ProjectInput, currentLogo: string | null = null) {
  if (input.startsOn && input.endsOn && input.startsOn > input.endsOn) {
    throw new Error('Срок проекта раньше даты начала');
  }
  const currencyCode = input.currency.trim() || 'RUB';
  const fixed = input.billingMode === 'fixed';
  const fixedFeeMinor =
    input.billingMode === 'hourly' ? null : positive(input.fixedFee, currencyCode);
  if (fixed && !fixedFeeMinor) throw new Error('Укажите стоимость проекта');
  const plannedMinutes = fixed ? (input.plannedMinutes ?? null) : null;
  if (plannedMinutes !== null && (!Number.isSafeInteger(plannedMinutes) || plannedMinutes <= 0))
    throw new Error('Укажите плановое время в часах');
  return {
    name: requireText(input.name, 'название проекта'),
    logo: input.logo === undefined ? currentLogo : projectLogo(input.logo),
    note: input.note.trim(),
    currency: currencyCode,
    billingMode: input.billingMode,
    rateMinorPerHour: fixed ? null : positive(input.rate, currencyCode),
    fixedFeeMinor,
    plannedMinutes,
    budgetMinor: fixed ? null : positive(input.budget, currencyCode),
    startsOn: normaliseDate(input.startsOn),
    endsOn: normaliseDate(input.endsOn)
  };
}

export function createProject(input: ProjectInput): ProjectRow {
  const db = openDatabase();
  // Проверяем клиента заранее, чтобы вместо нарушения внешнего ключа
  // пользователь получил понятное сообщение.
  if (getClient(input.clientId).archivedAt !== null) throw new Error('Клиент в архиве');

  const row = {
    id: newId('prj'),
    clientId: input.clientId,
    ...projectFields(input),
    boards: [],
    completedAt: null,
    pausedAt: null,
    isFavourite: 0,
    createdAt: Date.now(),
    archivedAt: null
  };
  db.transaction((tx) => {
    tx.insert(projects).values(row).run();
    replaceTags(tx, 'project', row.id, input.tagIds);
  });
  return row as ProjectRow;
}

export function updateProject(id: string, input: ProjectInput): ProjectRow {
  const db = openDatabase();
  db.transaction((tx) => {
    const previous = getProject(id);
    const next = projectFields(input, previous.logo);
    if (
      (next.billingMode !== previous.billingMode || next.currency !== previous.currency) &&
      (previous.completedAt !== null ||
        [tasks, workSessions, payments, reports].some((table) =>
          tx.select({ id: table.id }).from(table).where(eq(table.projectId, id)).limit(1).get()
        ))
    )
      throw new Error('Способ оплаты и валюту можно менять до добавления задач, работы и платежей');
    if (
      next.fixedFeeMinor !== previous.fixedFeeMinor &&
      tx
        .select()
        .from(reportCharges)
        .where(eq(reportCharges.chargeKey, 'project:' + id))
        .get()
    )
      throw new Error('Стоимость уже включена в отчёт. Сначала отзовите его.');
    tx.update(projects).set(next).where(eq(projects.id, id)).run();
    replaceTags(tx, 'project', id, input.tagIds);
  });
  return getProject(id);
}

export function setProjectArchived(id: string, archived: boolean): ProjectRow {
  checkArchive('project', id, archived);
  const db = openDatabase();
  db.update(projects)
    .set({ archivedAt: archived ? Date.now() : null })
    .where(eq(projects.id, id))
    .run();
  return getProject(id);
}

// ─────────────────────────────────────────────────────────── задачи

export function listTasks(projectId: string): TaskRow[] {
  const db = openDatabase();
  return db
    .select()
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.boardOrder), asc(tasks.createdAt))
    .all() as TaskRow[];
}

function getTask(id: string): TaskRow {
  const db = openDatabase();
  const row = db.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!row) throw new Error('Задача не найдена');
  return row as TaskRow;
}

/** Сортировка внутри «Готово» и правка текста не меняют период начисления. */
export function taskStatusFields(status: TaskStatus, previous?: TaskRow) {
  if (status !== 'done') return { status, completedAt: null };
  return { status, completedAt: previous?.status === 'done' ? previous.completedAt : Date.now() };
}

function taskFields(input: TaskInput, project: ProjectRow, previous?: TaskRow) {
  const includedInFee =
    project.billingMode === 'fixed' || (project.billingMode === 'mixed' && !!input.includedInFee);
  const fixedPriceMinor =
    input.isBillable && !includedInFee && project.billingMode === 'mixed'
      ? positive(input.fixedPrice, project.currency)
      : null;
  if (
    previous &&
    previous.fixedPriceMinor !== fixedPriceMinor &&
    openDatabase()
      .select()
      .from(reportCharges)
      .where(eq(reportCharges.chargeKey, 'task:' + previous.id))
      .get()
  )
    throw new Error('Стоимость задачи уже включена в отчёт. Сначала отзовите его.');
  if (Boolean(input.plannedFrom) !== Boolean(input.plannedTo))
    throw new Error('Укажите обе даты плана или оставьте обе пустыми');
  if (input.plannedFrom && input.plannedTo && input.plannedFrom > input.plannedTo) {
    throw new Error('Конец плана раньше начала');
  }
  const boardId = input.boardId ?? previous?.boardId ?? 'main';
  const key =
    input.laneId ??
    (previous &&
    previous.boardId === boardId &&
    previous.status === input.status &&
    input.laneId === undefined
      ? laneKey(previous)
      : input.status);
  const lane = boardLane(project.boards, boardId, key);
  if (lane.status !== input.status) throw new Error('Проверьте статус задачи и колонку.');
  return {
    boardId,
    laneId: lane.id === lane.status ? null : lane.id,
    title: requireText(input.title, 'название задачи'),
    description: input.description.trim(),
    ...taskStatusFields(input.status, previous),
    priority: input.priority,
    isBillable: input.isBillable ? 1 : 0,
    estimateMinutes:
      input.estimateMinutes === null || Number.isNaN(input.estimateMinutes)
        ? null
        : Math.max(0, Math.trunc(input.estimateMinutes)),
    includedInFee: includedInFee ? 1 : 0,
    fixedPriceMinor,
    plannedFrom: normaliseDate(input.plannedFrom),
    plannedTo: normaliseDate(input.plannedTo)
  };
}

export function createTask(input: TaskInput): TaskRow {
  const db = openDatabase();
  const project = getProject(input.projectId);

  if (project.archivedAt !== null || getClient(project.clientId).archivedAt !== null) {
    throw new Error('Выберите действующий проект и клиента');
  }
  // Новая задача становится последней в своей колонке доски.
  const projectTasks = listTasks(input.projectId);
  const fields = taskFields(input, project);
  const siblings = projectTasks.filter(
    (task) => task.boardId === fields.boardId && laneKey(task) === laneKey(fields)
  );
  const boardOrder = siblings.reduce((max, task) => Math.max(max, task.boardOrder), -1) + 1;
  const planOrder = projectTasks.reduce((max, task) => Math.max(max, task.planOrder), -1) + 1;

  const row = {
    id: newId('tsk'),
    projectId: input.projectId,
    ...fields,
    boardOrder,
    planOrder,
    createdAt: Date.now(),
    archivedAt: null
  };
  db.transaction((tx) => {
    tx.insert(tasks).values(row).run();
    replaceTags(tx, 'task', row.id, input.tagIds);
  });
  return row as TaskRow;
}

export function updateTask(id: string, input: TaskInput): TaskRow {
  const db = openDatabase();
  const project = getProject(input.projectId);
  const previous = getTask(id);
  if (previous.projectId !== project.id) throw new Error('У задачи другой проект');
  db.transaction((tx) => {
    const fields = taskFields(input, project, previous);
    const changed = fields.boardId !== previous.boardId || laneKey(fields) !== laneKey(previous);
    const boardOrder = changed
      ? listTasks(project.id)
          .filter((t) => t.boardId === fields.boardId && laneKey(t) === laneKey(fields))
          .reduce((max, row) => Math.max(max, row.boardOrder), -1) + 1
      : previous.boardOrder;
    tx.update(tasks)
      .set({ ...fields, boardOrder })
      .where(eq(tasks.id, id))
      .run();
    replaceTags(tx, 'task', id, input.tagIds);
  });
  return getTask(id);
}

export function setTaskArchived(id: string, archived: boolean): TaskRow {
  checkArchive('task', id, archived);
  const db = openDatabase();
  db.update(tasks)
    .set({ archivedAt: archived ? Date.now() : null })
    .where(eq(tasks.id, id))
    .run();
  return getTask(id);
}

/** Сколько задач у проекта — нужно списку проектов. */
export function countActiveTasks(projectId: string): number {
  const db = openDatabase();
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt)))
    .all().length;
}

/**
 * Плоский список всех задач с названиями проекта и клиента.
 *
 * Нужен таймеру: выбирать задачу через три последовательных списка
 * (клиент → проект → задача) при каждом запуске неудобно, а архивные
 * задачи в выборе не нужны вовсе.
 */
/** Плоский список проектов: время можно учитывать на проект целиком. */
export function listAllProjects(): ProjectPickerRow[] {
  const db = openDatabase();
  return db
    .select({
      id: projects.id,
      name: projects.name,
      clientId: projects.clientId,
      billingMode: projects.billingMode,
      boards: projects.boards,
      currency: projects.currency,
      fixedFeeMinor: projects.fixedFeeMinor,
      startsOn: projects.startsOn,
      endsOn: projects.endsOn,
      clientName: clients.name
    })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(isNull(projects.archivedAt), isNull(clients.archivedAt)))
    .orderBy(asc(clients.name), asc(projects.name))
    .all();
}

export function listAllTasks(): TaskPickerRow[] {
  const db = openDatabase();
  const { defaultRateMinorPerHour } = getSettings();
  return db
    .select({
      id: tasks.id,
      title: tasks.title,
      fixedPriceMinor: tasks.fixedPriceMinor,
      billingMode: projects.billingMode,
      includedInFee: tasks.includedInFee,
      rateMinorPerHour: projects.rateMinorPerHour,
      currency: projects.currency,
      isBillable: tasks.isBillable,
      projectId: tasks.projectId,
      projectName: projects.name,
      clientName: clients.name
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(isNull(tasks.archivedAt), isNull(projects.archivedAt), isNull(clients.archivedAt)))
    .orderBy(asc(clients.name), asc(projects.name), asc(tasks.title))
    .all()
    .map((row) => {
      const payment = taskPayment(row.billingMode, row);
      return {
        ...row,
        payment,
        rateMinorPerHour:
          payment === 'hourly' ? hourlyRate(row, defaultRateMinorPerHour).rateMinorPerHour : null
      };
    });
}
