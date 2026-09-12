'use strict';
// Механизм расширений (БТ-7).
// БП-9. Плагин:
//   * исполняется в изолированном контексте node:vm — без fs, net, process, require;
//   * получает только копию данных (JSON-снимок), записи в первичный журнал нет;
//   * выключен, пока пользователь явно не выдал разрешения;
//   * при сбое или зависании отключается, ядро продолжает работу.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const money = require('./money');
const time = require('./time');
const { escapeHtml, statusRu } = require('./reports');

const PERMISSIONS = {
  'reports:read': 'Чтение выданного отчёта (строки, время, суммы)',
  'stats:read': 'Чтение агрегированной статистики по времени',
  'settings:read': 'Чтение валюты и правила округления'
};

const LOAD_TIMEOUT_MS = 1000;
const RENDER_TIMEOUT_MS = 2000;

class PluginHost {
  constructor(dir, logger = console) {
    this.dir = dir;
    this.logger = logger;
    this.plugins = new Map();
  }

  loadAll() {
    this.plugins.clear();
    if (!fs.existsSync(this.dir)) return [];
    for (const name of fs.readdirSync(this.dir)) {
      let target = null;
      try {
        // Битая символическая ссылка или файл без прав не должны мешать запуску
        const nested = path.join(this.dir, name, 'plugin.js');
        const flat = path.join(this.dir, name);
        if (fs.existsSync(nested)) target = nested;
        else if (flat.endsWith('.js') && fs.statSync(flat).isFile()) target = flat;
      } catch (err) {
        this.logger.error(`[plugins] ${name}: пропущен — ${err.message}`);
        continue;
      }
      if (!target) continue;
      this.loadOne(target, name);
    }
    return this.list();
  }

  loadOne(file, folder) {
    const record = {
      id: folder.replace(/\.js$/, ''),
      name: folder,
      version: '0.0.0',
      description: '',
      author: '',
      permissions: [],
      exporters: [],
      status: 'failed',
      error: null,
      file
    };
    try {
      const code = fs.readFileSync(file, 'utf8');
      const sandbox = this._makeSandbox();
      const context = vm.createContext(sandbox);
      const script = new vm.Script(`(function(module, exports, solo){${code}\n})(module, module.exports, solo);`, {
        filename: file
      });
      script.runInContext(context, { timeout: LOAD_TIMEOUT_MS });
      const manifest = sandbox.module.exports || {};
      if (!manifest.id) throw new Error('в манифесте нет поля id');
      if (!Array.isArray(manifest.exporters) || manifest.exporters.length === 0) {
        throw new Error('плагин не объявил ни одного экспортера');
      }
      for (const perm of manifest.permissions || []) {
        if (!PERMISSIONS[perm]) throw new Error('неизвестное разрешение: ' + perm);
      }
      record.id = manifest.id;
      record.name = manifest.name || manifest.id;
      record.version = manifest.version || '0.0.0';
      record.description = manifest.description || '';
      record.author = manifest.author || '';
      record.permissions = manifest.permissions || [];
      record.exporters = manifest.exporters.map((e) => ({
        id: e.id,
        title: e.title || e.id,
        extension: (e.extension || 'txt').replace(/^\./, ''),
        mime: e.mime || 'text/plain; charset=utf-8'
      }));
      record._context = context;
      record._manifest = manifest;
      record.status = 'loaded';
    } catch (err) {
      record.error = err.message;
      this.logger.error(`[plugins] ${folder}: не загружен — ${err.message}`);
    }
    this.plugins.set(record.id, record);
    return record;
  }

  /** Контекст плагина: ни fs, ни net, ни process, ни require. */
  _makeSandbox() {
    const moduleObj = { exports: {} };
    const solo = {
      format: {
        money: (minor, code) => money.formatMinor(minor, code),
        minutes: (m) => time.formatMinutes(m),
        clock: (ms) => time.formatClock(ms),
        day: (ms) => time.dayKey(ms),
        status: (s) => statusRu(s)
      },
      escapeHtml,
      version: 1
    };
    return {
      module: moduleObj,
      exports: moduleObj.exports,
      solo,
      JSON,
      Math,
      Date,
      String,
      Number,
      Boolean,
      Array,
      Object,
      Map,
      Set,
      Intl,
      console: {
        log: (...a) => this.logger.log('[plugin]', ...a),
        error: (...a) => this.logger.error('[plugin]', ...a)
      }
    };
  }

