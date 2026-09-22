import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react';
import { api } from '@/api';
import { formatMinutes } from '@shared/timer-math';
import { smallButton, plainButton, inputClass } from '@shared/ui/Field';
import {
  TASK_PRIORITY_RU,
  TASK_STATUSES,
  TASK_STATUS_RU,
  type BoardCard,
  type ProjectPickerRow,
  type TagRow,
  type TaskStatus
} from '@shared/ipc-api';
import { useBoard } from '../../store/board';
import { TagDots, TagPicker } from '../tags/TagPicker';
import { TaskForm } from '../catalog/forms';

/** Сколько точек указатель должен пройти, чтобы это считалось переносом. */
const DRAG_THRESHOLD = 4;

/**
 * Канбан-доска (БТ1.12).
 *
 * Колонки — статусы задачи, карточки переносятся указателем. Порядок внутри
 * колонки хранится в базе, а не выводится из даты создания: доска нужна,
 * чтобы расставлять работу по своему усмотрению, и «сначала вот это» должно
 * пережить перезапуск.
 */
export function BoardPage({ lockedProjectId }: { lockedProjectId?: string } = {}): ReactElement {
  const { cards, filter, busy, error, load, setFilter, move, setBillable, dismissError } =
    useBoard();

  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);
  const [tags, setTags] = useState<TagRow[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<BoardCard | null>(null);
  const [tagsFor, setTagsFor] = useState<BoardCard | null>(null);
  const [adding, setAdding] = useState<{ status: TaskStatus; title: string } | null>(null);

  const columns = useRef(new Map<TaskStatus, HTMLElement>());

  useEffect(() => {
    // Внутри карточки проекта показываем только его задачи, и выбор проекта
    // там ни к чему: он уже сделан. Фильтр ставим до загрузки, иначе первый
    // ответ пришёл бы со всеми проектами и экран моргнул бы чужими строками.
    void (async () => {
      if (lockedProjectId !== undefined) await setFilter({ projectId: lockedProjectId });
      await load();
    })();
    void Promise.all([api().projects.listAll(), api().tags.list()])
      .then(([projectRows, tagRows]) => {
        setProjects(projectRows);
        setTags(tagRows);
      })
      .catch(() => {
        setProjects([]);
        setTags([]);
      });
    // Один раз при появлении экрана: дальше список обновляют сами операции.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Куда опустить карточку: колонка под указателем и место в ней. */
  function dropTarget(clientX: number, clientY: number, fallback: TaskStatus): Drop {
    let status = fallback;
    for (const [key, column] of columns.current) {
      const rect = column.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right) status = key;
    }

    const column = columns.current.get(status);
    if (column === undefined) return { status, index: 0 };

    // Место определяем по серединам карточек: выше середины — вставляем
    // перед карточкой, ниже — после неё.
    const cardsInColumn = Array.from(column.querySelectorAll('[data-card]'));
    let index = cardsInColumn.length;
    for (const [position, element] of cardsInColumn.entries()) {
      const rect = element.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        index = position;
        break;
      }
    }
    return { status, index };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>): void {
    if (drag === null) return;
    const moved = Math.abs(event.clientX - drag.originX) + Math.abs(event.clientY - drag.originY);
    setDrag({
      ...drag,
      moved,
      x: event.clientX,
      y: event.clientY,
      drop: dropTarget(event.clientX, event.clientY, drag.card.status)
    });
  }

  function onPointerUp(): void {
    if (drag === null) return;
    const finished = drag;
    setDrag(null);

    // Короткое нажатие — это открытие задачи, а не перенос.
    if (finished.moved < DRAG_THRESHOLD) {
      setEditing(finished.card);
      return;
    }

    const { status, index } = finished.drop;
    const sameColumn = status === finished.card.status;
    const wasAt = byStatus(cards, status).findIndex((card) => card.id === finished.card.id);
    // Место, посчитанное по серединам карточек, учитывает и саму
    // перетаскиваемую карточку: при переносе вниз внутри своей колонки его
    // нужно сдвинуть на единицу назад.
    const target = sameColumn && wasAt !== -1 && index > wasAt ? index - 1 : index;

    if (sameColumn && target === wasAt) return;
    void move(finished.card.id, status, target);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4" onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
      {error !== null && (
        <div className="flex items-start gap-3 rounded-app border border-line bg-danger/10 px-4 py-3 text-sm">
          <span className="flex-1 text-danger">{error}</span>
          <button className={smallButton} onClick={dismissError}>
            скрыть
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {lockedProjectId === undefined && (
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
        )}

        <select
          className="w-44 rounded-lg border border-line bg-surface px-3 py-2 text-sm"
          value={filter.tagId ?? ''}
          onChange={(event) =>
            void setFilter({ tagId: event.target.value === '' ? null : event.target.value })
          }
        >
          <option value="">все теги</option>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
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

        <span className="ml-auto text-sm text-ink-3">
          задач на доске: {cards.length}
          {cards.length > 0 && ` · учтено ${formatMinutes(totalLogged(cards))}`}
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-4 gap-3">
        {TASK_STATUSES.map((status) => {
          const column = byStatus(cards, status);
          const dropHere = drag !== null && drag.moved >= DRAG_THRESHOLD && drag.drop.status === status;

          return (
            <section
              key={status}
              ref={(element) => {
                if (element === null) columns.current.delete(status);
                else columns.current.set(status, element);
              }}
              className={`flex min-h-0 flex-col rounded-app border bg-surface ${
                dropHere ? 'border-accent' : 'border-line'
              }`}
            >
              <header className="flex items-center gap-2 border-b border-line px-3 py-2">
                <span className="text-sm font-medium">{TASK_STATUS_RU[status]}</span>
                <span className="text-xs text-ink-3">{column.length}</span>
              </header>

              <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
                {column.map((card, index) => (
                  <div key={card.id}>
                    {dropHere && drag?.drop.index === index && <DropLine />}
                    <Card
                      card={card}
                      dragging={drag?.card.id === card.id && drag.moved >= DRAG_THRESHOLD}
                      onGrab={(event) => {
                        if (event.button !== 0) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDrag({
                          card,
                          originX: event.clientX,
                          originY: event.clientY,
                          x: event.clientX,
                          y: event.clientY,
                          moved: 0,
                          drop: { status: card.status, index }
                        });
                      }}
                      onPointerMove={onPointerMove}
                      onPointerUp={onPointerUp}
                      onToggleBillable={() => void setBillable(card.id, card.isBillable !== 1)}
                      onTags={() => setTagsFor(card)}
                    />
                  </div>
                ))}
                {dropHere && drag !== null && drag.drop.index >= column.length && <DropLine />}

                {column.length === 0 && !dropHere && (
                  <p className="px-1 py-6 text-center text-xs text-ink-3">пусто</p>
                )}

                {adding?.status === status ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const title = adding.title.trim();
                      // Проект берём до асинхронной части: внутри замыкания
                      // проверка на null уже не сужает тип, да и фильтр к тому
                      // моменту мог смениться.
                      const projectId = filter.projectId;
                      if (title === '' || projectId === null) return;
                      void (async () => {
                        await api().tasks.create({
                          projectId,
                          title,
                          description: '',
                          status,
                          priority: 'normal',
                          isBillable: true,
                          estimateMinutes: null,
                          fixedPrice: '',
                          plannedFrom: null,
                          plannedTo: null
                        });
                        setAdding(null);
                        await load();
                      })();
                    }}
                  >
                    <input
                      autoFocus
                      className={inputClass}
                      placeholder="название задачи"
                      value={adding.title}
                      onChange={(event) => setAdding({ status, title: event.target.value })}
                      onBlur={() => setAdding(null)}
                    />
                  </form>
                ) : (
                  filter.projectId !== null && (
                    <button
                      className="w-full rounded-lg border border-dashed border-line px-2 py-1.5 text-xs text-ink-3 hover:bg-surface-2"
                      onClick={() => setAdding({ status, title: '' })}
                    >
                      + задача
                    </button>
                  )
                )}
              </div>
            </section>
          );
        })}
      </div>

      {filter.projectId === null && (
        <p className="text-xs text-ink-3">
          Чтобы добавлять задачи прямо с доски, выберите проект: новая задача должна знать, к
          какому проекту относится.
        </p>
      )}

      {/* Карточка под указателем: показывает, что именно переносится. */}
      {drag !== null && drag.moved >= DRAG_THRESHOLD && (
        <div
          className="pointer-events-none fixed z-50 w-56 rounded-lg border border-accent bg-surface px-2 py-1.5 text-xs shadow-lg"
          style={{ left: drag.x + 8, top: drag.y + 8 }}
        >
          {drag.card.title}
        </div>
      )}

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

      {tagsFor !== null && <TagsDialog card={tagsFor} onClose={() => setTagsFor(null)} />}

      {busy && <span className="sr-only">идёт обновление</span>}
    </div>
  );
}

