'use strict';
// Локальный сервер SoloStudio.
// БП-1: сервер слушает ТОЛЬКО 127.0.0.1 и сам никуда не ходит — в коде нет ни
// одного исходящего сетевого вызова. Данные покидают машину лишь тогда, когда
// пользователь сам сохранил или отправил выгруженный файл.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { Store } = require('./core/store');
const commands = require('./core/commands');
const reportsCore = require('./core/reports');
const { PluginHost } = require('./core/plugins');
const audit = require('./core/audit');
const time = require('./core/time');

const ROOT = path.join(__dirname, '..');
const WEB_DIR = path.join(__dirname, 'web');
const DATA_FILE = process.env.SOLOSTUDIO_DATA || path.join(ROOT, 'data', 'solostudio.json');
const PLUGIN_DIR = process.env.SOLOSTUDIO_PLUGINS || path.join(ROOT, 'plugins');
const PORT = Number(process.env.SOLOSTUDIO_PORT || 4517);
const HOST = '127.0.0.1';

const store = new Store(DATA_FILE);
const plugins = new PluginHost(PLUGIN_DIR);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function json(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024 * 1024) {
        reject(new Error('Слишком большой запрос'));
        req.destroy();
        return;
      }
      data += chunk;
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/** Защита от DNS-rebinding: принимаем только локальные Host-заголовки. */
function hostAllowed(req) {
  const host = String(req.headers.host || '');
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host);
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.join(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Не найдено');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
}

function currentState() {
  return {
    ...store.state,
    _derived: {
      plugins: plugins.list(store.state),
      exporters: plugins.availableExporters(store.state),
      dataFile: DATA_FILE,
      pluginDir: PLUGIN_DIR,
      lastSavedAt: store.lastSavedAt,
      serverTime: Date.now()
    }
  };
}

async function handleApi(req, res, url) {
  // ── состояние
  if (req.method === 'GET' && url.pathname === '/api/state') {
    return json(res, 200, { ok: true, state: currentState() });
  }

  // ── команда
  if (req.method === 'POST' && url.pathname === '/api/command') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const name = String(body.name || '');
    const args = body.args || {};
    try {
      const result = commands.run(name, { state: store.state, args, plugins });
      store.saveNow();
      return json(res, 200, { ok: true, result, state: currentState() });
    } catch (err) {
      if (err instanceof commands.ConfirmRequired) {
        return json(res, 200, { ok: false, requiresConfirmation: true, message: err.message, impact: err.impact });
      }
      if (err && err.expected) {
        return json(res, 200, { ok: false, message: err.message, rule: err.rule || null });
      }
      console.error('[api] команда', name, err);
      return json(res, 500, { ok: false, message: err.message });
    }
  }

  // ── журнал изменений по сущности (БП-4)
  if (req.method === 'GET' && url.pathname === '/api/audit') {
    const entityId = url.searchParams.get('entityId');
    const items = entityId ? audit.history(store.state, entityId) : store.state.audit.slice(-300).reverse();
    return json(res, 200, { ok: true, items });
  }

  // ── выгрузка отчёта (встроенный экспортер или плагин)
  if (req.method === 'GET' && url.pathname.startsWith('/api/reports/')) {
    const [, , , reportId, action] = url.pathname.split('/');
    const report = store.state.reports.find((r) => r.id === reportId);
    if (!report) return json(res, 404, { ok: false, message: 'Отчёт не найден' });
    if (action !== 'render') return json(res, 404, { ok: false, message: 'Неизвестное действие' });

    const pluginId = url.searchParams.get('plugin') || 'core';
    const exporterId = url.searchParams.get('exporter') || 'html';
    const download = url.searchParams.get('download') === '1';

    let content;
    let mime = 'text/html; charset=utf-8';
    let ext = 'html';
    try {
      if (pluginId === 'core') {
        content = reportsCore.renderHtml(report);
      } else {
        const meta = plugins.availableExporters(store.state).find((e) => e.pluginId === pluginId && e.id === exporterId);
        content = plugins.render({
          state: store.state,
          pluginId,
          exporterId,
          report,
          onFailure: (plugin, err) => {
            audit.record(store.state, {
              action: 'plugin.failed',
              entity: 'plugin',
              entityId: plugin.id,
              note: `Отключён после сбоя: ${err.message}`
            });
            store.saveNow();
          }
        });
        if (meta) {
          mime = meta.mime;
          ext = meta.extension;
        }
      }
    } catch (err) {
      return json(res, 200, { ok: false, message: err.message });
    }

    const filename = `${report.number}.${ext}`;
    const headers = { 'content-type': mime, 'cache-control': 'no-store' };
    if (download) {
      headers['content-disposition'] = `attachment; filename="${encodeURIComponent(filename)}"`;
    }
    res.writeHead(200, headers);
    return res.end(content);
  }

  // ── полный экспорт данных (БТ-6, БП-11)
  if (req.method === 'GET' && url.pathname === '/api/data/export') {
    const text = store.exportText();
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="solostudio-${time.dayKey(Date.now())}.json"`
    });
    return res.end(text);
  }

  // ── импорт (БТ-6); перед импортом делается резервная копия (БП-12)
  if (req.method === 'POST' && url.pathname === '/api/data/import') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const info = store.importText(body.text, body.mode || 'replace');
      commands.bootstrap(store.state);
      audit.record(store.state, { action: 'data.import', entity: 'data', entityId: 'data', note: `режим: ${info.mode}` });
      store.saveNow();
      return json(res, 200, { ok: true, result: info, state: currentState() });
    } catch (err) {
      return json(res, 200, { ok: false, message: err.message });
    }
  }

  // ── перезагрузка плагинов без перезапуска приложения (БТ-7)
  if (req.method === 'POST' && url.pathname === '/api/plugins/reload') {
    plugins.loadAll();
    return json(res, 200, { ok: true, result: plugins.list(store.state), state: currentState() });
  }

  return json(res, 404, { ok: false, message: 'Неизвестный маршрут' });
}

const server = http.createServer((req, res) => {
  if (!hostAllowed(req)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Доступ только с локальной машины');
    return;
  }
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error('[api]', err);
      json(res, 500, { ok: false, message: err.message });
    });
    return;
  }
  serveStatic(res, url.pathname);
});

/**
 * Открыть браузер средствами системы. Команда может отсутствовать (Linux без
 * xdg-open, сервер без графики) — тогда spawn присылает ошибку СОБЫТИЕМ, уже
 * после возврата из try/catch, поэтому обработчик 'error' здесь обязателен:
 * без него приложение падало бы при живом и работающем сервере.
 */
function openBrowser(url) {
  const cmd = process.platform === 'win32'
    ? { file: 'cmd', args: ['/c', 'start', '', url] }
    : process.platform === 'darwin'
      ? { file: 'open', args: [url] }
      : { file: 'xdg-open', args: [url] };
  try {
    const child = spawn(cmd.file, cmd.args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {
      console.log(`  Браузер открыть не удалось — откройте вручную: ${url}`);
    });
    child.unref();
  } catch (_) {
    console.log(`  Браузер открыть не удалось — откройте вручную: ${url}`);
  }
}

/** Понятное сообщение вместо стека, когда порт уже занят. */
function explainListenError(err) {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Порт ${PORT} уже занят.`);
    console.error('  Возможно, SoloStudio уже запущен — откройте http://127.0.0.1:' + PORT);
    console.error('  Либо выберите другой порт:');
    console.error(process.platform === 'win32'
      ? '    set SOLOSTUDIO_PORT=4600 && node src\\server.js'
      : '    SOLOSTUDIO_PORT=4600 node src/server.js');
  } else if (err.code === 'EACCES') {
    console.error(`\n  Нет прав занять порт ${PORT}. Выберите порт больше 1024.`);
  } else {
    console.error('\n  Не удалось запустить сервер:', err.message);
  }
  process.exit(1);
}

