import type { TimerPlan } from '../../src/shared/ipc-api';
import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  index,
  primaryKey,
  uniqueIndex
} from 'drizzle-orm/sqlite-core';
import type { ClientContact, ClientResource } from '../../src/shared/client-profile';

/**
 * Модель данных SoloStudio.
 *
 * Соглашения, одинаковые для всех таблиц:
 *
 * - **Идентификаторы — текстовые.** Не автоинкремент: БТ5 требует переносить
 *   данные между устройствами, а числовые счётчики при слиянии двух баз
 *   столкнулись бы. Текстовый случайный ключ уникален сам по себе.
 * - **Деньги — целые минимальные единицы валюты** (копейки, центы), поля с
 *   суффиксом `Minor`. Чисел с плавающей точкой в денежных расчётах нет:
 *   расхождение в копейку между дашбордом и счётом клиента разрушает доверие
 *   к инструменту.
 * - **Моменты времени — целое число миллисекунд** (поля `...At`). Даты без
 *   времени — строка `YYYY-MM-DD` (поля `...On`, `plannedFrom`, `plannedTo`):
 *   план на день не должен съезжать при смене часового пояса.
 * - **Удаление — мягкое**, через `archivedAt`. БП4 запрещает терять данные без
 *   явного согласия пользователя, а история интервалов вообще является
 *   доказательной базой по прошлым расчётам.
 */

/** Заказчик. */
export const clients = sqliteTable('clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  contact: text('contact').notNull().default(''),
  note: text('note').notNull().default(''),
  /**
   * Фото клиента как data-URL.
   *
   * Лежит прямо в базе, а не файлом рядом: так карточка клиента переезжает
   * на другое устройство одним файлом базы (БТ5), и не приходится городить
   * свой протокол для показа картинок из пользовательской папки.
   */
  avatar: text('avatar'),
  /** Ссылки на ресурсы клиента, по одной в строке. */
  links: text('links').notNull().default(''),
  // NULL оставляет старое текстовое поле источником данных до правки списка.
  contacts: text('contacts_json', { mode: 'json' }).$type<ClientContact[]>(),
  resources: text('resources_json', { mode: 'json' }).$type<ClientResource[]>(),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at')
});

/** Теги клиента (БТ1.9 распространяется и на клиентов в интерфейсе). */
export const clientTags = sqliteTable(
  'client_tags',
  {
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id)
  },
  (table) => [primaryKey({ columns: [table.clientId, table.tagId] })]
);

/**
 * Проект.
 *
 * Способ расчёта задаёт доступные способы оплаты задач. Только в смешанном
 * проекте базовая сумма может сочетаться с почасовыми и разовыми доплатами.
 */
export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    name: text('name').notNull(),
    /** Логотип проекта хранится в базе и входит в резервную копию. */
    logo: text('logo'),
    note: text('note').notNull().default(''),
    /** Код валюты по ISO 4217: RUB, USD, EUR. Конвертация не выполняется. */
    currency: text('currency').notNull().default('RUB'),
    /** hourly — по времени, fixed — фиксированная сумма, mixed — и то и другое. */
    billingMode: text('billing_mode', { enum: ['hourly', 'fixed', 'mixed'] })
      .notNull()
      .default('hourly'),
    /** Действующая ставка за час. История изменений — в projectRates. */
    rateMinorPerHour: integer('rate_minor_per_hour'),
    /** Фиксированная сумма за проект целиком, если она оговорена. */
    fixedFeeMinor: integer('fixed_fee_minor'),
    /** Согласованный бюджет — для полосы «Budget progress» на дашборде. */
    budgetMinor: integer('budget_minor'),
    boards: text('boards', { mode: 'json' })
      .$type<import('../../src/shared/ipc-api').ProjectBoard[]>()
      .notNull()
      .default([]),
    plannedMinutes: integer('planned_minutes'),
    pausedAt: integer('paused_at'),
    startsOn: text('starts_on'),
    endsOn: text('ends_on'),
    isFavourite: integer('is_favourite').notNull().default(0),
    /** Момент, когда проект объявлен завершённым. null — ещё в работе. */
    completedAt: integer('completed_at'),
    createdAt: integer('created_at').notNull(),
    archivedAt: integer('archived_at')
  },
  (table) => [index('projects_client_idx').on(table.clientId)]
);

/**
 * История ставок проекта.
 *
 * Нужна для БТ1.7: пользователь меняет тариф и выбирает, пересчитать весь
 * проект, произвольный период или только последующую работу. Сама операция
 * пересчёта — это M6, здесь только место для хранения.
 *
 * Важно: рабочая сессия всё равно хранит СНИМОК ставки (см. workSessions),
 * потому что БП1 требует, чтобы изменение тарифа не меняло стоимость уже
 * завершённых сессий само по себе.
 */
export const projectRates = sqliteTable(
  'project_rates',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    rateMinorPerHour: integer('rate_minor_per_hour').notNull(),
    /** С какой даты действует ставка. */
    effectiveFrom: text('effective_from').notNull(),
    note: text('note').notNull().default(''),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('project_rates_project_idx').on(table.projectId)]
);

