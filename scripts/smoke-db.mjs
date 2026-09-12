/**
 * Проверка того, что нативный модуль better-sqlite3 действительно работает
 * в СОБРАННОМ приложении, а не только в режиме разработки.
 *
 * Зачем отдельный скрипт. В dev главный процесс запускается обычным Node из
 * node_modules, и ошибки упаковки (модуль внутри asar, несовпадение ABI,
 * отсутствующий бинарник под целевую платформу) не проявляются. Поэтому
 * скрипт находит собранный исполняемый файл, запускает его с ключом
 * --smoke-db=<файл>, ждёт завершения и разбирает отчёт.
 *
 * Запуск: npm run pack:dir && npm run smoke:db
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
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

function fail(message) {
  console.error(`\n  ✗ ${message}\n`);
  process.exit(1);
}

function findExecutable() {
  if (!existsSync(releaseRoot)) {
    fail('Папки release/ нет. Сначала соберите приложение: npm run pack:dir');
  }

  // release/<версия>/<платформенная папка>/…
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
 * Без этой проверки запуск приложения из дерева проекта может пройти успешно
 * по ложной причине: не найдя модуль в сборке, Node пойдёт вверх по папкам и
 * подхватит node_modules самого проекта. На машине пользователя такого
 * запасного пути нет, и приложение упадёт.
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

  const foreign = present.filter((name) => !expected.includes(name));
  return { found, foreign, prebuildsDir };
}

const executable = findExecutable();
const reportPath = join(tmpdir(), `solostudio-smoke-${process.pid}.json`);
rmSync(reportPath, { force: true });

console.log(`\n  Проверяю: ${executable}`);

const native = assertNativeBinaryPackaged(executable);
console.log(`  Бинарник в сборке: ${native.found}`);
if (native.foreign.length > 0) {
  console.log(`  Лишние платформы в сборке: ${native.foreign.join(', ')}`);
}

// На Linux песочница Chromium часто не поднимается в средах вроде CI и
// контейнеров: Electron падает с жалобой на SUID sandbox helper. Проверке это
// безразлично — она не открывает окон и не рисует страниц, а только обращается
// к SQLite, — поэтому песочницу для неё отключаем. Само приложение запускается
// как обычно, с песочницей.
const sandboxArgs = process.platform === 'linux' ? ['--no-sandbox'] : [];

const run = spawnSync(executable, [`--smoke-db=${reportPath}`, ...sandboxArgs], {
  timeout: 120_000,
  encoding: 'utf8',
  windowsHide: true
});

if (run.error) {
  fail(`Не удалось запустить приложение: ${run.error.message}`);
}

if (!existsSync(reportPath)) {
  fail(
    `Приложение завершилось с кодом ${run.status ?? 'неизвестно'}, но отчёт не создан.\n` +
      `    stdout: ${(run.stdout ?? '').trim() || '—'}\n` +
      `    stderr: ${(run.stderr ?? '').trim() || '—'}`
  );
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
rmSync(reportPath, { force: true });

console.log('');
for (const [key, value] of Object.entries(report)) {
  console.log(`  ${key.padEnd(18)} ${String(value)}`);
}

if (run.status !== 0 || report.ok !== true) {
  fail(
    `Самопроверка БД не прошла (код выхода ${run.status ?? 'неизвестно'}).` +
      (report.error ? `\n    Ошибка: ${report.error}` : '')
  );
}

console.log('\n  ✓ better-sqlite3 и Drizzle работают в собранном приложении\n');