function start() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    console.error(`SoloStudio нужен Node.js 18 или новее, а запущен ${process.version}.`);
    console.error('Обновите Node.js: https://nodejs.org');
    process.exit(1);
  }

  let loaded;
  try {
    loaded = store.load();
  } catch (err) {
    console.error('\n  Не удалось открыть файл данных:', DATA_FILE);
    console.error('  ' + err.message);
    console.error('  Если папка недоступна для записи, укажите другую:');
    console.error(process.platform === 'win32'
      ? '    set SOLOSTUDIO_DATA=%USERPROFILE%\\solostudio.json && node src\\server.js'
      : '    SOLOSTUDIO_DATA=~/solostudio.json node src/server.js');
    process.exit(1);
  }
  const boot = commands.bootstrap(store.state);
  if (boot.recovered) {
    console.log('[recovery] найден незакрытый интервал после аварийного завершения — ждём решения пользователя');
  }
  store.saveNow();
  store.startAutosave(15000);
  plugins.loadAll();

  server.listen(PORT, HOST, () => {
    const urlStr = `http://${HOST}:${PORT}`;
    console.log('');
    console.log('  SoloStudio');
    console.log('  ─────────────────────────────────────────────');
    console.log(`  Интерфейс:  ${urlStr}`);
    console.log(`  Данные:     ${DATA_FILE}`);
    console.log(`  Плагины:    ${PLUGIN_DIR} (${plugins.list().length} шт.)`);
    if (loaded.recoveredFromBackup) console.log(`  ВНИМАНИЕ:   данные подняты из резервной копии`);
    console.log('  Работает офлайн, данные никуда не отправляются.');
    console.log('  Остановить: Ctrl+C');
    console.log('');
    if (process.env.SOLOSTUDIO_OPEN === '1') openBrowser(urlStr);
  });

  server.on('error', explainListenError);
}

function shutdown() {
  try {
    store.saveNow();
    console.log('\n[store] данные сохранены. До встречи.');
  } catch (err) {
    console.error('[store] не удалось сохранить при выходе:', err.message);
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (require.main === module) start();

module.exports = { server, store, plugins, start };
