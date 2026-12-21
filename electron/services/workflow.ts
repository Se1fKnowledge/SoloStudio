import { and, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../db';
import { projects, tasks, clients } from '../db/schema';
import { TASK_STATUSES, type ProjectBoard } from '../../src/shared/ipc-api';
import { laneKey, projectBoards } from '../../src/shared/boards';
import { newId } from './ids';

export function saveBoard(projectId: string, input: ProjectBoard): ProjectBoard {
  const db = openDatabase();
  return db.transaction((tx) => {
    const project = tx
      .select({ boards: projects.boards })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(
        and(eq(projects.id, projectId), isNull(projects.archivedAt), isNull(clients.archivedAt))
      )
      .get();
    if (!project) throw new Error('Нужен действующий проект.');
    const boards = projectBoards(project.boards);
    const current = boards.find((b) => b.id === input.id);
    if (input.id && !current) throw new Error('Доска не найдена в этом проекте.');
    const id = current?.id ?? newId('brd');
    const name = input.name.trim();
    if (!name || boards.some((b) => b.id !== id && b.name.toLowerCase() === name.toLowerCase()))
      throw new Error('Выберите уникальное название доски.');
    const lanes = input.lanes.map(({ id, name, status }) => ({ id, name: name.trim(), status }));
    validateBoard({ name, id, lanes });
    if (current) {
      const used = tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.projectId, projectId), eq(tasks.boardId, id)))
        .all();
      if (
        used.some((task) => !lanes.some((l) => l.id === laneKey(task) && l.status === task.status))
      )
        throw new Error(
          'В колонке остались задачи, в том числе архивные. Сначала перенесите их в другую колонку.'
        );
    }
    const next = { id, name, lanes };
    const updated = current ? boards.map((b) => (b.id === id ? next : b)) : [...boards, next];
    tx.update(projects).set({ boards: updated }).where(eq(projects.id, projectId)).run();
    return next;
  });
}

export function validateBoard({ name, id, lanes }: ProjectBoard) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof id !== 'string' ||
    !id ||
    !Array.isArray(lanes) ||
    lanes.some((l) => typeof l.id !== 'string' || typeof l.name !== 'string' || !l.name.trim())
  )
    throw new Error('Проверьте название и колонки доски.');
  const names = new Set(lanes.map((l) => l.name.toLowerCase()));
  if (
    names.size !== lanes.length ||
    names.has('') ||
    new Set(lanes.map((l) => l.id)).size !== lanes.length
  )
    throw new Error('Названия колонок должны быть заполнены и не повторяться.');
  for (const status of TASK_STATUSES) {
    if (!lanes.some((l) => l.id === status && l.status === status))
      throw new Error('Сохраните основные статусы доски.');
  }
  for (const lane of lanes) {
    if (
      !lane.id ||
      !TASK_STATUSES.includes(lane.status) ||
      (lane.id === 'done') !== (lane.status === 'done') ||
      (lane.name.toLowerCase() === 'готово') !== (lane.id === 'done')
    )
      throw new Error('Только системная колонка «Готово» может завершать задачи.');
  }
}
