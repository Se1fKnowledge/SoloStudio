'use strict';
// Хранилище: один JSON-файл на диске пользователя.
// БП-1: никаких сетевых обращений — модуль работает только с локальной ФС.
// БП-2: запись атомарная (tmp + rename), перед перезаписью сохраняется .bak.

const fs = require('node:fs');
const path = require('node:path');
const { defaultState, migrate } = require('./schema');

class Store {
  constructor(file) {
    this.file = file;
    this.state = defaultState();
    this.dirty = false;
    this.lastSavedAt = 0;
    this.autosaveTimer = null;
  }

  load() {
    if (!fs.existsSync(this.file)) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      this.state = defaultState();
      this.saveNow();
      return { created: true };
    }
    const text = fs.readFileSync(this.file, 'utf8');
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      // Файл повреждён — не затираем его, поднимаемся из .bak (БП-2, БП-12).
      const bak = this.file + '.bak';
      if (fs.existsSync(bak)) {
        raw = JSON.parse(fs.readFileSync(bak, 'utf8'));
        const broken = `${this.file}.broken-${Date.now()}`;
        fs.copyFileSync(this.file, broken);
        this.state = migrate(raw);
        this.saveNow();
        return { created: false, recoveredFromBackup: true, brokenCopy: broken };
      }
      throw new Error(`Файл данных повреждён и резервной копии нет: ${this.file}`);
    }
    this.state = migrate(raw);
    return { created: false };
  }

  markDirty() {
    this.dirty = true;
  }

  saveNow() {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    const text = JSON.stringify(this.state, null, 2);
    fs.writeFileSync(tmp, text, 'utf8');
    if (fs.existsSync(this.file)) {
      try {
        fs.copyFileSync(this.file, this.file + '.bak');
      } catch (_) {
        /* резервная копия — best effort, не блокирует сохранение */
      }
    }
    fs.renameSync(tmp, this.file);
    this.dirty = false;
    this.lastSavedAt = Date.now();
    return this.lastSavedAt;
  }

  /**
   * БП-2: активный интервал попадает на диск не реже раза в intervalMs
   * (по умолчанию 15 с при требовании «не реже 30 с»).
   */
  startAutosave(intervalMs = 15000) {
    this.stopAutosave();
    this.autosaveTimer = setInterval(() => {
      if (this.dirty || this.state.activeTimer) {
        if (this.state.activeTimer) this.state.activeTimer.heartbeatAt = Date.now();
        try {
          this.saveNow();
        } catch (err) {
          console.error('[store] автосохранение не удалось:', err.message);
        }
      }
    }, intervalMs);
    if (this.autosaveTimer.unref) this.autosaveTimer.unref();
  }

  stopAutosave() {
    if (this.autosaveTimer) clearInterval(this.autosaveTimer);
    this.autosaveTimer = null;
  }

  /** Полный экспорт (БТ-6, БП-11) — тот же открытый формат, что и на диске. */
  exportText() {
    return JSON.stringify(this.state, null, 2);
  }

  /** Импорт с обязательной резервной копией текущих данных (БП-12). */
  importText(text, mode = 'replace') {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object') throw new Error('Файл импорта пуст или не является JSON-объектом');
    if (raw.app && raw.app !== 'SoloStudio') throw new Error('Это файл другого приложения');
    const backup = `${this.file}.before-import-${Date.now()}`;
    fs.writeFileSync(backup, this.exportText(), 'utf8');

    if (mode === 'replace') {
      this.state = migrate(raw);
    } else if (mode === 'merge') {
      const incoming = migrate(raw);
      const merged = this.state;
      for (const key of ['clients', 'projects', 'tasks', 'entries', 'plans', 'reports', 'audit', 'trash']) {
        const seen = new Set(merged[key].map((x) => x.id));
        for (const item of incoming[key]) {
          if (!seen.has(item.id)) merged[key].push(item);
        }
      }
      this.state = merged;
    } else {
      throw new Error('Неизвестный режим импорта: ' + mode);
    }
    this.saveNow();
    return { backup, mode };
  }
}

module.exports = { Store };
