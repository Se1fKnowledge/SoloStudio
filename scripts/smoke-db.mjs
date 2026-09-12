/**
 * Самопроверка собранного приложения. Две фазы.
 *
 * **Фаза 1 — нативный модуль.** better-sqlite3 должен работать именно в
 * СОБРАННОМ приложении. В режиме разработки главный процесс запускается
 * обычным Node из node_modules, и ошибки упаковки (модуль внутри asar,
 * бинарник не под ту платформу) не проявляются.
 *
 * **Фаза 2 — сценарий Definition of Done для M1.** Приложение запускается
 * дважды: сначала создаёт клиента, проект и задачу, затем в новом процессе
 * читает их обратно. Так проверяется сохранность данных на диске, а не
 * содержимое памяти. Рабочие данные пользователя не затрагиваются: оба
 * запуска получают ключ --user-data-dir с временной папкой.
 *
 * Запуск: npm run pack:dir && npm run smoke:db
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const releaseRoot = join(root, 'release');

/** Относительный путь до исполняемого файла внутри распакованной сборки. */
const EXECUTABLE_BY_PLATFORM = {
  win32: ['win-unpacked/SoloStudio.exe'],
  darwin: [
    'mac-arm64/SoloStudio.app/Contents/MacOS/SoloStudio',
    'mac/SoloStudio.app/Contents/MacOS/SoloStudio'
  ],
  linux: ['linux-unpacked/solostudio', 'linux-unpacked/SoloStudio']
};

/**
 * На Linux песочница Chromium часто не поднимается в средах вроде CI и
 * контейнеров: Electron падает с жалобой на SUID sandbox helper. Проверкам это
 * безразлично — они не открывают окон и не рисуют страниц, а только обращаются
 * к базе, — поэтому песочницу для них отключаем. Само приложение запускается
 * как обычно, с песочницей.
 */
const sandboxArgs = process.platform === 'linux' ? ['--no-sandbox'] : [];

const cleanup = [];

function fail(message) {
  console.error(`\n  ✗ ${message}\n`);
  for (const path of cleanup) rmSync(path, { force: true, recursive: true });
  process.exit(1);
}

function findExecutable() {
  if (!existsSync(releaseRoot)) {
    fail('Папки release/ нет. Сначала соберите приложение: npm run pack:dir');
  }

  const versionDirs = readdirSync(releaseRoot)
    .map((name) => join(releaseRoot, name))
    .filter((path) => statSync(path).isDirectory());

  const candidates = EXECUTABLE_BY_PLATFORM[process.platform] ?? [];
  if (candidates.length === 0) {
    fail(`Платформа ${process.platform} не описана в скрипте проверки.`);
  }

  for (const versionDir of versionDirs) {
    for (const candidate of candidates) {
      const executable = join(versionDir, candidate);
      if (existsSync(executable)) return executable;
    }
  }

  fail(
    `Не нашёл собранный исполняемый файл. Искал ${candidates.join(', ')} внутри release/*/.\n` +
      '    Соберите приложение: npm run pack:dir'
  );
}

/**
 * Структурная проверка: бинарник под текущую платформу обязан лежать внутри
 * собранного приложения, в app.asar.unpacked.
 *
 * Без неё запуск приложения из дерева проекта может пройти успешно по ложной
 * причине: не найдя модуль в сборке, Node пойдёт вверх по папкам и подхватит
 * node_modules самого проекта. На машине пользователя такого запасного пути
 * нет, и приложение упадёт.
 */
