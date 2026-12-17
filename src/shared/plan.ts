import type { PlanFilter, TaskRow } from './ipc-api';

/** Одинаковая выборка для видимых строк и перестановки их позиций в БД. */
export function matchesPlan(
  task: Pick<TaskRow, 'projectId' | 'status' | 'plannedFrom'>,
  filter: PlanFilter
): boolean {
  return (
    (filter.projectId === null || task.projectId === filter.projectId) &&
    (filter.includeDone || task.status !== 'done') &&
    (!filter.undatedOnly || task.plannedFrom === null)
  );
}