/** Задача. Поля взяты из референсов: приоритет, оценка, статус, даты плана. */
export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    boardId: text('board_id').notNull().default('main'),
    laneId: text('lane_id'),
    /** Колонка на канбан-доске (БТ1.12). */
    status: text('status', { enum: ['todo', 'doing', 'review', 'done'] })
      .notNull()
      .default('todo'),
    priority: text('priority', { enum: ['low', 'normal', 'high'] })
      .notNull()
      .default('normal'),
    /** Оплачиваемая ли работа (БТ1.10). */
    isBillable: integer('is_billable').notNull().default(1),
    /** Оценка трудоёмкости в минутах — для сравнения с фактом. */
    estimateMinutes: integer('estimate_minutes'),
    /** Фиксированная цена за задачу: «правка стоит 5 000» независимо от времени. */
    fixedPriceMinor: integer('fixed_price_minor'),
    includedInFee: integer('included_in_fee').notNull().default(0),
    /** Последний переход в «Готово». У старых задач дата может быть неизвестна. */
    completedAt: integer('completed_at'),
    /**
     * Даты на диаграмме Ганта. БТ1.13 подчёркивает, что этот таймлайн
     * независим: он нужен для прикидки «что и в какой день делать» и не
     * связан с фактическими рабочими сессиями.
     */
    plannedFrom: text('planned_from'),
    plannedTo: text('planned_to'),
    /** Порядок карточки внутри колонки доски. */
    boardOrder: integer('board_order').notNull().default(0),
    /** Позиция строки Ганта внутри проекта, независимо от статуса и дат. */
    planOrder: integer('plan_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    archivedAt: integer('archived_at')
  },
  (table) => [
    index('tasks_project_idx').on(table.projectId),
    index('tasks_status_idx').on(table.status)
  ]
);

/** Старые теги без области распределяются при открытии и импорте. */
export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey(),
    scope: text('scope'),
    name: text('name').notNull(),
    outlined: integer('outlined').notNull().default(0),
    archivedAt: integer('archived_at'),
    colour: text('colour').notNull().default('#8b96ff'),
    createdAt: integer('created_at').notNull()
  },
  (table) => [
    uniqueIndex('tags_scope_name_unique')
      .on(table.scope, table.name)
      .where(sql`${table.archivedAt} is null`)
  ]
);

export const taskTags = sqliteTable(
  'task_tags',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id)
  },
  (table) => [primaryKey({ columns: [table.taskId, table.tagId] })]
);

export const projectTags = sqliteTable(
  'project_tags',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id)
  },
  (table) => [primaryKey({ columns: [table.projectId, table.tagId] })]
);

/**
 * Рабочая сессия — отрезок учтённого времени.
 *
 * `taskId` и `projectId` оба необязательные: БТ2.7 разрешает залогировать
 * время вообще без указания задачи и проекта, разобрав его потом.
 *
 * Ставка и стоимость хранятся снимком на момент завершения работы — это БП1.
 * Пересчёт возможен только как отдельная осознанная операция (M6).
 */
export const workSessions = sqliteTable(
  'work_sessions',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').references(() => tasks.id),
    projectId: text('project_id').references(() => projects.id),
    startedAt: integer('started_at').notNull(),
    /** null означает, что сессия ещё идёт. Активной может быть только одна (БП3). */
    endedAt: integer('ended_at'),
    /** Длительность в целых минутах, считается при завершении. */
    minutes: integer('minutes').notNull().default(0),
    /**
     * Момент постановки на паузу, null — сессия идёт или уже закрыта.
     * Пауза не рвёт сессию на части: один отрезок работы остаётся одной
     * записью, а накопленное время простоя лежит в pausedMs. Иначе история
     * рабочего дня превратилась бы в россыпь огрызков по несколько минут.
     */
    pausedAt: integer('paused_at'),
    /** Сколько миллисекунд суммарно простояло на паузе. */
    pausedMs: integer('paused_ms').notNull().default(0),
    /** Почему встали на паузу сами: бездействие или перерыв. */
    autoPauseReason: text('auto_pause_reason', { enum: ['idle', 'break'] }),
    /**
     * Когда приложение последний раз отметилось, что сессия жива.
     * Нужно для БП5: после аварийного завершения это единственная
     * достоверная оценка того, до какого момента человек работал.
     */
    lastHeartbeatAt: integer('last_heartbeat_at'),
    /** Стоимость задана руками, а не посчитана из времени и ставки. */
    isAmountOverridden: integer('is_amount_overridden').notNull().default(0),
    isBillable: integer('is_billable').notNull().default(1),
    note: text('note').notNull().default(''),
    /** Снимок ставки, действовавшей в момент работы. */
    rateMinorPerHour: integer('rate_minor_per_hour'),
    /** Откуда взялась ставка: задача, проект, клиент или настройки. */
    rateSource: text('rate_source'),
    /** Рассчитанная стоимость — тоже снимок. */
    amountMinor: integer('amount_minor').notNull().default(0),
    currency: text('currency').notNull().default('RUB'),
    /** timer — засечено таймером, manual — внесено руками (БП4 требует пометки). */
    source: text('source', { enum: ['timer', 'manual'] })
      .notNull()
      .default('timer'),
    /** Черновик → подтверждён → включён в отчёт клиенту. */
    state: text('state', { enum: ['draft', 'confirmed', 'invoiced'] })
      .notNull()
      .default('draft'),
    /** Правился ли отрезок задним числом. */
    isEdited: integer('is_edited').notNull().default(0),
    /**
     * Выданный отчёт, в который попал отрезок. Заполняется вместе с
     * состоянием `invoiced` и снимается вместе с ним при отзыве отчёта.
     */
    reportId: text('report_id').references(() => reports.id),
    createdAt: integer('created_at').notNull()
  },
  (table) => [
    index('work_sessions_task_idx').on(table.taskId),
    index('work_sessions_project_idx').on(table.projectId),
    index('work_sessions_started_idx').on(table.startedAt),
    index('work_sessions_report_idx').on(table.reportId)
  ]
);

