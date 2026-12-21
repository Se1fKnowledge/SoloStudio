import { app } from 'electron';
import { demoMode } from '../demo/launch';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { splitLegacyTags } from './tag-scopes';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

let db: Db | null = null;
let connection: Database.Database | null = null;

/**
 * База лежит в системной папке пользовательских данных, а не рядом с
 * приложением: установка в Program Files или /opt не даёт прав на запись.
 */
export function databaseFile(): string {
  return demoMode ? ':memory:' : join(app.getPath('userData'), 'solostudio.db');
}

/**
 * Папка с миграциями.
 *
 * В собранном приложении она кладётся рядом с ресурсами через extraResources
 * в electron-builder.yml, а не внутрь asar-архива: так путь предсказуем и
 * не зависит от того, умеет ли конкретная библиотека читать из архива.
 * В разработке берём её прямо из исходников.
 */
function migrationsFolder(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'migrations')
    : join(__dirname, '../../electron/db/migrations');
}

/**
 * Открыть базу и привести её схему к актуальной.
 *
 * Миграции применяются при каждом запуске: drizzle ведёт свою таблицу
 * применённых миграций и повторно ничего не выполняет. Правила проекта
 * требуют миграцию на каждое изменение схемы, ручной ALTER запрещён.
 */
export function openDatabase(): Db {
  if (db) return db;

  const file = databaseFile();
  if (!demoMode) mkdirSync(dirname(file), { recursive: true });

  connection = new Database(file);
  // WAL ускоряет чтение во время записи и переживает аварийное завершение.
  connection.pragma('journal_mode = WAL');
  // Ссылочная целостность в SQLite по умолчанию выключена, включаем явно —
  // иначе задача могла бы остаться с несуществующим проектом.
  connection.pragma('foreign_keys = ON');

  db = drizzle(connection, { schema });

  const folder = migrationsFolder();
  if (!existsSync(folder)) {
    throw new Error(
      `Не найдена папка миграций: ${folder}. ` +
        'В собранном приложении она приходит через extraResources, в разработке — из electron/db/migrations.'
    );
  }
  migrate(db, { migrationsFolder: folder });
  splitLegacyTags(connection);

  return db;
}

/**
 * Соединение SQLite без ORM — для резервной копии, которая работает со
 * всеми таблицами разом и по их настоящим именам.
 */
export function rawConnection(): Database.Database {
  openDatabase();
  if (connection === null) throw new Error('База данных не открыта');
  return connection;
}

export function closeDatabase(): void {
  connection?.close();
  connection = null;
  db = null;
}

// Если при заполнении что-то пошло не так, прежнее демо остаётся доступно.
export function replaceDemoDatabase(fill: () => void): void {
  if (!demoMode) throw new Error('Сброс доступен только в деморежиме');
  const previous = { db, connection };
  db = null;
  connection = null;
  try {
    openDatabase();
    rawConnection().transaction(fill)();
  } catch (error) {
    closeDatabase();
    db = previous.db;
    connection = previous.connection;
    throw error;
  }
  previous.connection?.close();
}

export { schema };
