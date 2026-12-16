/**
 * Самопроверка собранного приложения. Две фазы.
 *
 * **Фаза 1 — нативный модуль.** better-sqlite3 должен работать именно в
 * СОБРАННОМ приложении. В режиме разработки главный процесс запускается
 * обычным Node из node_modules, и ошибки упаковки (модуль внутри asar,
 * бинарник не под ту платформу) не проявляются.
 *
 * **Фаза 4 — отрисовка.** Окно поднимается по-настоящему: сборка и проверка
 * типов не запускают ни строчки интерфейса, а упавший экран собирается без
 * замечаний.
 *
 * **Фаза 3 — сценарий Definition of Done для M2.** Таймер запускается в одном
 * процессе и остаётся незакрытым, второй процесс обязан его найти и закрыть,
 * не оплатив время простоя.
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
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const releaseRoot = join(root, 'release');
// Electron can resolve /var to /private/var on macOS. Match the physical profile path.
const tempRoot = process.platform === 'darwin' ? realpathSync(tmpdir()) : tmpdir();

// У стабильной и тестовой версий разные имена и папки профиля.
// На Linux electron-builder берёт имя бинарника из name, на остальных ОС из productName.
const { name, productName, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const EXECUTABLE_BY_PLATFORM = {
  win32: [`win-unpacked/${productName}.exe`],
  darwin: [
    `mac-arm64/${productName}.app/Contents/MacOS/${productName}`,
    `mac/${productName}.app/Contents/MacOS/${productName}`
  ],
  linux: [`linux-unpacked/${name}`, `linux-unpacked/${productName}`]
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

/**
 * Ищем сборку строго текущей версии.
 *
 * Папки прошлых версий в release/ остаются лежать, и если брать первую
 * попавшуюся, проверка после смены версии молча прогонялась бы по старому
 * приложению и говорила «всё хорошо». Поэтому версия берётся из package.json,
 * а чужие папки не рассматриваются вовсе.
 */
