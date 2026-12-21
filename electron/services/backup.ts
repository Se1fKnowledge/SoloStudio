import { projectLogo } from './project-logo';
import { app } from 'electron';
import { validateBoard } from './workflow';
import { boardLane } from '../../src/shared/boards';
import type { ProjectBoard } from '../../src/shared/ipc-api';
import { demoMode } from '../demo/launch';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitLegacyTags } from '../db/tag-scopes';
import { rawConnection } from '../db';
import { CONTACT_TYPES, LINK_CATEGORIES } from '../../src/shared/client-profile';
import { timerPlanError } from '../../src/shared/timer-plan';
import type { BackupSummary, TimerPlan } from '../../src/shared/ipc-api';

/**
 * Резервная копия и перенос данных (БТ5).
 *
 * Раздел 2 правил проекта требует ручной экспорт и импорт в JSON как
 * страховку: синхронизировать сам файл SQLite через облачные папки опасно, а
 * JSON можно положить куда угодно — на флешку, в своё облако, в репозиторий
 * на GitHub, как и предлагает спецификация.
 *
 * Копия — это все таблицы целиком, строка в строку. Никакой «умной»
 * переупаковки: чем ближе файл к базе, тем меньше мест, где при обратном
 * чтении что-то потеряется.
 *
 * Импорт **заменяет** все данные, а не сливает их: слияние двух баз с
 * разной историей отрезков, отчётов и ставок неизбежно что-то задвоило бы
 * или потеряло. Перед заменой текущая база целиком копируется в папку
 * `backups`, так что ошибочный импорт обратим.
 */

const FORMAT = 'solostudio-backup';
// Отдельный формат сохраняет защиту от импорта учебных данных и в прежних версиях.
const DEMO_FORMAT = 'solostudio-demo-backup';
const FORMAT_VERSION = 1;
/** Таблица учёта миграций принадлежит drizzle и в копию не входит. */
const SERVICE_TABLES = new Set(['__drizzle_migrations']);

interface BackupFile {
  format: typeof FORMAT | typeof DEMO_FORMAT;
  formatVersion: number;
  appVersion: string;
  /** Сколько миграций было применено к базе — версия схемы. */
  schema: number;
  exportedAt: string;
  tables: Record<string, Record<string, unknown>[]>;
}

function checkBackupMode(file: Partial<BackupFile>): void {
  if ((file.format === DEMO_FORMAT) !== demoMode)
    throw new Error(
      demoMode
        ? 'В деморежиме можно открыть только копию учебных данных.'
        : 'Это копия деморежима. Откройте её в окне деморежима.'
    );
}

function client() {
  return rawConnection();
}

function userTables(): string[] {
  return (
    client()
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all() as { name: string }[]
  )
    .map((row) => row.name)
    .filter((name) => !SERVICE_TABLES.has(name));
}

function columnsOf(table: string): string[] {
  return (client().prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(
    (row) => row.name
  );
}

function schemaVersion(): number {
  const row = client().prepare('SELECT count(*) AS n FROM __drizzle_migrations').get() as {
    n: number;
  };
  return row.n;
}

/** Собрать копию всех данных. */
export function buildBackup(): BackupFile {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const table of userTables()) {
    tables[table] = client().prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];
  }
  return {
    format: demoMode ? DEMO_FORMAT : FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion: app.getVersion(),
    schema: schemaVersion(),
    exportedAt: new Date().toISOString(),
    tables
  };
}

export function writeBackup(path: string): BackupSummary {
  const backup = buildBackup();
  writeFileSync(path, JSON.stringify(backup, null, 1), 'utf8');
  return summarize(backup);
}

function summarize(backup: BackupFile): BackupSummary {
  return {
    appVersion: backup.appVersion,
    exportedAt: backup.exportedAt,
    schema: backup.schema,
    counts: Object.fromEntries(
      Object.entries(backup.tables).map(([table, rows]) => [table, rows.length])
    )
  };
}

/** Больше полугигабайта — это не копия SoloStudio, и читать её в память незачем. */
const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

