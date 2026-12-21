import {
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react';
import { defaultBoard, laneKey, projectBoards } from '@shared/boards';
import { BoardEditor } from './BoardEditor';
import { api } from '@/api';
import { formatMinutes } from '@shared/timer-math';
import { formatMinor } from '@shared/money';
import { smallButton } from '@shared/ui/Field';
import { SearchField, StatusFilter } from '@shared/ui/Filters';
import { createScreenState } from '../../store/screenState';
import {
  TASK_PRIORITY_RU,
  type ProjectBoard,
  type BoardCard,
  type BoardFilter,
  type ProjectPickerRow,
  type TagRow,
  type TaskStatus
} from '@shared/ipc-api';
import { useBoard } from '../../store/board';
import { TagBadge, TagDots } from '../tags/TagPicker';
import { useTimer } from '../../store/timer';
import { Icon } from '@shared/ui/Icon';
import { TaskForm } from '../catalog/forms';

/** Сколько точек указатель должен пройти, чтобы это считалось переносом. */
const DRAG_THRESHOLD = 4;
type View = 'board' | 'list';
const useView = createScreenState<View>('board');
const useBoardId = createScreenState('main');
interface TaskFilters extends BoardFilter {
  query: string;
  status: TaskStatus | '';
}
const defaults: TaskFilters = {
  projectId: null,
  tagId: null,
  billableOnly: false,
  query: '',
  status: ''
};
const useTaskFilters = createScreenState(defaults);

/**
 * Канбан-доска (БТ1.12).
 *
 * Колонки — статусы задачи, карточки переносятся указателем. Порядок внутри
 * колонки хранится в базе, а не выводится из даты создания: доска нужна,
 * чтобы расставлять работу по своему усмотрению, и «сначала вот это» должно
 * пережить перезапуск.
 */
export function BoardPage({
  lockedProjectId,
  lockedView = 'board'
}: { lockedProjectId?: string; lockedView?: View } = {}): ReactElement {
  const {
    cards: all,
    busy,
    error,
    load,
    move,
    setBillable,
    dismissError
  } = useBoard(lockedProjectId);
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);
  const [tags, setTags] = useState<TagRow[]>([]);
  const [problem, setProblem] = useState('');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<BoardCard | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [editor, setEditor] = useState<ProjectBoard | null>();
  const [globalView, setView] = useView();
  const view = lockedProjectId ? lockedView : globalView;
  const [selection, select] = useTaskFilters(lockedProjectId ? lockedProjectId + view : view);
  const filter = {
    ...selection,
    tagId:
      selection.tagId && tags.some((tag) => tag.id === selection.tagId) ? selection.tagId : null,
    projectId:
      selection.projectId && projects.some((p) => p.id === selection.projectId)
        ? selection.projectId
        : null
  };
  const { query, status: statusFilter } = filter;
  const wipLimit = useTimer((state) => state.settings?.wipLimit ?? 0);
  const boardViewport = useRef<HTMLDivElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const workspaceId = useId();
  const panelId = workspaceId + '-panel';
  const columns = useRef(new Map<string, HTMLElement>());
  const selectedProject = projects.find((row) => row.id === (lockedProjectId ?? filter.projectId));
  const [boardId, selectBoard] = useBoardId(selectedProject?.id ?? 'all');
  const boards = projectBoards(selectedProject?.boards);
  const board = selectedProject
    ? (boards.find((b) => b.id === boardId) ?? boards[0]!)
    : defaultBoard();
  const displayedBoard = selectedProject ? board.id : null;
  useEffect(() => {
    tabList.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [displayedBoard, selectedProject?.id]);
  function activateBoard(id: string) {
    if (board.id === id) return;
    selectBoard(id);
    select({ ...defaults, projectId: filter.projectId });
  }
  const keyOf = (card: BoardCard) => (selectedProject ? laneKey(card) : card.status);
  const addingLane = board.lanes.find((l) => l.id === adding);
  function openBoard(project: string, next: ProjectBoard) {
    setEditor(undefined);
    selectBoard(next.id, project);
    setProjects((rows) =>
      rows.map((p) =>
        p.id === project
          ? {
              ...p,
              boards: projectBoards(p.boards).some((b) => b.id === next.id)
                ? projectBoards(p.boards).map((b) => (b.id === next.id ? next : b))
                : [...projectBoards(p.boards), next]
            }
          : p
      )
    );
    if (!lockedProjectId) select({ ...defaults, projectId: project });
    else select(defaults);
    loadOptions();
    void load();
  }

  const search = query.trim().toLocaleLowerCase();
  const scope = selectedProject
    ? all.filter((card) => card.projectId === selectedProject.id && card.boardId === board.id)
    : all;
  const cards = scope.filter(
    (card) =>
      (!statusFilter || card.status === statusFilter) &&
      (!filter.tagId || card.tags.some((tag) => tag.id === filter.tagId)) &&
      (!filter.billableOnly || card.isBillable === 1) &&
      [
        card.title,
        card.projectName,
        card.clientName,
        card.description,
        ...card.tags.map((t) => t.name)
      ].some((value) => value.toLocaleLowerCase().includes(search))
  );
  const inProgress = scope.filter((card) => card.status === 'doing').length;
  const filtered = !!(
    search ||
    statusFilter ||
    filter.tagId ||
    filter.billableOnly ||
    (!lockedProjectId && filter.projectId)
  );

  function loadOptions(): void {
    void Promise.all([api().projects.listAll(), api().tags.list('task')])
      .then(([rows, tagRows]) => {
        setProjects(rows);
        setTags(tagRows);
        setProblem('');
      })
      .catch(() => setProblem('Не удалось загрузить проекты и теги.'));
  }

  useEffect(() => {
    void load();
    loadOptions();
  }, [load]);

  function clearFilters(): void {
    select(defaults);
  }
  /** Куда опустить карточку: колонка под указателем и место в ней. */
  function dropTarget(clientX: number, clientY: number, fallback: string): Drop {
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
    const viewport = boardViewport.current;
    if (view === 'board' && viewport && drag.moved >= DRAG_THRESHOLD) {
      const edge = viewport.getBoundingClientRect();
      if (event.clientY >= edge.top && event.clientY <= edge.bottom) {
        if (event.clientX > edge.right - 44) viewport.scrollLeft += 28;
        else if (event.clientX < edge.left + 44) viewport.scrollLeft -= 28;
      }
    }
    const moved = Math.abs(event.clientX - drag.originX) + Math.abs(event.clientY - drag.originY);
    setDrag({
      ...drag,
      moved,
      x: event.clientX,
      y: event.clientY,
      drop: dropTarget(event.clientX, event.clientY, keyOf(drag.card))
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

    const { status: key, index } = finished.drop;
    const status = board.lanes.find((l) => l.id === key)!.status;
    const sameColumn = key === keyOf(finished.card);
    const wasAt = cards
      .filter((c) => keyOf(c) === key)
      .findIndex((card) => card.id === finished.card.id);
    // Место, посчитанное по серединам карточек, учитывает и саму
    // перетаскиваемую карточку: при переносе вниз внутри своей колонки его
    // нужно сдвинуть на единицу назад.
    const target = sameColumn && wasAt !== -1 && index > wasAt ? index - 1 : index;

    if (sameColumn && target === wasAt) return;
    // Порядок в БД задаётся внутри проекта. Скрытые карточки и соседние
    // проекты не должны искажать индекс при перетаскивании.
    const destination = selectedProject
      ? key
      : finished.card.status === status
        ? laneKey(finished.card)
        : status;
    const siblings = all.filter(
      (card) =>
        card.boardId === finished.card.boardId &&
        laneKey(card) === destination &&
        card.projectId === finished.card.projectId &&
        card.id !== finished.card.id
    );
    const visible = cards.filter((card) => keyOf(card) === key && card.id !== finished.card.id);
    const next = visible.slice(target).find((card) => siblings.includes(card));
    void move(
      finished.card.id,
      status,
      next ? siblings.indexOf(next) : siblings.length,
      selectedProject ? key : undefined
    );
  }

  return (
    <div
      className="task-workspace flex min-h-0 min-w-0 flex-1 flex-col gap-3"
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      {!lockedProjectId && (
        <div className="task-filters workspace-project-picker">
          <label>
            Проект
            <select
              aria-label="Фильтр по проекту"
              data-active={!!filter.projectId}
              value={filter.projectId ?? ''}
              onChange={(event) => select({ ...filter, projectId: event.target.value || null })}
            >
              <option value="">Все проекты</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.clientName} · {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {projects.length > 0 && (!lockedProjectId || selectedProject) && (
        <section className="workspace-strip" aria-label="Рабочие пространства">
          {selectedProject && (
            <div
              className="workspace-tabs"
              ref={tabList}
              role="tablist"
              aria-label="Рабочие пространства проекта"
              onKeyDown={(event) => {
                const tabs = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                );
                const index = tabs.findIndex((tab) => tab === event.target);
                if (index < 0) return;
                const next =
                  event.key === 'ArrowRight'
                    ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft'
                      ? (index + tabs.length - 1) % tabs.length
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? tabs.length - 1
                          : -1;
                if (next < 0) return;
                event.preventDefault();
                tabs[next]?.focus();
                if (boards[next]) activateBoard(boards[next].id);
              }}
            >
              {boards.map((item, index) => (
                <button
                  type="button"
                  role="tab"
                  key={item.id}
                  id={workspaceId + '-tab-' + index}
                  aria-controls={panelId}
                  aria-selected={item.id === board.id}
                  tabIndex={item.id === board.id ? 0 : -1}
                  title={item.name}
                  onClick={() => activateBoard(item.id)}
                >
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          )}
          <button type="button" className="add-task workspace-new" onClick={() => setEditor(null)}>
            <Icon name="plus" size={15} />
            Новое пространство
          </button>
          {selectedProject && (
            <button
              type="button"
              title={'Настроить «' + board.name + '»'}
              aria-label="Настроить пространство"
              onClick={() => setEditor(board)}
              className={smallButton + ' workspace-settings'}
            >
              <Icon name="edit" size={16} />
              <span>Настроить</span>
            </button>
          )}
        </section>
      )}
      <div
        className="workspace-panel"
        id={selectedProject ? panelId : undefined}
        role={selectedProject ? 'tabpanel' : undefined}
        aria-labelledby={
          selectedProject
            ? workspaceId + '-tab-' + boards.findIndex((item) => item.id === board.id)
            : undefined
        }
      >
        <div className="task-tools">
          {!lockedProjectId && (
            <div className="view-switch">
              <button aria-pressed={view === 'board'} onClick={() => setView('board')}>
                <Icon name="board" />
                Доска
              </button>
              <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
                <Icon name="list" />
                Список
              </button>
            </div>
          )}
          <SearchField
            label="Поиск задач"
            value={query}
            onChange={(query) => select({ ...filter, query })}
          />
          <button className="task-primary" onClick={() => setAdding(statusFilter || 'todo')}>
            <Icon name="plus" />
            Новая задача
          </button>
        </div>
        <div className="task-filters">
          <select
            aria-label="Фильтр по тегу"
            data-active={!!filter.tagId}
            value={filter.tagId ?? ''}
            onChange={(e) => select({ ...filter, tagId: e.target.value || null })}
          >
            <option value="">все теги</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
          <StatusFilter value={statusFilter} onChange={(status) => select({ ...filter, status })} />
          <label>
            <input
              type="checkbox"
              checked={filter.billableOnly}
              onChange={(e) => select({ ...filter, billableOnly: e.target.checked })}
            />{' '}
            только оплачиваемые
          </label>
          {filtered && (
            <button className="text-accent" onClick={clearFilters}>
              Сбросить
            </button>
          )}
          <span className="ml-auto" aria-live="polite">
            Задач: {cards.length}
            {filtered && ` из ${all.length}`}
            {cards.length > 0 && ' · ' + formatMinutes(totalLogged(cards))}
          </span>
        </div>
        {(error || problem) && (
          <div role="alert" className="text-sm text-danger">
            {error ?? problem}
            <button
              className={smallButton}
              onClick={() => {
                dismissError();
                loadOptions();
                void load();
              }}
            >
              Повторить
            </button>
          </div>
        )}
        {wipLimit > 0 && inProgress > wipLimit && (
          <p role="status" className="text-sm text-warn">
            Лимит превышен. В работе сейчас {inProgress}, установленный максимум — {wipLimit}.
          </p>
        )}
        {scope.length === 0 && !busy && !error && !problem && (
          <p className="text-sm text-ink-2">
            {lockedProjectId || filter.projectId
              ? 'В этом проекте пока нет задач.'
              : 'Задач пока нет.'}{' '}
            Нажмите «Новая задача», чтобы добавить первую.
          </p>
        )}
        {scope.length > 0 && cards.length === 0 && !busy && (
          <p className="text-sm text-ink-2">
            По выбранным условиям задач нет.{' '}
            <button className="text-accent" onClick={clearFilters}>
              Сбросить фильтры
            </button>
          </p>
        )}
        <div
          className={view === 'list' ? 'task-list' : 'task-board'}
          ref={boardViewport}
          tabIndex={view === 'board' ? 0 : undefined}
          role={view === 'board' ? 'region' : undefined}
          aria-label={
            view === 'board' ? 'Колонки задач. Стрелки влево и вправо для прокрутки.' : undefined
          }
          onKeyDown={(event) => {
            if (view !== 'board' || event.target !== event.currentTarget) return;
            const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (direction) {
              event.preventDefault();
              event.currentTarget.scrollBy({ left: direction * 300 });
            }
          }}
        >
          {board.lanes
            .filter((l) => !statusFilter || l.status === statusFilter)
            .map(({ id: status, name: label, status: role }) => {
              const column = cards.filter((card) => keyOf(card) === status);
              const dropHere =
                drag !== null && drag.moved >= DRAG_THRESHOLD && drag.drop.status === status;

              return (
                <section
                  key={status}
                  data-status={role}
                  data-lane={status}
                  aria-label={label}
                  ref={(el) => {
                    if (el) columns.current.set(status, el);
                    else columns.current.delete(status);
                  }}
                  className={dropHere ? 'task-lane drop-here' : 'task-lane'}
                >
                  <header>
                    <span className="status-dot" />
                    <h2>{label}</h2>
                    <span className="lane-count">{column.length}</span>
                    <button
                      aria-label={'Добавить задачу в «' + label + '»'}
                      title="Новая задача"
                      onClick={() => setAdding(status)}
                    >
                      <Icon name="plus" />
                    </button>
                  </header>
                  <div className="lane-content">
                    {column.map((card, index) =>
                      view === 'list' ? (
                        <button className="task-row" key={card.id} onClick={() => setEditing(card)}>
                          <span className="truncate font-medium">
                            <TagDots tags={card.tags} /> {card.title}
                          </span>
                          <span className="truncate">
                            {card.clientName} · {card.projectName}
                          </span>
                          <span>{TASK_PRIORITY_RU[card.priority]}</span>
                          <span>
                            {card.includedInFee && card.isBillable
                              ? 'В цене проекта'
                              : card.fixedPriceMinor !== null && card.isBillable
                                ? formatMinor(card.fixedPriceMinor, card.currency)
                                : card.isBillable
                                  ? 'Оплачивается'
                                  : 'Без оплаты'}
                          </span>
                          <span className="text-right">
                            {formatMinutes(card.loggedMinutes)}
                            {card.estimateMinutes !== null &&
                              ' / ' + formatMinutes(card.estimateMinutes)}
                          </span>
                        </button>
                      ) : (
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
                                drop: { status, index }
                              });
                            }}
                            onToggleBillable={() =>
                              void setBillable(card.id, card.isBillable !== 1)
                            }
                            onOpen={() => setEditing(card)}
                          />
                        </div>
                      )
                    )}
                    {dropHere && drag !== null && drag.drop.index >= column.length && <DropLine />}
                    <button className="add-task" onClick={() => setAdding(status)}>
                      <Icon name="plus" />
                      Новая задача
                    </button>
                  </div>
                </section>
              );
            })}
        </div>
      </div>
      {drag !== null && drag.moved >= DRAG_THRESHOLD && (
        <div
          className="pointer-events-none fixed z-50 w-56 rounded-lg border border-accent bg-surface px-2 py-1.5 text-xs shadow-lg"
          style={{ left: drag.x + 8, top: drag.y + 8 }}
        >
          {drag.card.title}
        </div>
      )}
      {editor !== undefined && (
        <BoardEditor
          projects={projects}
          projectId={selectedProject?.id ?? null}
          initial={editor}
          locked={!!lockedProjectId}
          onClose={() => setEditor(undefined)}
          onSaved={openBoard}
        />
      )}
      {(adding || editing) && (
        <TaskForm
          initial={editing}
          allowProjectChoice={!lockedProjectId}
          projectId={editing?.projectId ?? lockedProjectId ?? filter.projectId}
          defaultStatus={addingLane?.status ?? 'todo'}
          defaultBoardId={board.id}
          defaultLaneId={addingLane?.id}
          defaultTag={filter.tagId}
          onSaved={(saved) => {
            if (selectedProject) selectBoard(saved.boardId, saved.projectId);
            if (adding) {
              select({
                projectId: filter.projectId ? saved.projectId : null,
                query: saved.title.toLocaleLowerCase().includes(search) ? query : '',
                status: saved.status === statusFilter ? statusFilter : '',
                tagId: filter.tagId && saved.tagIds?.includes(filter.tagId) ? filter.tagId : null,
                billableOnly: filter.billableOnly && saved.isBillable
              });
            }
          }}
          onClose={() => {
            setAdding(null);
            setEditing(null);
            void load();
            loadOptions();
          }}
        />
      )}
    </div>
  );
}

interface Drop {
  status: string;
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
  onToggleBillable,
  onOpen
}: {
  card: BoardCard;
  dragging: boolean;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleBillable: () => void;
  onOpen: () => void;
}): ReactElement {
  return (
    <div
      data-card={card.id}
      className={'task-card' + (dragging ? ' dragging' : '')}
      onPointerDown={onGrab}
    >
      <div className="task-context" title={card.clientName + ' · ' + card.projectName}>
        {card.clientName} · {card.projectName}
      </div>
      <button
        className="task-title"
        onClick={(event) => {
          if (event.detail === 0) onOpen();
        }}
      >
        {card.title}
      </button>
      {card.tags.length > 0 && (
        <div className="tag-row">
          {card.tags.map((tag) => (
            <TagBadge key={tag.id} tag={tag} />
          ))}
        </div>
      )}
      <footer>
        {card.fixedPriceMinor !== null && card.isBillable === 1 && (
          <span className="font-medium tabular-nums text-ink" title="Фиксированная цена за задачу">
            {formatMinor(card.fixedPriceMinor, card.currency)}
          </span>
        )}
        {card.priority !== 'normal' && (
          <span className={card.priority === 'high' ? 'text-warn' : ''}>
            {TASK_PRIORITY_RU[card.priority]}
          </span>
        )}
        {(card.loggedMinutes > 0 || card.estimateMinutes !== null) && (
          <span
            className={
              card.estimateMinutes && card.loggedMinutes > card.estimateMinutes ? 'text-warn' : ''
            }
          >
            {formatMinutes(card.loggedMinutes)}
            {card.estimateMinutes !== null && ' / ' + formatMinutes(card.estimateMinutes)}
          </span>
        )}
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onToggleBillable}
          aria-pressed={card.isBillable === 1}
          title="Изменить оплачиваемость"
        >
          {!card.isBillable
            ? 'Без оплаты'
            : card.includedInFee
              ? 'В цене проекта'
              : card.fixedPriceMinor !== null
                ? 'За задачу'
                : 'За время'}
        </button>
      </footer>
    </div>
  );
}
