import { app } from 'electron';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { sql } from 'drizzle-orm';
import * as catalog from '../services/catalog';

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

/**
 * Самопроверка каталога — автоматический прогон сценария из Definition of Done
 * для M1: создать клиента, проект и задачу и увидеть их после перезапуска.
 *
 * Выполняется в два запуска приложения: фаза write создаёт записи, фаза read
 * читает их в новом процессе. Так проверяется именно сохранность на диске, а
 * не содержимое памяти. Чтобы не касаться рабочих данных, скрипт запускает
 * приложение с ключом --user-data-dir, указывающим на временную папку.
 */
export function runCatalogSmokeTest(reportPath: string, phase: 'write' | 'read'): boolean {
  const report: Record<string, unknown> = {
    ok: false,
    phase,
    startedAt: new Date().toISOString(),
    packaged: app.isPackaged,
    userDataPath: app.getPath('userData')
  };

  try {
    if (phase === 'write') {
      const client = catalog.createClient({
        name: 'ООО «Ромашка»',
        contact: 'anna@romashka.ru',
        note: 'проверка сохранности данных'
      });
      const project = catalog.createProject({
        clientId: client.id,
        name: 'Корпоративный сайт',
        note: '',
        currency: 'RUB',
        billingMode: 'mixed',
        rate: '2500',
        fixedFee: '30000',
        budget: '',
        startsOn: null,
        endsOn: null
      });
      const task = catalog.createTask({
        projectId: project.id,
        title: 'Вёрстка главной страницы',
        description: '',
        status: 'todo',
        priority: 'high',
        isBillable: true,
        estimateMinutes: 480,
        fixedPrice: '5000',
        plannedFrom: null,
        plannedTo: null
      });

      report.clientId = client.id;
      report.projectId = project.id;
      report.taskId = task.id;
      // Проверяем, что суммы легли целыми копейками, а не как есть строкой.
      report.rateMinorPerHour = project.rateMinorPerHour;
      report.fixedFeeMinor = project.fixedFeeMinor;
      report.taskFixedPriceMinor = task.fixedPriceMinor;
      report.ok =
        project.rateMinorPerHour === 250000 &&
        project.fixedFeeMinor === 3000000 &&
        task.fixedPriceMinor === 500000;
    } else {
      const clients = catalog.listClients();
      const projects = clients[0] ? catalog.listProjects(clients[0].id) : [];
      const tasks = projects[0] ? catalog.listTasks(projects[0].id) : [];

      report.clients = clients.length;
      report.projects = projects.length;
      report.tasks = tasks.length;
      report.clientName = clients[0]?.name ?? null;
      report.projectName = projects[0]?.name ?? null;
      report.taskTitle = tasks[0]?.title ?? null;
      report.rateAfterRestart = projects[0]?.rateMinorPerHour ?? null;
      report.ok =
        clients.length === 1 &&
        projects.length === 1 &&
        tasks.length === 1 &&
        projects[0]?.rateMinorPerHour === 250000;
    }
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  return report.ok === true;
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
