import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import type { ProjectPickerRow, TaskPickerRow } from '@shared/ipc-api';

/** Куда отнести время: задача, проект целиком или никуда (БТ2.7). */
export interface Target {
  taskId: string | null;
  projectId: string | null;
}

export const NO_TARGET: Target = { taskId: null, projectId: null };

export interface TargetOptions {
  tasks: TaskPickerRow[];
  projects: ProjectPickerRow[];
}

/** Форма использует цену из того же списка, из которого выбирается задача. */
export function useTimeTargets(revision = 0) {
  const [options, setOptions] = useState<TargetOptions>({ tasks: [], projects: [] });
  useEffect(() => {
    let active = true;
    void Promise.all([api().tasks.listAll(), api().projects.listAll()])
      .then(([tasks, projects]) => {
        if (active) setOptions({ tasks, projects });
      })
      .catch(() => {
        if (active) setOptions({ tasks: [], projects: [] });
      });
    return () => {
      active = false;
    };
  }, [revision]);

  return options;
}

export function fixedTarget(options: TargetOptions, taskId: string | null) {
  const task = options.tasks.find((row) => row.id === taskId);
  return task?.fixedPriceMinor != null ? task : null;
}

/**
 * Выбор задачи или проекта одним списком.
 *
 * Проекты — заголовки групп, внутри каждой первым пунктом «весь проект».
 * Так видно, что время можно учитывать и на проект целиком, не заводя
 * задачу-пустышку.
 */
export function TargetPicker({
  value,
  options: { tasks, projects },
  onChange,
  className
}: {
  value: Target;
  options: TargetOptions;
  onChange: (target: Target) => void;
  className: string;
}): ReactElement {
  return (
    <select
      className={className}
      value={encodeTarget(value)}
      onChange={(event) => onChange(decodeTarget(event.target.value))}
    >
      <option value="">— без задачи —</option>
      {projects.map((project) => (
        <optgroup key={project.id} label={`${project.clientName} · ${project.name}`}>
          <option value={`project:${project.id}`}>весь проект</option>
          {tasks
            .filter((task) => task.projectId === project.id)
            .map((task) => (
              <option key={task.id} value={`task:${task.id}`}>
                {task.title}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

export function encodeTarget(target: Target): string {
  if (target.taskId !== null) return `task:${target.taskId}`;
  if (target.projectId !== null) return `project:${target.projectId}`;
  return '';
}

export function decodeTarget(value: string): Target {
  if (value.startsWith('task:')) return { taskId: value.slice(5), projectId: null };
  if (value.startsWith('project:')) return { taskId: null, projectId: value.slice(8) };
  return NO_TARGET;
}
