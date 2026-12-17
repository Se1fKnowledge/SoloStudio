import { eq } from 'drizzle-orm';
import { openDatabase } from '../db';
import { projects, tasks } from '../db/schema';
import { getSettings } from './settings';
import type { ResolvedRate, SessionRow, StartTimerInput } from '../../src/shared/ipc-api';

/** Одинаковый снимок для таймера, ручного ввода и смены привязки отрезка. */
export function sessionPricing(input: StartTimerInput | SessionRow) {
  const rate = resolveRate(input.taskId, input.projectId);
  return {
    rateMinorPerHour: rate.rateMinorPerHour,
    rateSource: rate.source,
    currency: rate.currency,
    isBillable: rate.source === 'fixed' ? rate.isBillable : input.isBillable ? 1 : 0
  };
}

/**
 * Какая ставка действует для задачи.
 *
 * Порядок: ставка проекта → ставка по умолчанию из настроек → ставки нет.
 * Результат записывается в рабочую сессию СНИМКОМ (БП1): потом тариф можно
 * менять, и это не должно переписывать стоимость уже сделанной работы.
 *
 * Фиксированная цена относится к задаче целиком. В отрезке сохраняется
 * только признак такого расчёта, а сумма попадает в сводку при завершении.
 */
export function resolveRateForTask(taskId: string | null): ResolvedRate {
  return resolveRate(taskId, null);
}

/**
 * Ставка для отрезка, привязанного к задаче или к проекту целиком.
 *
 * Задача важнее: у неё есть свой проект, и если пришли оба, проект из
 * аргумента не учитывается — иначе появилось бы два источника правды.
 */
export function resolveRate(taskId: string | null, projectId: string | null): ResolvedRate {
  const appSettings = getSettings();

  if (taskId === null && projectId !== null) {
    const db = openDatabase();
    const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!project) throw new Error('Проект не найден');

    if (project.rateMinorPerHour !== null) {
      return {
        rateMinorPerHour: project.rateMinorPerHour,
        source: 'project',
        currency: project.currency
      };
    }
    return appSettings.defaultRateMinorPerHour > 0
      ? {
          rateMinorPerHour: appSettings.defaultRateMinorPerHour,
          source: 'default',
          currency: project.currency
        }
      : { rateMinorPerHour: null, source: 'none', currency: project.currency };
  }

  if (taskId === null) {
    return appSettings.defaultRateMinorPerHour > 0
      ? {
          rateMinorPerHour: appSettings.defaultRateMinorPerHour,
          source: 'default',
          currency: appSettings.defaultCurrency
        }
      : { rateMinorPerHour: null, source: 'none', currency: appSettings.defaultCurrency };
  }

  const db = openDatabase();
  const task = db.select().from(tasks).where(eq(tasks.id, taskId)).get();
  if (!task) throw new Error('Задача не найдена');

  const project = db.select().from(projects).where(eq(projects.id, task.projectId)).get();
  if (!project) throw new Error('Проект задачи не найден');

  if (task.fixedPriceMinor !== null) {
    return {
      source: 'fixed',
      rateMinorPerHour: null,
      currency: project.currency,
      isBillable: task.isBillable
    };
  }

  if (project.rateMinorPerHour !== null) {
    return {
      rateMinorPerHour: project.rateMinorPerHour,
      source: 'project',
      currency: project.currency
    };
  }

  if (appSettings.defaultRateMinorPerHour > 0) {
    return {
      rateMinorPerHour: appSettings.defaultRateMinorPerHour,
      source: 'default',
      currency: project.currency
    };
  }

  return { rateMinorPerHour: null, source: 'none', currency: project.currency };
}
