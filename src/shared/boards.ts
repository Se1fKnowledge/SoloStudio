import { TASK_STATUSES, TASK_STATUS_RU, type ProjectBoard, type TaskRow } from './ipc-api';

export function defaultBoard(): ProjectBoard {
  return {
    id: 'main',
    name: 'Основная',
    lanes: TASK_STATUSES.map((status) => ({ id: status, status, name: TASK_STATUS_RU[status] }))
  };
}

export function projectBoards(boards: ProjectBoard[] = []) {
  return boards.some((board) => board.id === 'main') ? boards : [defaultBoard(), ...boards];
}

export function laneKey(task: Pick<TaskRow, 'status' | 'laneId'>) {
  return task.laneId ?? task.status;
}

export function boardLane(boards: ProjectBoard[], boardId: string, laneId: string) {
  const lane = projectBoards(boards)
    .find((b) => b.id === boardId)
    ?.lanes.find((l) => l.id === laneId);
  if (!lane) throw new Error('Доска или колонка больше не существует. Обновите список задач.');
  return lane;
}
