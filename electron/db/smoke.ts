import { app } from 'electron';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { sql } from 'drizzle-orm';

/**
 * Самопроверка нативного модуля — часть Definition of Done для M0.
 *
 * Зачем она нужна именно на M0. better-sqlite3 — нативный модуль: его нужно
 * пересобирать под ABI Electron, и его нельзя упаковывать внутрь asar. Ошибка
 * в любой из этих двух настроек не видна в режиме разработки и проявляется
 * только в собранном установщике. Если поймать это на M1 вместе со схемой
 * данных, отладка становится вдвое дороже, поэтому проверяем здесь и сейчас.
 *
 * Приложение запускается с ключом --smoke-db=<путь>, пишет отчёт в этот файл
 * и выходит с кодом 0 или 1. Так проверка работает и на машине разработчика,
 * и в CI, где графической оболочки нет.
 */
interface SmokeReport {
  ok: boolean;
  startedAt: string;
  packaged: boolean;
  platform: string;
  arch: string;
  electron: string;
  node: string;
  dbPath: string;
  sqliteVersion?: string;
  betterSqlite3Path?: string;
  rowId?: number | null;
  note?: string | null;
  countViaDrizzle?: number | null;
  error?: string;
}

export function runDbSmokeTest(reportPath: string): boolean {
  const dbPath = join(app.getPath('userData'), 'smoke-test.db');

  const report: SmokeReport = {
    ok: false,
    startedAt: new Date().toISOString(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? 'неизвестно',
    node: process.versions.node,
    dbPath
  };

  try {
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix, { force: true });
    }

    const sqlite = new Database(dbPath);
    sqlite.pragma('journal_mode = WAL');

    const version = sqlite.prepare('select sqlite_version() as v').get() as { v: string };
    report.sqliteVersion = version.v;

    sqlite.exec('create table probe (id integer primary key autoincrement, note text not null)');
    sqlite
      .prepare('insert into probe (note) values (?)')
      .run('better-sqlite3 работает в собранном приложении');

    const row = sqlite.prepare('select id, note from probe').get() as
      | { id: number; note: string }
      | undefined;

    // Проверяем и Drizzle: важно, что ORM грузится и выполняет запрос через
    // тот же дескриптор соединения, а не только что модуль импортировался.
    const db = drizzle(sqlite);
    const counted = db.all<{ n: number }>(sql`select count(*) as n from probe`);

    sqlite.close();
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(dbPath + suffix, { force: true });
    }

    report.rowId = row?.id ?? null;
    report.note = row?.note ?? null;
    report.countViaDrizzle = counted[0]?.n ?? null;
    report.ok = row?.note !== undefined && counted[0]?.n === 1;
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  return report.ok;
}
