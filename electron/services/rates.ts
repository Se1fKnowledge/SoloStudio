import { eq } from 'drizzle-orm';
import { openDatabase } from '../db';
import { projects, tasks } from '../db/schema';
import { getSettings } from './settings';
import type { ResolvedRate } from '../../src/shared/ipc-api';

/**
 * Какая ставка действует для задачи.
 *
 * Порядок: ставка проекта → ставка по умолчанию из настроек → ставки нет.
 * Результат записывается в рабочую сессию СНИМКОМ (БП1): потом тариф можно
 * менять, и это не должно переписывать стоимость уже сделанной работы.
 *
 * Фиксированная цена задачи здесь намеренно не участвует. Она относится к
 * задаче целиком, а сессий по задаче может быть несколько — если подставлять
 * её в каждую, стоимость умножится на число заходов. Фиксированные суммы
 * сводятся на уровне проекта, это M6 и M7.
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
