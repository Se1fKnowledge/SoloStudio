import { setTimeZone, validZone } from '../../src/shared/dates';
import { eq } from 'drizzle-orm';
import { openDatabase } from '../db';
import { settings } from '../db/schema';
import type { AppSettings } from '../../src/shared/ipc-api';

/**
 * Настройки приложения.
 *
 * Лежат в базе, а не в отдельном файле: так они переезжают вместе с данными
 * при переносе на другое устройство (БТ5) и не требуют отдельной
 * синхронизации. В таблице строки, наружу отдаются типизированной структурой.
 */

export const DEFAULT_SETTINGS: AppSettings = {
  /** Через сколько минут простоя вставать на паузу. 0 — не следить. */
  idlePauseMinutes: 10,
  /** Раз в сколько минут напоминать о перерыве. 0 — не напоминать. */
  breakEveryMinutes: 0,
  /** Сколько минут длится перерыв. */
  breakDurationMinutes: 10,
  /** Звук в начале и в конце перерыва. */
  breakSound: true,
  /** Ставка по умолчанию, когда у проекта она не задана, в копейках за час. */
  defaultRateMinorPerHour: 0,
  /** Валюта по умолчанию для новых проектов. */
  defaultCurrency: 'RUB',
  /** Шаг разметки сетки недели: получасовые деления читаются легче всего. */
  gridStepMinutes: 30,
  /** Четыре недели на таймлайне: месяц вперёд — привычный горизонт. */
  planWeeks: 4,
  /** Тема как в системе: светлая днём, тёмная ночью — если так настроена ОС. */
  theme: 'system',
  timeZone: 'system',
  wipLimit: 0
};

function parse<K extends keyof AppSettings>(key: K, raw: string): AppSettings[K] {
  if (key === 'timeZone' && !validZone(raw)) return DEFAULT_SETTINGS[key];
  const fallback = DEFAULT_SETTINGS[key];
  if (typeof fallback === 'boolean') return (raw === 'true') as AppSettings[K];
  if (typeof fallback === 'number') {
    const value = Number(raw);
    return (Number.isFinite(value) ? value : fallback) as AppSettings[K];
  }
  return raw as AppSettings[K];
}

export function getSettings(): AppSettings {
  const db = openDatabase();
  const rows = db.select().from(settings).all();
  const stored = new Map(rows.map((row) => [row.key, row.value]));

  const result = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
    const raw = stored.get(key);
    if (raw !== undefined) {
      // Приведение нужно, потому что ключи разного типа лежат в одной карте.
      (result[key] as AppSettings[typeof key]) = parse(key, raw);
    }
  }
  return result;
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const db = openDatabase();
  if (patch.timeZone !== undefined && !validZone(patch.timeZone))
    throw new Error('Неизвестный часовой пояс');
  if (patch.wipLimit !== undefined && (!Number.isSafeInteger(patch.wipLimit) || patch.wipLimit < 0))
    throw new Error('Лимит задач должен быть целым неотрицательным числом');
  const now = Date.now();

  db.transaction((tx) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      const stringValue = String(value);
      tx.insert(settings)
        .values({ key, value: stringValue, updatedAt: now })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: stringValue, updatedAt: now }
        })
        .run();
    }
  });

  const saved = getSettings();
  setTimeZone(saved.timeZone);
  return saved;
}

export function getSetting<K extends keyof AppSettings>(key: K): AppSettings[K] {
  const db = openDatabase();
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  return row === undefined ? DEFAULT_SETTINGS[key] : parse(key, row.value);
}
