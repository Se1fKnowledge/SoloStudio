import type { ReactElement } from 'react';
import { TASK_STATUSES, TASK_STATUS_RU, type TaskStatus } from '../ipc-api';
import { Icon } from './Icon';

export function SearchField({
  label,
  value,
  onChange
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <label className="task-search" data-active={!!value.trim()}>
      <Icon name="search" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function StatusFilter({
  value,
  onChange
}: {
  value: TaskStatus | '';
  onChange: (status: TaskStatus | '') => void;
}): ReactElement {
  return (
    <select
      aria-label="Фильтр по статусу"
      data-active={!!value}
      value={value}
      onChange={(event) => onChange(event.target.value as TaskStatus | '')}
    >
      <option value="">все статусы</option>
      {TASK_STATUSES.map((status) => (
        <option key={status} value={status}>
          {TASK_STATUS_RU[status]}
        </option>
      ))}
    </select>
  );
}