interface Drop {
  status: TaskStatus;
  index: number;
}

interface Drag {
  card: BoardCard;
  originX: number;
  originY: number;
  x: number;
  y: number;
  moved: number;
  drop: Drop;
}

function byStatus(cards: BoardCard[], status: TaskStatus): BoardCard[] {
  return cards.filter((card) => card.status === status);
}

function totalLogged(cards: BoardCard[]): number {
  return cards.reduce((sum, card) => sum + card.loggedMinutes, 0);
}

function DropLine(): ReactElement {
  return <div className="my-1 h-0.5 rounded bg-accent" />;
}

function Card({
  card,
  dragging,
  onGrab,
  onPointerMove,
  onPointerUp,
  onToggleBillable,
  onTags
}: {
  card: BoardCard;
  dragging: boolean;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onToggleBillable: () => void;
  onTags: () => void;
}): ReactElement {
  const over =
    card.estimateMinutes !== null &&
    card.estimateMinutes > 0 &&
    card.loggedMinutes > card.estimateMinutes;

  return (
    <div
      data-card={card.id}
      onPointerDown={onGrab}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className={`cursor-grab rounded-lg border border-line bg-surface-2 px-2.5 py-2 ${
        dragging ? 'opacity-40' : 'hover:border-accent/50'
      }`}
    >
      <div className="flex items-start gap-1.5">
        <TagDots tags={card.tags} />
        <span className="min-w-0 flex-1 text-sm font-medium leading-tight">{card.title}</span>
      </div>

      <div className="mt-1 truncate text-[11px] text-ink-3">
        {card.clientName} · {card.projectName}
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-3">
        {card.priority !== 'normal' && (
          <span className={card.priority === 'high' ? 'text-warn' : ''}>
            {TASK_PRIORITY_RU[card.priority]}
          </span>
        )}

        {card.loggedMinutes > 0 && (
          <span className={over ? 'text-warn' : ''}>
            {formatMinutes(card.loggedMinutes)}
            {card.estimateMinutes !== null && ` из ${formatMinutes(card.estimateMinutes)}`}
          </span>
        )}
        {card.loggedMinutes === 0 && card.estimateMinutes !== null && (
          <span>оценка {formatMinutes(card.estimateMinutes)}</span>
        )}

        <button
          // Нажатие не должно превращаться в перенос карточки.
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onToggleBillable}
          className={`rounded px-1.5 py-0.5 ${
            card.isBillable === 1 ? 'bg-ok/15 text-ok' : 'bg-surface text-ink-3'
          }`}
          title="Оплачиваемая ли работа"
        >
          {card.isBillable === 1 ? '₽ оплачивается' : '₽ нет'}
        </button>

        <button
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onTags}
          className="rounded px-1.5 py-0.5 hover:bg-surface"
          title="Теги задачи"
        >
          теги
        </button>
      </div>
    </div>
  );
}

/** Теги задачи отдельным окошком: на карточке для них нет места. */
function TagsDialog({ card, onClose }: { card: BoardCard; onClose: () => void }): ReactElement {
  const { setTags } = useBoard();
  const [selected, setSelected] = useState<string[]>(card.tags.map((tag) => tag.id));

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6">
      <div className="w-full max-w-md rounded-app border border-line bg-surface p-5">
        <h2 className="mb-1 text-sm font-medium">Теги задачи</h2>
        <p className="mb-4 text-xs text-ink-3">{card.title}</p>

        <TagPicker selected={selected} onChange={setSelected} />

        <div className="mt-4 flex justify-end gap-2">
          <button className={smallButton} onClick={onClose}>
            Отмена
          </button>
          <button
            className={plainButton}
            onClick={() => {
              void (async () => {
                await setTags(card.id, selected);
                onClose();
              })();
            }}
          >
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}