function findExecutable() {
  if (!existsSync(releaseRoot)) {
    fail('Папки release/ нет. Сначала соберите приложение: npm run pack:dir');
  }

  const candidates = EXECUTABLE_BY_PLATFORM[process.platform] ?? [];
  if (candidates.length === 0) {
    fail(`Платформа ${process.platform} не описана в скрипте проверки.`);
  }

  const versionDir = join(releaseRoot, version);

  if (!existsSync(versionDir)) {
    const present = readdirSync(releaseRoot)
      .map((name) => join(releaseRoot, name))
      .filter((path) => statSync(path).isDirectory())
      .map((path) => basename(path));
    fail(
      `Сборки версии ${version} нет. В release/ лежат: ${present.join(', ') || '—'}.\n` +
        '    Соберите текущую версию: npm run pack:dir'
    );
  }

  for (const candidate of candidates) {
    const executable = join(versionDir, candidate);
    if (existsSync(executable)) return executable;
  }

  fail(
    `Не нашёл исполняемый файл. Искал ${candidates.join(', ')} внутри release/${version}/.\n` +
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

  const prebuildsDir = join(
    resourcesDir,
    'app.asar.unpacked/node_modules/better-sqlite3/prebuilds'
  );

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
    const shown =
      value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value);
    console.log(`    ${key.padEnd(22)} ${shown}`);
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
const dbDataDir = mkdtempSync(join(tempRoot, 'solostudio-sqlite-'));
cleanup.push(dbDataDir);
const dbReport = runApp(
  executable,
  [
    `--user-data-dir=${dbDataDir}`,
    `--smoke-db=${join(tempRoot, `solostudio-smoke-${process.pid}.json`)}`
  ],
  join(tempRoot, `solostudio-smoke-${process.pid}.json`),
  'фаза 1'
);
printReport(dbReport);

console.log('\n  Фаза 2: сценарий DoD для M1 — данные переживают перезапуск');
const userDataDir = mkdtempSync(join(tempRoot, 'solostudio-userdata-'));
cleanup.push(userDataDir);

const writeReportPath = join(tempRoot, `solostudio-catalog-write-${process.pid}.json`);
const readReportPath = join(tempRoot, `solostudio-catalog-read-${process.pid}.json`);

console.log('    запуск 1 — создаю клиента, проект и задачу');
const written = runApp(
  executable,
  [`--user-data-dir=${userDataDir}`, `--smoke-catalog=${writeReportPath}`, '--smoke-phase=write'],
  writeReportPath,
  'фаза 2, запись'
);

// Пересчёт тарифа проверяется в первом запуске: во втором его уже не видно,
// а в журнале сборки результат M6 должен быть виден.
if (written.rateChange !== undefined) {
  console.log('    смена тарифа (БП1):');
  printReport(written.rateChange);
}

if (written.finance !== undefined) {
  console.log('    финансовые итоги (БТ3):');
  printReport(written.finance);
}

if (written.reports !== undefined) {
  console.log('    отчёты клиенту (БТ4):');
  printReport(written.reports);
}

if (written.themes !== undefined) {
  console.log('    темы оформления (БП7):');
  printReport(written.themes);
}

if (written.backup !== undefined) {
  console.log('    резервная копия (БТ5):');
  printReport(written.backup);
}

console.log('    запуск 2 — читаю их в новом процессе');
const read = runApp(
  executable,
  [`--user-data-dir=${userDataDir}`, `--smoke-catalog=${readReportPath}`, '--smoke-phase=read'],
  readReportPath,
  'фаза 2, чтение'
);
printReport(read);

// Одна задача из проверки каталога и три с доски.
if (written.clientId === undefined || read.clients !== 1 || read.tasks !== 4) {
  fail('Фаза 2: после перезапуска данные не совпали с ожидаемыми.');
}
if (read.reportsAfterRestart?.list?.join(',') !== '2:выдан,1:отозван') {
  fail('Фаза 2: выданные отчёты не пережили перезапуск.');
}
if (
  read.boardAfterRestart?.todo?.[0] !== 'Третья' ||
  read.boardAfterRestart?.doing?.[0] !== 'Первая'
) {
  fail('Фаза 2: порядок карточек на доске не пережил перезапуск.');
}

console.log('\n  Фаза 3: сценарий DoD для M2 — таймер переживает перезапуск');
// Своя папка данных: фаза 2 оставила там клиента, а этой проверке нужен
// ровно один свой, чтобы сверять названия в списке отрезков.
const timerDataDir = mkdtempSync(join(tempRoot, 'solostudio-timer-'));
cleanup.push(timerDataDir);

const startReportPath = join(tempRoot, `solostudio-timer-start-${process.pid}.json`);
const recoverReportPath = join(tempRoot, `solostudio-timer-recover-${process.pid}.json`);

console.log('    запуск 1 — запускаю таймер, проверяю БП3 и автопаузу, выхожу не остановив');
const startedReport = runApp(
  executable,
  [`--user-data-dir=${timerDataDir}`, `--smoke-timer=${startReportPath}`, '--smoke-phase=start'],
  startReportPath,
  'фаза 3, старт'
);
printReport(startedReport);

console.log('    запуск 2 — нахожу незакрытую сессию и закрываю её (БП5)');
const recovered = runApp(
  executable,
  [
    `--user-data-dir=${timerDataDir}`,
    `--smoke-timer=${recoverReportPath}`,
    '--smoke-phase=recover'
  ],
  recoverReportPath,
  'фаза 3, восстановление'
);
printReport(recovered);

if (recovered.sessionId !== startedReport.sessionId) {
  fail('Фаза 3: после перезапуска найдена не та сессия, что была запущена.');
}
if (recovered.minutes !== 85) {
  fail(
    `Фаза 3: в счёт попало ${recovered.minutes} мин вместо 85 — ` +
      'время простоя не должно оплачиваться.'
  );
}

console.log('\n  Фаза 4: окно отрисовывается без ошибок');
const rendererDataDir = mkdtempSync(join(tempRoot, 'solostudio-renderer-'));
cleanup.push(rendererDataDir);
const rendererReportPath = join(tempRoot, `solostudio-renderer-${process.pid}.json`);

const renderer = runApp(
  executable,
  [
    `--user-data-dir=${rendererDataDir}`,
    `--smoke-renderer=${rendererReportPath}`,
    '--smoke-phase=workflow'
  ],
  rendererReportPath,
  'фаза 4'
);
printReport(renderer);

for (const path of cleanup) rmSync(path, { force: true, recursive: true });

console.log(
  '\n  \u2713 Нативный модуль работает, данные и запущенный таймер переживают перезапуск,\n' +
    '    окно отрисовывается без ошибок\n'
);
