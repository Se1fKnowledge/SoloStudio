'use strict';
// Формат хранения документирован и открыт (БП-11): один JSON-файл, читаемый
// любым инструментом, со всеми связями клиент -> проект -> задача -> интервал.

const SCHEMA_VERSION = 1;

function defaultSettings() {
  return {
    currency: 'RUB',
    defaultRateMinorPerHour: 150000, // 1 500,00 ₽/ч
    rounding: 'half-up',
    workdayStartHour: 10,
    workdayEndHour: 19,
    // БП-10: все напоминания уведомительные и отключаемые
    reminders: {
      enabled: true,
      idleTimerMinutes: 30,
      longTimerHours: 6,
      breakEveryMinutes: 90
    },
    // БП-9: плагин выключен, пока пользователь явно не выдал разрешения
    plugins: {}
  };
}

function defaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    app: 'SoloStudio',
    createdAt: Date.now(),
    settings: defaultSettings(),
    clients: [],
    projects: [],
    tasks: [],
    entries: [],
    plans: [],
    reports: [],
    activeTimer: null,
    recovery: null,
    audit: [],
    trash: []
  };
}

const COLLECTIONS = ['clients', 'projects', 'tasks', 'entries', 'plans', 'reports', 'audit', 'trash'];

/** Дополняет недостающие поля; точка расширения для будущих версий формата. */
function migrate(raw) {
  const state = Object.assign(defaultState(), raw || {});
  state.settings = Object.assign(defaultSettings(), raw && raw.settings);
  state.settings.reminders = Object.assign(
    defaultSettings().reminders,
    raw && raw.settings && raw.settings.reminders
  );
  state.settings.plugins = (raw && raw.settings && raw.settings.plugins) || {};
  for (const key of COLLECTIONS) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  state.schemaVersion = SCHEMA_VERSION;
  return state;
}

module.exports = { SCHEMA_VERSION, defaultState, defaultSettings, migrate, COLLECTIONS };
