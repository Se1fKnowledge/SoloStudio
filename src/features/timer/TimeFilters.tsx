import type { ReactElement } from 'react';
import type { SessionView } from '@shared/ipc-api';
import type { TargetOptions } from './TargetPicker';

export const allTime = { projectId: '', taskId: '' };
export type TimeFilter = typeof allTime;

export function matchesTime(row: SessionView, filter: TimeFilter): boolean {
  return (
    (!filter.projectId || (row.projectId ?? 'none') === filter.projectId) &&
    (!filter.taskId || (row.taskId ?? 'none') === filter.taskId)
  );
}

/** Условия отбора относятся только к журналу, назначение таймера не меняется. */
export function TimeFilters({
  options,
  filter,
  onChange
}: {
  options: TargetOptions;
  filter: TimeFilter;
  onChange: (value: TimeFilter) => void;
}): ReactElement {
  const { projectId, taskId } = filter;
  const tasks = options.tasks.filter((task) => !projectId || task.projectId === projectId);
  return (
    <div className="task-filters time-filters">
      <select
        aria-label="Проект в учёте времени"
        value={projectId}
        data-active={!!projectId}
        onChange={(event) => onChange({ projectId: event.target.value, taskId: '' })}
      >
        <option value="">все проекты</option>
        <option value="none">вне проектов</option>
        {options.projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.clientName} · {project.name}
          </option>
        ))}
      </select>
      {projectId !== 'none' && (
        <select
          aria-label="Задача в учёте времени"
          value={taskId}
          data-active={!!taskId}
          onChange={(event) => onChange({ ...filter, taskId: event.target.value })}
        >
          <option value="">все задачи</option>
          <option value="none">без задачи</option>
          {tasks.map((task) => (
            <option key={task.id} value={task.id}>
              {projectId ? task.title : `${task.title} · ${task.projectName} · ${task.clientName}`}
            </option>
          ))}
        </select>
      )}
      {(projectId || taskId) && (
        <button className="text-accent" onClick={() => onChange(allTime)}>
          Сбросить
        </button>
      )}
    </div>
  );
}