/** JSON в текстовых столбцах должен разбираться до замены рабочей базы. */
function validClientList(column: string, value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  try {
    const rows: unknown = JSON.parse(value);
    return (
      Array.isArray(rows) &&
      rows.every((row) => {
        if (!row || typeof row !== 'object') return false;
        return column === 'contacts_json'
          ? typeof row.type === 'string' &&
              Object.hasOwn(CONTACT_TYPES, row.type) &&
              typeof row.value === 'string'
          : typeof row.category === 'string' &&
              Object.hasOwn(LINK_CATEGORIES, row.category) &&
              typeof row.label === 'string' &&
              typeof row.url === 'string';
      })
    );
  } catch {
    return false;
  }
}

/**
 * Прочитать и проверить копию, ничего не меняя.
 *
 * Проверяется всё, что потом могло бы сломать замену на полпути: формат,
 * версия схемы, таблицы, столбцы и типы значений. Копия из более старой
 * версии принимается — недостающие столбцы получат значения по умолчанию;
 * из более новой — нет: в ней могут быть данные, которые эта версия молча
 * потеряла бы.
 */
export function readBackup(path: string): { backup: BackupFile; summary: BackupSummary } {
  if (statSync(path).size > MAX_BACKUP_BYTES) throw new Error('Файл слишком большой для копии');

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error('Файл не похож на резервную копию SoloStudio: это не JSON');
  }
  const backup = data as Partial<BackupFile> | null;
  if (
    backup === null ||
    typeof backup !== 'object' ||
    (backup.format !== FORMAT && backup.format !== DEMO_FORMAT)
  ) {
    throw new Error('Это не резервная копия SoloStudio');
  }
  checkBackupMode(backup);
  if (backup.formatVersion !== FORMAT_VERSION) {
    throw new Error(`Неизвестная версия формата копии: ${String(backup.formatVersion)}`);
  }
  if (typeof backup.schema !== 'number' || backup.schema > schemaVersion()) {
    throw new Error(
      `Копия сделана более новой версией SoloStudio (${String(backup.appVersion)}). ` +
        'Обновите приложение, прежде чем её загружать.'
    );
  }
  if (backup.tables === null || typeof backup.tables !== 'object') {
    throw new Error('В копии нет таблиц');
  }

  const known = new Set(userTables());
  for (const [table, rows] of Object.entries(backup.tables)) {
    if (!known.has(table)) throw new Error(`В копии неизвестная таблица «${table}»`);
    if (!Array.isArray(rows)) throw new Error(`Таблица «${table}» в копии повреждена`);
    const columns = new Set(columnsOf(table));
    for (const row of rows as unknown[]) {
      if (row === null || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error(`Таблица «${table}» в копии повреждена`);
      }
      for (const [column, value] of Object.entries(row)) {
        if (!columns.has(column)) {
          throw new Error(`В таблице «${table}» неизвестный столбец «${column}»`);
        }
        if (
          table === 'clients' &&
          (column === 'contacts_json' || column === 'resources_json') &&
          !validClientList(column, value)
        ) {
          throw new Error('В копии повреждены контакты или ссылки клиента');
        }
        if (value !== null && typeof value !== 'string' && typeof value !== 'number') {
          throw new Error(`В таблице «${table}» недопустимое значение в столбце «${column}»`);
        }
      }
    }
  }

  const checked = backup as BackupFile;
  validateTimerRuns(checked);
  validateBoards(checked);
  validateProjectLogos(checked);
  // При импорте старой копии миграции уже применены к базе-приёмнику.
  // Воссоздаём тот же начальный порядок, что и при обновлении SQLite.
  const rows = checked.tables.tasks;
  if (rows?.length && rows.every((row) => row.plan_order === undefined)) {
    const next = new Map<unknown, number>();
    const ordered = [...rows].sort(
      (a, b) =>
        Number(a.board_order) - Number(b.board_order) || Number(a.created_at) - Number(b.created_at)
    );
    for (const row of ordered) {
      const position = next.get(row.project_id) ?? 0;
      row.plan_order = position;
      next.set(row.project_id, position + 1);
    }
  }
  return { backup: checked, summary: summarize(checked) };
}