  get(id) {
    return this.plugins.get(id) || null;
  }

  list(state = null) {
    return [...this.plugins.values()].map((p) => {
      const grant = state ? state.settings.plugins[p.id] : null;
      return {
        id: p.id,
        name: p.name,
        version: p.version,
        description: p.description,
        author: p.author,
        permissions: p.permissions.map((code) => ({ code, description: PERMISSIONS[code] })),
        exporters: p.exporters,
        status: p.status,
        error: p.error,
        enabled: !!(grant && grant.enabled) && p.status === 'loaded',
        grantedAt: grant ? grant.grantedAt : null
      };
    });
  }

  /** Экспортеры, доступные пользователю: встроенный + включённые плагины. */
  availableExporters(state) {
    const out = [
      {
        pluginId: 'core',
        pluginName: 'SoloStudio (встроенный)',
        id: 'html',
        title: 'HTML для печати / PDF',
        extension: 'html',
        mime: 'text/html; charset=utf-8'
      }
    ];
    for (const p of this.plugins.values()) {
      const grant = state.settings.plugins[p.id];
      if (p.status !== 'loaded' || !grant || !grant.enabled) continue;
      for (const e of p.exporters) {
        out.push({ pluginId: p.id, pluginName: p.name, id: e.id, title: e.title, extension: e.extension, mime: e.mime });
      }
    }
    return out;
  }

  /**
   * Запуск экспортера плагина. Данные передаются JSON-снимком (плагин не может
   * дотянуться до живого состояния), выполнение ограничено по времени.
   */
  render({ state, pluginId, exporterId, report, onFailure }) {
    const plugin = this.get(pluginId);
    if (!plugin) throw new Error('Плагин не найден: ' + pluginId);
    if (plugin.status !== 'loaded') throw new Error('Плагин не загружен: ' + plugin.error);
    const grant = state.settings.plugins[plugin.id];
    if (!grant || !grant.enabled) throw new Error('Плагин выключен — включите его и выдайте разрешения');

    const exporter = (plugin._manifest.exporters || []).find((e) => e.id === exporterId);
    if (!exporter || typeof exporter.render !== 'function') throw new Error('Экспортер не найден: ' + exporterId);

    // Данные строго по выданным разрешениям (БП-9), только копия (БП-6/БП-9).
    const view = {};
    if (grant.grantedPermissions.includes('reports:read')) view.report = JSON.parse(JSON.stringify(report));
    if (grant.grantedPermissions.includes('settings:read')) {
      view.settings = { currency: state.settings.currency, roundingRule: money.ROUNDING_RULE };
    }

    const ctx = plugin._context;
    ctx.__view = view;
    ctx.__render = exporter.render;
    ctx.__result = null;
    try {
      const script = new vm.Script('__result = __render(__view);', { filename: `${plugin.id}:${exporterId}` });
      script.runInContext(ctx, { timeout: RENDER_TIMEOUT_MS });
      const result = ctx.__result;
      if (typeof result !== 'string') throw new Error('экспортер вернул не строку');
      return result;
    } catch (err) {
      // Сбой плагина не роняет ядро: плагин отключается, приложение работает дальше.
      plugin.status = 'failed';
      plugin.error = err.message;
      if (state.settings.plugins[plugin.id]) state.settings.plugins[plugin.id].enabled = false;
      if (onFailure) onFailure(plugin, err);
      throw new Error(`Плагин «${plugin.name}» отключён после сбоя: ${err.message}`);
    } finally {
      ctx.__view = null;
      ctx.__render = null;
      ctx.__result = null;
    }
  }
}

module.exports = { PluginHost, PERMISSIONS };