/** Только открытые таймеры. Закрытые отрезки и отчёты остаются без изменений. */
export const timerRuns = sqliteTable('timer_runs', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => workSessions.id, { onDelete: 'cascade' }),
  plan: text('plan', { mode: 'json' }).$type<TimerPlan>().notNull(),
  completed: integer('completed').notNull().default(0),
  lastBreakMs: integer('last_break_ms').notNull().default(0),
  breakEndsAt: integer('break_ends_at'),
  resumedAt: integer('resumed_at')
});

/**
 * Выданный клиенту отчёт (БТ4).
 *
 * Черновик отчёта в базе не хранится: он каждый раз собирается из отрезков.
 * Запись появляется, только когда человек выдаёт отчёт клиенту, — и с этого
 * момента документ заморожен. Его содержимое лежит снимком в `snapshot`:
 * названия задач, их статусы и даже название проекта потом могут смениться,
 * а выданный документ обязан остаться тем, что видел клиент.
 *
 * Номер — свой у каждого клиента, а не сквозной: сквозной номер сообщал бы
 * заказчику, сколько отчётов выдано другим. Отозванный отчёт номер не
 * освобождает, чтобы два разных документа не носили один номер.
 */
export const reports = sqliteTable(
  'reports',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    number: integer('number').notNull(),
    periodFrom: text('period_from').notNull(),
    periodTo: text('period_to').notNull(),
    issuedAt: integer('issued_at').notNull(),
    /** Момент отзыва; отрезки отозванного отчёта возвращаются в работу. */
    revokedAt: integer('revoked_at'),
    /** Документ целиком, JSON. */
    snapshot: text('snapshot').notNull(),
    createdAt: integer('created_at').notNull()
  },
  (table) => [
    index('reports_project_idx').on(table.projectId),
    index('reports_client_idx').on(table.clientId)
  ]
);

/** Расход по проекту: подписка на инструмент, покупка шрифта и подобное (БТ3.5). */
/**
 * Теги отрезка времени (БТ2.8).
 *
 * Отдельно от `task_tags`: тег задачи описывает саму работу, а тег отрезка —
 * конкретный заход. Час по одной и той же задаче может быть и «созвоном», и
 * «правками», и в отчёте клиенту это разные строки.
 */
export const sessionTags = sqliteTable(
  'session_tags',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => workSessions.id),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id)
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.tagId] })]
);

export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull().default('RUB'),
    spentOn: text('spent_on').notNull(),
    note: text('note').notNull().default(''),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('expenses_project_idx').on(table.projectId)]
);

/**
 * Поступление денег от заказчика.
 *
 * Допущение (в спецификации сущности «платёж» нет): БТ3.2 требует показывать
 * оплаченные и ожидающие оплаты суммы, а оплата по описанию предметной области
 * приходит частями. Статусом на рабочих сессиях частичную оплату по сумме
 * выразить нельзя, поэтому поступления — отдельные записи, а «ожидает оплаты»
 * считается как заработанное минус полученное.
 */
export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull().default('RUB'),
    paidOn: text('paid_on').notNull(),
    note: text('note').notNull().default(''),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('payments_project_idx').on(table.projectId)]
);

export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;
export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type WorkSession = typeof workSessions.$inferSelect;
export type Expense = typeof expenses.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type Setting = typeof settings.$inferSelect;

/**
 * Настройки приложения — простое хранилище «ключ-значение».
 *
 * Таблица вместо файла: настройки переезжают вместе с базой при переносе
 * данных между устройствами (БТ5), и их не приходится синхронизировать
 * отдельно. Значения хранятся строками, типизированные обёртки живут в
 * electron/services/settings.ts.
 */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull()
});

/** Уникальный источник фиксированного начисления в действующем отчёте. */
export const reportCharges = sqliteTable('report_charges', {
  chargeKey: text('charge_key').primaryKey(),
  reportId: text('report_id')
    .notNull()
    .references(() => reports.id, { onDelete: 'cascade' })
});
