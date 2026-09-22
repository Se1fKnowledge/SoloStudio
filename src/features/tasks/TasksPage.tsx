import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { formatMinutes } from '@shared/timer-math';
import { smallButton } from '@shared/ui/Field';
import {
  TASK_PRIORITY_RU,
  TASK_STATUS_RU,
  type BoardCard,
  type ProjectPickerRow
} from '@shared/ipc-api';
import { BoardPage } from '../board/BoardPage';
import { useBoard } from '../../store/board';
import { TagDots } from '../tags/TagPicker';
import { TaskForm } from '../catalog/forms';

type View = 'board' | 'list';

/**
 * Задачи: одни и те же задачи списком или доской.
 *
 * Оба вида берут данные из одного хранилища и одних фильтров: переключение
 * вида не должно менять состав задач на экране — меняется только то, как они
 * разложены.
 */
export function TasksPage(): ReactElement {
  const [view, setView] = useState<View>('board');

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-1 self-start rounded-lg border border-line bg-surface p-1">
        {(['board', 'list'] as const).map((value) => (
          <button
            key={value}
            onClick={() => setView(value)}
            className={`rounded px-3 py-1 text-xs ${
              view === value
                ? 'bg-accent/15 font-medium text-accent'
                : 'text-ink-2 hover:bg-surface-2'
            }`}
          >
            {value === 'board' ? 'Доска' : 'Список'}
          </button>
        ))}
      </div>

      {view === 'board' ? <BoardPage /> : <TaskList />}
    </div>
  );
}

/**
 * Список задач, сгруппированный по статусу.
 *
 * Фильтры те же, что у доски: они живут в общем хранилище, поэтому выбранный
 * проект не сбрасывается при переключении вида.
 */
function TaskList(): ReactElement {
  const { cards, filter, error, load, setFilter, dismissError } = useBoard();
  const [editing, setEditing] = useState<BoardCard | null>(null);
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);

  useEffect(() => {
    // Доска и список делят хранилище, но список могли открыть первым.
    void load();
    void api()
      .projects.listAll()
      .then(setProjects)
      .catch(() => setProjects([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = (['todo', 'doing', 'review', 'done'] as const).map((status) => ({
    status,
    rows: cards.filter((card) => card.status === status)
  }));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
      {error !== null && (
        <div className="flex items-start gap-3 rounded-app border border-line bg-danger/10 px-4 py-3 text-sm">
          <span className="flex-1 text-danger">{error}</span>
          <button className={smallButton} onClick={dismissError}>
            скрыть
          </button>
        </div>
      )}

      {/* Фильтры общие с доской: переключение вида не должно менять состав
          задач на экране. */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          className="w-64 rounded-lg border border-line bg-surface px-3 py-2 text-sm"
          value={filter.projectId ?? ''}
          onChange={(event) =>
            void setFilter({ projectId: event.target.value === '' ? null : event.target.value })
          }
        >
          <option value="">все проекты</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.clientName} · {project.name}
            </option>
          ))}
        </select>

        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input
            type="checkbox"
            checked={filter.billableOnly}
            onChange={(event) => void setFilter({ billableOnly: event.target.checked })}
          />
          только оплачиваемые
        </label>

        <span className="ml-auto text-sm text-ink-3">задач: {cards.length}</span>
      </div>

      {groups.map((group) => (
        <section key={group.status} className="rounded-app border border-line bg-surface">
          <header className="flex items-center gap-2 border-b border-line px-4 py-2">
            <span className="text-sm font-medium">{TASK_STATUS_RU[group.status]}</span>
            <span className="text-xs text-ink-3">{group.rows.length}</span>
          </header>

          {group.rows.length === 0 && (
            <p className="px-4 py-3 text-center text-xs text-ink-3">пусто</p>
          )}

          {group.rows.map((card) => (
            <button
              key={card.id}
              onClick={() => setEditing(card)}
              className="grid w-full grid-cols-[2.5fr_1.5fr_0.8fr_0.8fr_1fr] items-center gap-3 border-b border-line px-4 py-2 text-left last:border-b-0 hover:bg-surface-2"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <TagDots tags={card.tags} />
                <span className="truncate text-sm">{card.title}</span>
              </span>
              <span className="truncate text-xs text-ink-3">
                {card.clientName} · {card.projectName}
              </span>
              <span
                className={`text-xs ${card.priority === 'high' ? 'text-warn' : 'text-ink-3'}`}
              >
                {TASK_PRIORITY_RU[card.priority]}
              </span>
              <span className={`text-xs ${card.isBillable === 1 ? 'text-ok' : 'text-ink-3'}`}>
                {card.isBillable === 1 ? '₽' : '—'}
              </span>
              <span className="text-right font-mono text-sm">
                {card.loggedMinutes === 0 ? '—' : formatMinutes(card.loggedMinutes)}
                {card.estimateMinutes !== null && (
                  <span className="text-ink-3"> из {formatMinutes(card.estimateMinutes)}</span>
                )}
              </span>
            </button>
          ))}
        </section>
      ))}

      {editing !== null && (
        <TaskForm
          projectId={editing.projectId}
          initial={editing}
          onClose={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
