import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import type { ProjectPickerRow, TaskPickerRow } from '@shared/ipc-api';

/** Куда отнести время: задача, проект целиком или никуда (БТ2.7). */
export interface Target {
  taskId: string | null;
  projectId: string | null;
}

export const NO_TARGET: Target = { taskId: null, projectId: null };

/**
 * Выбор задачи или проекта одним списком.
 *
 * Проекты — заголовки групп, внутри каждой первым пунктом «весь проект».
 * Так видно, что время можно учитывать и на проект целиком, не заводя
 * задачу-пустышку.
 */
export function TargetPicker({
  value,
  onChange,
  className
}: {
  value: Target;
  onChange: (target: Target) => void;
  className: string;
}): ReactElement {
  const [tasks, setTasks] = useState<TaskPickerRow[]>([]);
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);

  useEffect(() => {
    void Promise.all([api().tasks.listAll(), api().projects.listAll()])
      .then(([taskRows, projectRows]) => {
        setTasks(taskRows);
        setProjects(projectRows);
      })
      .catch(() => {
        setTasks([]);
        setProjects([]);
      });
  }, []);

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