// У старых копий нет timer_runs. В новых у плана должен быть один открытый отрезок.
function validateTimerRuns(backup: BackupFile): void {
  const runs = backup.tables.timer_runs ?? [];
  if (!runs.length) return;
  const invalid = new Error('В копии повреждены настройки активного таймера');
  const run = runs[0]!;
  const session = backup.tables.work_sessions?.find((row) => row.id === run.session_id);
  if (runs.length > 1 || !session || session.ended_at !== null || typeof run.plan !== 'string')
    throw invalid;
  let plan: TimerPlan;
  try {
    plan = JSON.parse(run.plan) as TimerPlan;
  } catch {
    throw invalid;
  }
  const valid = (n: unknown): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (
    timerPlanError(plan) ||
    !valid(run.completed) ||
    !valid(run.last_break_ms) ||
    (run.resumed_at !== null && !valid(run.resumed_at)) ||
    (run.break_ends_at !== null &&
      (!valid(run.break_ends_at) ||
        !valid(session.paused_at) ||
        session.auto_pause_reason !== 'break' ||
        run.break_ends_at <= session.paused_at)) ||
    (plan.mode === 'pomodoro' &&
      (run.completed >= plan.cycles ||
        run.last_break_ms !== run.completed * plan.focusMinutes * 60_000))
  )
    throw invalid;
}

/** Копия текущей базы перед заменой. VACUUM INTO даёт целый файл и при WAL. */
export function snapshotDatabase(): string {
  const folder = join(app.getPath('userData'), 'backups');
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const path = join(folder, `solostudio-before-import-${stamp}.db`);
  client().prepare('VACUUM INTO ?').run(path);
  return path;
}

/**
 * Заменить все данные содержимым копии.
 *
 * Внешние ключи на время замены выключаются — иначе строки пришлось бы
 * вставлять строго в порядке ссылок, — и проверяются целиком перед
 * фиксацией: копия с висячей ссылкой откатывается, и база остаётся прежней.
 * Всё идёт одной транзакцией: половина импорта хуже, чем никакого.
 */
export function importBackup(backup: BackupFile): { snapshot: string } {
  const sqlite = client();
  checkBackupMode(backup);
  validateTimerRuns(backup);
  validateBoards(backup);
  validateProjectLogos(backup);
  const snapshot = demoMode ? '' : snapshotDatabase();
  const tables = userTables();

  sqlite.pragma('foreign_keys = OFF');
  try {
    sqlite.transaction(() => {
      for (const table of tables) sqlite.prepare(`DELETE FROM "${table}"`).run();

      for (const table of tables) {
        const rows = backup.tables[table] ?? [];
        for (const row of rows) {
          const columns = Object.keys(row);
          if (columns.length === 0) continue;
          const names = columns.map((column) => `"${column}"`).join(', ');
          const marks = columns.map(() => '?').join(', ');
          sqlite
            .prepare(`INSERT INTO "${table}" (${names}) VALUES (${marks})`)
            .run(...columns.map((column) => row[column] as string | number | null));
        }
      }

      splitLegacyTags(sqlite);
      const broken = sqlite.prepare('PRAGMA foreign_key_check').all();
      if (broken.length > 0) {
        throw new Error(
          `В копии ${broken.length} записей ссылаются на несуществующие — импорт отменён, данные не тронуты`
        );
      }
    })();
  } finally {
    sqlite.pragma('foreign_keys = ON');
  }

  return { snapshot };
}

function validateProjectLogos(backup: BackupFile): void {
  for (const row of backup.tables.projects ?? []) {
    if (row.logo === undefined) continue;
    try {
      projectLogo(row.logo);
    } catch {
      throw new Error('В копии повреждён логотип проекта');
    }
  }
}

function validateBoards(backup: BackupFile) {
  const groups = new Map<unknown, ProjectBoard[]>();
  try {
    for (const row of backup.tables.projects ?? []) {
      const boards: ProjectBoard[] = JSON.parse(String(row.boards ?? '[]'));
      if (!Array.isArray(boards) || new Set(boards.map((b) => b.id)).size !== boards.length)
        throw new Error();
      boards.forEach(validateBoard);
      groups.set(row.id, boards);
    }
    for (const row of backup.tables.tasks ?? []) {
      const lane = boardLane(
        groups.get(row.project_id) ?? [],
        String(row.board_id ?? 'main'),
        String(row.lane_id ?? row.status)
      );
      if (row.status !== lane.status) throw new Error();
    }
  } catch {
    throw new Error('В копии повреждены доски или колонки задач.');
  }
}
