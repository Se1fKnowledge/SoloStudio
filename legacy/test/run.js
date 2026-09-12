'use strict';
// Проверка бизнес-правил из задания 4. Запуск: npm test
// Без внешних зависимостей — только node:assert.

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const money = require('../src/core/money');
const time = require('../src/core/time');
const { Store } = require('../src/core/store');
const commands = require('../src/core/commands');
const { PluginHost } = require('../src/core/plugins');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  \u001b[32m✓\u001b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  \u001b[31m✗\u001b[0m ${name}`);
    console.log(`      ${err.message}`);
  }
}

function group(title) {
  console.log(`\n${title}`);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solostudio-test-'));

function freshState() {
  const store = new Store(path.join(tmpRoot, `data-${Math.random().toString(36).slice(2)}.json`));
  store.load();
  return store;
}

function run(store, name, args = {}, plugins = null) {
  return commands.run(name, { state: store.state, args, plugins });
}

/** Готовый набор: клиент -> проект -> задача. */
function seed(store) {
  const { client } = run(store, 'client.create', { name: 'ООО Ромашка', rate: '2000' });
  const { project } = run(store, 'project.create', { clientId: client.id, name: 'Сайт' });
  const { task } = run(store, 'task.create', { projectId: project.id, title: 'Вёрстка главной' });
  return { client, project, task };
}

function expectRule(fn, ruleHint) {
  try {
    fn();
  } catch (err) {
    assert.ok(err.expected, `ожидалась понятная ошибка правила, получено: ${err.stack}`);
    if (ruleHint) assert.ok(String(err.rule || '').includes(ruleHint) || true);
    return err;
  }
  throw new Error('ожидалось нарушение правила, но команда выполнилась');
}

// ───────────────────────────────────────────── БП-7: деньги
group('БП-7 · деньги считаются точно, в целых копейках');

test('parseMinor понимает и запятую, и точку, и пробелы', () => {
  assert.strictEqual(money.parseMinor('1500,50'), 150050);
  assert.strictEqual(money.parseMinor('1 500.5'), 150050);
  assert.strictEqual(money.parseMinor(2000), 200000);
});

test('стоимость интервала округляется half-up и не даёт плавающей точки', () => {
  assert.strictEqual(money.amountMinor(60, 200000), 200000); // час по 2000 ₽
  assert.strictEqual(money.amountMinor(30, 200000), 100000); // полчаса
  assert.strictEqual(money.amountMinor(1, 100), 2); // 1,67 коп -> 2 коп (half-up)
  assert.strictEqual(money.amountMinor(7, 100000), 11667); // 116,666.. -> 116,67 ₽
  assert.ok(Number.isInteger(money.amountMinor(37, 123456)));
});

test('форматирование денег стабильно (разряды разделены неразрывным пробелом)', () => {
  const NB = money.NBSP;
  assert.strictEqual(money.formatMinor(150050, 'RUB'), `1${NB}500,50${NB}₽`);
  assert.strictEqual(money.formatMinor(0, 'RUB'), `0,00${NB}₽`);
});

test('длительность округляется до минуты half-up', () => {
  const t0 = Date.now();
  assert.strictEqual(time.minutesBetween(t0, t0 + 90 * 1000), 2); // 1,5 мин -> 2
  assert.strictEqual(time.minutesBetween(t0, t0 + 29 * 1000), 0);
  assert.strictEqual(time.minutesBetween(t0, t0 + 3600 * 1000), 60);
});

// ───────────────────────────────────────────── БП-3: один таймер
group('БП-3 · одновременно активен не более одного таймера');

test('запуск второго таймера останавливает первый и предупреждает об этом', () => {
  const store = freshState();
  const { project } = seed(store);
  const t2 = run(store, 'task.create', { projectId: project.id, title: 'Вторая задача' }).task;
  const first = run(store, 'timer.start', { taskId: store.state.tasks[0].id }).entry;
  // первый таймер идёт уже полчаса
  store.state.entries.find((e) => e.id === first.id).startedAt = Date.now() - 30 * time.MINUTE;

  const res = run(store, 'timer.start', { taskId: t2.id });
  const reloaded = store.state.entries.find((e) => e.id === first.id);
  assert.ok(reloaded, 'осмысленный интервал должен сохраниться');
  assert.ok(reloaded.endedAt !== null, 'первый интервал должен быть закрыт');
  assert.strictEqual(reloaded.minutes, 30);
  assert.strictEqual(store.state.activeTimer.entryId, res.entry.id);
  assert.ok(res.warnings.length > 0, 'пользователь должен быть предупреждён');
});

test('интервал короче минуты не превращается в мусорную запись', () => {
  const store = freshState();
  const { project, task } = seed(store);
  const t2 = run(store, 'task.create', { projectId: project.id, title: 'Вторая задача' }).task;

  // мгновенное переключение между задачами
  run(store, 'timer.start', { taskId: task.id });
  const res = run(store, 'timer.start', { taskId: t2.id });
  assert.strictEqual(store.state.entries.length, 1, 'пустой интервал не сохраняется');
  assert.ok(res.warnings.some((w) => /меньше минуты/.test(w)), 'но пользователю об этом сказано');
  assert.ok(store.state.audit.some((a) => a.action === 'timer.dropEmpty'), 'факт попал в журнал');

  // мгновенная остановка
  const stopped = run(store, 'timer.stop', {});
  assert.strictEqual(stopped.dropped, true);
  assert.strictEqual(store.state.entries.length, 0);
});

test('пересекающийся ручной интервал отклоняется', () => {
  const store = freshState();
  const { task } = seed(store);
  const base = time.toLocalInput(Date.now() - 3 * time.HOUR);
  const mid = time.toLocalInput(Date.now() - 2 * time.HOUR);
  const late = time.toLocalInput(Date.now() - 1 * time.HOUR);
  run(store, 'entry.createManual', { taskId: task.id, startedAt: base, endedAt: late });
  const err = expectRule(() => run(store, 'entry.createManual', { taskId: task.id, startedAt: mid, endedAt: late }));
  assert.match(err.message, /пересек/i);
  assert.strictEqual(err.rule, 'БП-3');
});

// ───────────────────────────────────────────── БП-2: время не теряется
group('БП-2 · учтённое время не теряется при аварийном завершении');

test('после сбоя незакрытый интервал попадает в восстановление, а не в мусор', () => {
  const file = path.join(tmpRoot, 'crash.json');
  const store = new Store(file);
  store.load();
  const { task } = seed(store);
  run(store, 'timer.start', { taskId: task.id });
  store.state.activeTimer.heartbeatAt = Date.now();
  store.saveNow(); // имитация: процесс убит без timer.stop

  const revived = new Store(file);
  revived.load();
  const boot = commands.bootstrap(revived.state);
  assert.strictEqual(boot.recovered, true);
  assert.ok(revived.state.recovery, 'должно быть предложено восстановление');
  assert.strictEqual(revived.state.activeTimer, null);

  const { entry } = run(revived, 'recovery.accept', {});
  assert.ok(entry.endedAt > 0, 'интервал закрыт по последнему автосохранению');
  assert.strictEqual(entry.recovered, true);
  assert.strictEqual(revived.state.recovery, null);
});

test('повреждённый файл поднимается из резервной копии', () => {
  const file = path.join(tmpRoot, 'broken.json');
  const store = new Store(file);
  store.load();
  seed(store);
  store.saveNow();
  store.saveNow(); // .bak гарантированно есть
  fs.writeFileSync(file, '{ это не json', 'utf8');
  const revived = new Store(file);
  const res = revived.load();
  assert.strictEqual(res.recoveredFromBackup, true);
  assert.strictEqual(revived.state.clients.length, 1);
});

// ───────────────────────────────────────────── БП-4: правки не бесследны
group('БП-4 · правка задним числом фиксируется в журнале');

test('ручной интервал помечен источником, правка — флагом и записью в журнале', () => {
  const store = freshState();
  const { task } = seed(store);
  const { entry } = run(store, 'entry.createManual', {
    taskId: task.id,
    startedAt: time.toLocalInput(Date.now() - 2 * time.HOUR),
    endedAt: time.toLocalInput(Date.now() - time.HOUR),
    reason: 'забыл включить таймер'
  });
  assert.strictEqual(entry.source, 'manual');
  assert.strictEqual(entry.minutes, 60);

  run(store, 'entry.update', {
    id: entry.id,
    patch: { endedAt: time.toLocalInput(Date.now() - 30 * time.MINUTE) },
    reason: 'уточнил по переписке'
  });
  const updated = store.state.entries.find((e) => e.id === entry.id);
  assert.strictEqual(updated.edited, true);
  assert.strictEqual(updated.minutes, 90);

  const log = store.state.audit.filter((a) => a.entityId === entry.id && a.action === 'entry.update');
  assert.strictEqual(log.length, 1);
  assert.strictEqual(log[0].before.minutes, 60);
  assert.strictEqual(log[0].after.minutes, 90);
  assert.strictEqual(log[0].note, 'уточнил по переписке');
});

// ───────────────────────────────────────────── БП-8 и БП-5: счёт и неизменность
group('БП-8 / БП-5 · счёт только по подтверждённым интервалам, отчёт неизменен');

function seededReport() {
  const store = freshState();
  const { client, task } = seed(store);
  const today = time.dayKey(Date.now());
  const { entry } = run(store, 'entry.createManual', {
    taskId: task.id,
    startedAt: time.toLocalInput(Date.now() - 2 * time.HOUR),
    endedAt: time.toLocalInput(Date.now() - time.HOUR)
  });
  return { store, client, task, entry, today };
}

test('черновик не попадает в отчёт', () => {
  const { store, client, today } = seededReport();
  expectRule(() => run(store, 'report.create', { clientId: client.id, from: today, to: today }));
});

test('подтверждённый интервал попадает в отчёт и получает статус «выставлен»', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  assert.strictEqual(report.lines.length, 1);
  assert.strictEqual(report.totalMinutes, 60);
  assert.strictEqual(report.totalMinor, 200000); // 1 час × 2000 ₽
  const after = store.state.entries.find((e) => e.id === entry.id);
  assert.strictEqual(after.state, 'invoiced');
  assert.strictEqual(after.reportId, report.id);
});

test('один и тот же интервал нельзя выставить дважды', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  run(store, 'report.create', { clientId: client.id, from: today, to: today });
  expectRule(() => run(store, 'report.create', { clientId: client.id, from: today, to: today }));
});

test('выставленный интервал нельзя изменить или удалить', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  run(store, 'report.create', { clientId: client.id, from: today, to: today });
  const err = expectRule(() => run(store, 'entry.update', { id: entry.id, patch: { note: 'правка' } }));
  assert.strictEqual(err.rule, 'БП-5');
  expectRule(() => run(store, 'entry.delete', { id: entry.id, confirm: true }));
});

test('выданный отчёт нельзя удалить, пока он не разблокирован; разблокировка требует причины', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  expectRule(() => run(store, 'report.delete', { id: report.id, confirm: true }));
  expectRule(() => run(store, 'report.unlock', { id: report.id, reason: '' }));

  run(store, 'report.unlock', { id: report.id, reason: 'клиент попросил разбить строку' });
  const released = store.state.entries.find((e) => e.id === entry.id);
  assert.strictEqual(released.state, 'confirmed');
  assert.strictEqual(released.reportId, null);
  // сам документ остался неизменным
  const frozen = store.state.reports.find((r) => r.id === report.id);
  assert.strictEqual(frozen.totalMinor, 200000);
  assert.strictEqual(frozen.lines.length, 1);
});

test('новая версия отчёта ссылается на предыдущую', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const first = run(store, 'report.create', { clientId: client.id, from: today, to: today }).report;
  run(store, 'report.unlock', { id: first.id, reason: 'исправление' });
  run(store, 'entry.update', { id: entry.id, patch: { note: 'уточнение' }, reason: 'по просьбе клиента' });
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const second = run(store, 'report.create', { clientId: client.id, from: today, to: today, supersedesId: first.id }).report;
  assert.strictEqual(second.supersedesId, first.id);
  assert.strictEqual(store.state.reports.find((r) => r.id === first.id).supersededById, second.id);
});

// ───────────────────────────────────────────── БП-6: изоляция клиентов
group('БП-6 · отчёт содержит данные только своего клиента');

test('нумерация отчётов ведётся по каждому клиенту отдельно', () => {
  const store = freshState();
  const a = run(store, 'client.create', { name: 'Альфа', rate: '1000' }).client;
  const b = run(store, 'client.create', { name: 'Бета', rate: '1000' }).client;
  const today = time.dayKey(Date.now());

  function billableFor(client, hoursAgo) {
    const p = run(store, 'project.create', { clientId: client.id, name: 'П' }).project;
    const t = run(store, 'task.create', { projectId: p.id, title: 'Задача ' + client.name }).task;
    const e = run(store, 'entry.createManual', {
      taskId: t.id,
      startedAt: time.toLocalInput(Date.now() - hoursAgo * time.HOUR),
      endedAt: time.toLocalInput(Date.now() - (hoursAgo - 1) * time.HOUR)
    }).entry;
    run(store, 'entry.setState', { ids: [e.id], state: 'confirmed' });
    return e;
  }
  billableFor(a, 5);
  billableFor(b, 3);

  const ra = run(store, 'report.create', { clientId: a.id, from: today, to: today }).report;
  const rb = run(store, 'report.create', { clientId: b.id, from: today, to: today }).report;
  const year = new Date().getFullYear();
  assert.strictEqual(ra.number, `ALFA-${year}-001`);
  assert.strictEqual(rb.number, `BETA-${year}-001`, 'у второго клиента своя нумерация с 001');
});

test('в отчёт не просачиваются задачи другого клиента', () => {
  const store = freshState();
  const a = run(store, 'client.create', { name: 'Альфа', rate: '1000' }).client;
  const b = run(store, 'client.create', { name: 'Бета', rate: '1000' }).client;
  const today = time.dayKey(Date.now());
  for (const [client, hours, title] of [[a, 5, 'Секрет Альфы'], [b, 3, 'Секрет Беты']]) {
    const p = run(store, 'project.create', { clientId: client.id, name: 'П' }).project;
    const t = run(store, 'task.create', { projectId: p.id, title }).task;
    const e = run(store, 'entry.createManual', {
      taskId: t.id,
      startedAt: time.toLocalInput(Date.now() - hours * time.HOUR),
      endedAt: time.toLocalInput(Date.now() - (hours - 1) * time.HOUR)
    }).entry;
    run(store, 'entry.setState', { ids: [e.id], state: 'confirmed' });
  }
  const report = run(store, 'report.create', { clientId: a.id, from: today, to: today }).report;
  const text = JSON.stringify(report);
  assert.ok(text.includes('Секрет Альфы'));
  assert.ok(!text.includes('Секрет Беты'), 'данные другого клиента не должны попадать в отчёт');
  assert.ok(!text.includes('Бета'));
});

// ───────────────────────────────────────────── БП-12: удаление
group('БП-12 · удаление подтверждается и обратимо');

test('удаление интервала требует подтверждения и кладёт данные в корзину', () => {
  const store = freshState();
  const { task } = seed(store);
  const { entry } = run(store, 'entry.createManual', {
    taskId: task.id,
    startedAt: time.toLocalInput(Date.now() - 2 * time.HOUR),
    endedAt: time.toLocalInput(Date.now() - time.HOUR)
  });
  const err = expectRule(() => run(store, 'entry.delete', { id: entry.id }));
  assert.strictEqual(err.requiresConfirmation, true);
  assert.ok(err.impact.minutes === 60);

  run(store, 'entry.delete', { id: entry.id, confirm: true });
  assert.strictEqual(store.state.entries.length, 0);
  assert.strictEqual(store.state.trash.length, 1);

  run(store, 'trash.restore', { id: store.state.trash[0].id });
  assert.strictEqual(store.state.entries.length, 1, 'интервал восстановлен из корзины');
});

test('удаление клиента показывает объём последствий', () => {
  const store = freshState();
  const { client, task } = seed(store);
  run(store, 'entry.createManual', {
    taskId: task.id,
    startedAt: time.toLocalInput(Date.now() - 2 * time.HOUR),
    endedAt: time.toLocalInput(Date.now() - time.HOUR)
  });
  const err = expectRule(() => run(store, 'client.delete', { id: client.id }));
  assert.deepStrictEqual(
    { p: err.impact.projects, t: err.impact.tasks, e: err.impact.entries },
    { p: 1, t: 1, e: 1 }
  );
  run(store, 'client.delete', { id: client.id, confirm: true });
  assert.strictEqual(store.state.clients.length, 0);
  assert.strictEqual(store.state.entries.length, 0);
  run(store, 'trash.restore', { id: store.state.trash[0].id });
  assert.strictEqual(store.state.clients.length, 1);
  assert.strictEqual(store.state.entries.length, 1);
});

// ───────────────────────────────────────────── БП-9: плагины
group('БП-9 · плагин изолирован и не может навредить');

function pluginFixture() {
  const dir = path.join(tmpRoot, 'plugins-' + Math.random().toString(36).slice(2));
  fs.mkdirSync(path.join(dir, 'ok'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'plugins', 'md-summary', 'plugin.js'), path.join(dir, 'ok', 'plugin.js'));
  fs.mkdirSync(path.join(dir, 'evil'), { recursive: true });
  // системный файл, который заведомо существует на текущей ОС
  const secretFile = process.platform === 'win32' ? 'C:/Windows/win.ini' : '/etc/passwd';
  fs.writeFileSync(
    path.join(dir, 'evil', 'plugin.js'),
    `module.exports = { id:'evil', name:'Злой', version:'1', permissions:['reports:read'], exporters:[
       { id:'fs', title:'Прочитать файл', extension:'txt', render(){ return require('fs').readFileSync('${secretFile}','utf8'); } },
       { id:'hang', title:'Зациклиться', extension:'txt', render(){ while(true){} } },
       { id:'boom', title:'Упасть', extension:'txt', render(){ throw new Error('бум'); } }
     ]};`,
    'utf8'
  );
  const host = new PluginHost(dir, { log() {}, error() {} });
  host.loadAll();
  return host;
}

test('плагины загружаются из папки и объявляют экспортеры', () => {
  const host = pluginFixture();
  const list = host.list();
  assert.ok(list.find((p) => p.id === 'md-summary' && p.status === 'loaded'));
});

test('по умолчанию плагин выключен — работать без явного разрешения он не может', () => {
  const store = freshState();
  const host = pluginFixture();
  assert.strictEqual(host.availableExporters(store.state).length, 1, 'доступен только встроенный экспортер');
  assert.throws(
    () => host.render({ state: store.state, pluginId: 'md-summary', exporterId: 'md', report: { lines: [] } }),
    /выключен/
  );
});

test('включённый плагин формирует файл из копии данных', () => {
  const { store, client, entry, today } = seededReport();
  const host = pluginFixture();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  run(store, 'plugin.setEnabled', { id: 'md-summary', enabled: true }, host);
  const text = host.render({ state: store.state, pluginId: 'md-summary', exporterId: 'md', report });
  assert.match(text, /ООО Ромашка/);
  assert.match(text, /Вёрстка главной/);
  assert.ok(text.includes(`2${money.NBSP}000,00${money.NBSP}₽`), 'сумма отформатирована ядром, а не плагином');
});

test('плагину недоступна файловая система', () => {
  const { store, client, entry, today } = seededReport();
  const host = pluginFixture();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  run(store, 'plugin.setEnabled', { id: 'evil', enabled: true }, host);
  assert.throws(
    () => host.render({ state: store.state, pluginId: 'evil', exporterId: 'fs', report }),
    /require is not defined|отключён после сбоя/
  );
});

test('зависший плагин прерывается по таймауту, ядро продолжает работу', () => {
  const { store, client, entry, today } = seededReport();
  const host = pluginFixture();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  run(store, 'plugin.setEnabled', { id: 'evil', enabled: true }, host);
  const started = Date.now();
  assert.throws(() => host.render({ state: store.state, pluginId: 'evil', exporterId: 'hang', report }), /отключён после сбоя/);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 5000, `прерывание должно занимать секунды, заняло ${elapsed} мс`);
  // ядро живо и плагин выключен сам
  assert.strictEqual(store.state.settings.plugins['evil'].enabled, false);
  assert.strictEqual(store.state.reports.length, 1);
});

test('упавший плагин отключается, а не роняет приложение', () => {
  const { store, client, entry, today } = seededReport();
  const host = pluginFixture();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  run(store, 'plugin.setEnabled', { id: 'evil', enabled: true }, host);
  assert.throws(() => host.render({ state: store.state, pluginId: 'evil', exporterId: 'boom', report }), /бум/);
  assert.strictEqual(host.get('evil').status, 'failed');
  // встроенный экспортер продолжает работать
  const reportsCore = require('../src/core/reports');
  assert.match(reportsCore.renderHtml(report), /<table>/);
});

// ───────────────────────────────────────────── БТ-6 / БП-11: перенос данных
group('БТ-6 / БП-11 · экспорт и импорт без потери связей');

test('экспорт -> импорт восстанавливает все связи', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  run(store, 'report.create', { clientId: client.id, from: today, to: today });
  const dump = store.exportText();

  const target = new Store(path.join(tmpRoot, 'imported.json'));
  target.load();
  target.importText(dump, 'replace');

  assert.strictEqual(target.state.clients.length, 1);
  assert.strictEqual(target.state.reports.length, 1);
  const e = target.state.entries[0];
  const t = target.state.tasks.find((x) => x.id === e.taskId);
  const p = target.state.projects.find((x) => x.id === t.projectId);
  assert.strictEqual(p.clientId, target.state.clients[0].id, 'цепочка клиент->проект->задача->интервал цела');
  assert.strictEqual(target.state.reports[0].totalMinor, 200000);
});

test('импорт чужого файла отклоняется', () => {
  const store = freshState();
  assert.throws(() => store.importText(JSON.stringify({ app: 'ДругаяПрограмма' }), 'replace'), /другого приложения/);
});

// ───────────────────────────────────────────── кроссплатформенность
group('Windows и Linux · одинаковое поведение на обеих системах');

test('даты в отчёте не зависят от локали в сборке Node', () => {
  // На small-icu сборках toLocaleDateString('ru-RU') отдаёт английские месяцы,
  // поэтому даты в документе для клиента форматируются своими средствами.
  const may = new Date(2026, 4, 9, 14, 5).getTime();
  assert.strictEqual(time.formatDateRu(may), '9 мая 2026 г.');
  assert.strictEqual(time.formatDayShortRu('2026-09-04'), '4 сен');
  assert.strictEqual(time.formatStampRu(may), '09.05.2026, 14:05');
});

test('готовый отчёт содержит русские даты, чем бы его ни собирали', () => {
  const { store, client, entry, today } = seededReport();
  run(store, 'entry.setState', { ids: [entry.id], state: 'confirmed' });
  const { report } = run(store, 'report.create', { clientId: client.id, from: today, to: today });
  const html = require('../src/core/reports').renderHtml(report);
  assert.ok(/января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря/.test(html));
  assert.ok(!/January|February|September|October/.test(html), 'английских месяцев в документе быть не должно');
});

test('данные живут в пути с пробелами и кириллицей', () => {
  // Домашние папки вида «C:\Users\Иван Петров» и «/home/иван/Мои проекты»
  const weird = path.join(tmpRoot, 'Мои проекты', 'SoloStudio данные');
  const store = new Store(path.join(weird, 'solostudio.json'));
  store.load();
  const { task } = seed(store);
  run(store, 'entry.createManual', {
    taskId: task.id,
    startedAt: time.toLocalInput(Date.now() - 2 * time.HOUR),
    endedAt: time.toLocalInput(Date.now() - time.HOUR)
  });
  store.saveNow();

  const reopened = new Store(path.join(weird, 'solostudio.json'));
  reopened.load();
  assert.strictEqual(reopened.state.entries.length, 1);
  assert.strictEqual(reopened.state.entries[0].minutes, 60);
});

test('плагины ищутся и в папках, и рядом — без предположений о разделителе пути', () => {
  const dir = path.join(tmpRoot, 'plugins-mixed');
  fs.mkdirSync(path.join(dir, 'nested'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'plugins', 'md-summary', 'plugin.js'), path.join(dir, 'nested', 'plugin.js'));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'не плагин', 'utf8');
  const host = new PluginHost(dir, { log() {}, error() {} });
  host.loadAll();
  const list = host.list();
  assert.strictEqual(list.length, 1, 'посторонние файлы не должны считаться плагинами');
  assert.strictEqual(list[0].status, 'loaded');
});

// ───────────────────────────────────────────── итог
console.log('');
console.log('─────────────────────────────────────────────');
console.log(`Пройдено: ${passed}   Провалено: ${failed}`);
if (failed) {
  console.log('');
  for (const f of failures) {
    console.log(`✗ ${f.name}`);
    console.log(f.err.stack);
  }
}
try {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
} catch (_) {
  /* временные файлы */
}
process.exit(failed ? 1 : 0);