function assertNativeBinaryPackaged(executable) {
  const executableDir = resolve(executable, '..');
  const resourcesDir =
    process.platform === 'darwin'
      ? resolve(executableDir, '../Resources')
      : join(executableDir, 'resources');

  const prebuildsDir = join(resourcesDir, 'app.asar.unpacked/node_modules/better-sqlite3/prebuilds');

  if (!existsSync(prebuildsDir)) {
    fail(
      'В сборке нет папки app.asar.unpacked/node_modules/better-sqlite3/prebuilds.\n' +
        '    Проверьте asarUnpack в electron-builder.yml: нативный модуль нельзя\n' +
        '    держать внутри asar-архива.'
    );
  }

  const present = readdirSync(prebuildsDir);
  // На Alpine и подобных системах бинарник называется linuxmusl-*.
  const expected = [
    `${process.platform}-${process.arch}.node`,
    `${process.platform}musl-${process.arch}.node`
  ];
  const found = expected.find((name) => present.includes(name));

  if (!found) {
    fail(
      `В сборке нет бинарника под текущую платформу (${process.platform}-${process.arch}).\n` +
        `    Лежат только: ${present.join(', ') || '— ничего —'}\n` +
        '    Скорее всего платформенный фильтр prebuilds в electron-builder.yml\n' +
        '    отсекает нужный файл.'
    );
  }

  // Миграции читаются с диска при запуске и приходят через extraResources.
  const migrationsDir = join(resourcesDir, 'migrations');
  if (!existsSync(migrationsDir) || readdirSync(migrationsDir).length === 0) {
    fail(
      `В сборке нет миграций: ожидал файлы в ${migrationsDir}.\n` +
        '    Проверьте extraResources в electron-builder.yml.'
    );
  }

  return { found, foreign: present.filter((name) => !expected.includes(name)) };
}

/** Запустить собранное приложение и вернуть разобранный отчёт. */
function runApp(executable, args, reportPath, label) {
  cleanup.push(reportPath);
  rmSync(reportPath, { force: true });

  const run = spawnSync(executable, [...args, ...sandboxArgs], {
    timeout: 120_000,
    encoding: 'utf8',
    windowsHide: true
  });

  if (run.error) fail(`${label}: не удалось запустить приложение — ${run.error.message}`);

  if (!existsSync(reportPath)) {
    fail(
      `${label}: приложение завершилось с кодом ${run.status ?? 'неизвестно'}, но отчёт не создан.\n` +
        `    stdout: ${(run.stdout ?? '').trim() || '—'}\n` +
        `    stderr: ${(run.stderr ?? '').trim() || '—'}`
    );
  }

  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (run.status !== 0 || report.ok !== true) {
    fail(
      `${label}: проверка не прошла (код выхода ${run.status ?? 'неизвестно'}).` +
        (report.error ? `\n    Ошибка: ${report.error}` : `\n    Отчёт: ${JSON.stringify(report)}`)
    );
  }
  return report;
}

function printReport(report) {
  for (const [key, value] of Object.entries(report)) {
    console.log(`    ${key.padEnd(20)} ${String(value)}`);
  }
}

// ─────────────────────────────────────────────── поехали

const executable = findExecutable();
console.log(`\n  Проверяю: ${executable}`);

const native = assertNativeBinaryPackaged(executable);
console.log(`  Бинарник в сборке: ${native.found}`);
if (native.foreign.length > 0) {
  console.log(`  Лишние платформы в сборке: ${native.foreign.join(', ')}`);
}

console.log('\n  Фаза 1: нативный модуль и доступ к SQLite');
const dbReport = runApp(
  executable,
  [`--smoke-db=${join(tmpdir(), `solostudio-smoke-${process.pid}.json`)}`],
  join(tmpdir(), `solostudio-smoke-${process.pid}.json`),
  'фаза 1'
);
printReport(dbReport);

console.log('\n  Фаза 2: сценарий DoD для M1 — данные переживают перезапуск');
const userDataDir = mkdtempSync(join(tmpdir(), 'solostudio-userdata-'));
cleanup.push(userDataDir);

const writeReportPath = join(tmpdir(), `solostudio-catalog-write-${process.pid}.json`);
const readReportPath = join(tmpdir(), `solostudio-catalog-read-${process.pid}.json`);

console.log('    запуск 1 — создаю клиента, проект и задачу');
const written = runApp(
  executable,
  [`--user-data-dir=${userDataDir}`, `--smoke-catalog=${writeReportPath}`, '--smoke-phase=write'],
  writeReportPath,
  'фаза 2, запись'
);

console.log('    запуск 2 — читаю их в новом процессе');
const read = runApp(
  executable,
  [`--user-data-dir=${userDataDir}`, `--smoke-catalog=${readReportPath}`, '--smoke-phase=read'],
  readReportPath,
  'фаза 2, чтение'
);
printReport(read);

if (written.clientId === undefined || read.clients !== 1 || read.tasks !== 1) {
  fail('Фаза 2: после перезапуска данные не совпали с ожидаемыми.');
}

for (const path of cleanup) rmSync(path, { force: true, recursive: true });

console.log('\n  ✓ Нативный модуль работает, данные сохраняются и читаются после перезапуска\n');
