import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react';
import { api } from '@/api';
import { outsideProject } from '@shared/project-billing';
import { useToday } from '@/clock';
import { addDays, daysBetween, shortDay, startOfWeek, weekdayShort } from '@shared/dates';
import { formatMinutes } from '@shared/timer-math';
import { AddRow } from '@shared/ui/Navigation';
import { DateStepper } from '@shared/ui/PeriodToolbar';
import { smallButton } from '@shared/ui/Field';
import {
  TASK_STATUS_RU,
  type PlanFilter,
  type PlanRow,
  type ProjectPickerRow
} from '@shared/ipc-api';
import { matchesPlan } from '@shared/plan';
import { createScreenState } from '../../store/screenState';
import { RowHandle, type RowDrop } from './RowHandle';
import { usePlan, weeksOf } from '../../store/plan';
import { TagDots } from '../tags/TagPicker';
import { TaskForm } from '../catalog/forms';

/**
 * Ширина дня на шкале.
 *
 * Считается от ширины окна: шкала должна занимать его целиком, а не
 * обрываться посередине. Меньше минимума не опускаемся — в узкой ячейке не
 * разобрать ни дату, ни полоску, — и тогда шкала прокручивается.
 */
const MIN_DAY_WIDTH = 56;
const NAME_WIDTH = 224;
/** Сколько точек указатель должен пройти, чтобы это считалось переносом. */
const DRAG_THRESHOLD = 4;
const RANGES = [2, 4, 8];
const usePlanFilter = createScreenState<PlanFilter>({ projectId: null, includeDone: false });

/**
 * Таймлайн планирования, он же диаграмма Ганта (БТ1.13).
 *
 * Спецификация прямо называет его независимым: он нужен, «чтобы себе
 * примерно спланировать, что и в какой день будет делаться». Поэтому здесь
 * нет ни одной рабочей сессии — ни фактических часов, ни денег. План живёт
 * своей жизнью, а сравнивать намеченное со сделанным будет отчёт.
 *
 * Задача ставится на шкалу протяжкой по её строке, двигается перетаскиванием
 * и растягивается за края. Границы плана — целые дни, включительно с обеих
 * сторон: «делаю это во вторник» — это один день, а не ноль.
 */
export function PlanPage({ lockedProjectId }: { lockedProjectId?: string } = {}): ReactElement {
  const {
    rows: all,
    settings,
    from,
    customLength,
    setCustomLength,
    busy,
    error,
    load,
    move,
    setFrom,
    setWeeks,
    setPlan,
    dismissError
  } = usePlan(lockedProjectId);

  const [selected, select] = usePlanFilter(lockedProjectId);
  const filter = { ...selected, projectId: lockedProjectId ?? selected.projectId };
  const rows = all.filter((row) => matchesPlan(row, filter));
  const emptyProject =
    filter.projectId !== null && !all.some((row) => row.projectId === filter.projectId);
  const filtered = !!(selected.projectId || !filter.includeDone || filter.undatedOnly);
  const [draggedRow, setDraggedRow] = useState<PlanRow | null>(null);
  const [drop, setDrop] = useState<RowDrop | null>(null);
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PlanRow | null>(null);

  const lanes = useRef(new Map<string, HTMLDivElement>());
  const scroller = useRef<HTMLElement | null>(null);
  const [available, setAvailable] = useState(0);

  const today = useToday();
  const weeks = weeksOf(settings);
  const [scrollLeft, setScrollLeft] = useState(0);
  const length = customLength ?? weeks * 7;
  const last = addDays(from, length - 1);

  // Ширину окна узнаём наблюдателем, а не при отрисовке: читать размеры во
  // время рендера нельзя, да и окно меняют уже после него.
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setAvailable(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const dayWidth = Math.max(MIN_DAY_WIDTH, Math.floor((available - NAME_WIDTH) / length) || 0);

  // Длинный произвольный период не требует ячейки на каждый день каждой задачи.
  const firstColumn = Math.max(0, Math.min(length - 1, Math.floor(scrollLeft / dayWidth)) - 3);
  const columnCount = Math.min(length - firstColumn, Math.ceil(available / dayWidth) + 6);
  const days = Array.from({ length: columnCount }, (_, index) =>
    addDays(from, firstColumn + index)
  );

  useEffect(() => {
    void load();
    void api()
      .projects.listAll()
      .then(setProjects)
      .catch(() => setProjects([]));
  }, [load, lockedProjectId]);

  function resetFilters(): void {
    select({ projectId: null, includeDone: true, undatedOnly: false });
  }

  function cancelRowDrag(): void {
    setDraggedRow(null);
    setDrop(null);
  }

  function moveRow(target: RowDrop): void {
    cancelRowDrag();
    void move({ ...target, filter });
  }

  function rowTarget(event: DragEvent<HTMLDivElement>, row: PlanRow): RowDrop | null {
    if (busy || draggedRow?.projectId !== row.projectId || draggedRow.id === row.id) return null;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const box = event.currentTarget.getBoundingClientRect();
    return {
      id: draggedRow.id,
      targetId: row.id,
      placement: event.clientY < box.top + box.height / 2 ? 'before' : 'after'
    };
  }

  /** Какой день шкалы под указателем. */
  function dayAt(taskId: string, clientX: number): string {
    const lane = lanes.current.get(taskId);
    if (lane === undefined) return from;
    const rect = lane.getBoundingClientRect();
    const index = Math.floor((clientX - rect.left) / dayWidth);
    return addDays(from, Math.max(0, Math.min(length - 1, index)));
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>): void {
    if (drag === null) return;
    const moved = Math.abs(event.clientX - drag.originX) + Math.abs(event.clientY - drag.originY);
    const day = dayAt(drag.row.id, event.clientX);

    if (drag.kind === 'create') {
      setDrag({ ...drag, to: day, moved });
      return;
    }
    if (drag.kind === 'move') {
      // Двигаем целиком: длительность плана при переносе не меняется.
      const shift = daysBetween(drag.grabbedDay, day);
      setDrag({ ...drag, shift, moved });
      return;
    }
    if (drag.edge === 'start') {
      setDrag({ ...drag, from: day > drag.to ? drag.to : day, moved });
    } else {
      setDrag({ ...drag, to: day < drag.from ? drag.from : day, moved });
    }
  }

  function onPointerUp(): void {
    if (drag === null) return;
    const finished = drag;
    setDrag(null);

    if (finished.kind === 'move' && finished.moved < DRAG_THRESHOLD) {
      setEditing(finished.row);
      return;
    }

    if (finished.kind === 'create') {
      const [start, end] = order(finished.from, finished.to);
      void setPlan(finished.row.id, start, end);
      return;
    }

    if (finished.kind === 'move') {
      if (finished.shift === 0) return;
      void setPlan(
        finished.row.id,
        addDays(finished.from, finished.shift),
        addDays(finished.to, finished.shift)
      );
      return;
    }

    void setPlan(finished.row.id, finished.from, finished.to);
  }

  // Заголовок группы ставится перед первой задачей проекта. Считаем это
  // заранее, как данные: менять переменную по ходу отрисовки нельзя — при
  // повторном проходе она уже не та.
  const items = rows.map((row, index) => {
    const group = `${row.clientName} · ${row.projectName}`;
    const previous = rows[index - 1];
    const same = previous?.projectId === row.projectId;
    return { row, header: same ? null : group };
  });

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-4"
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      {error !== null && (
        <div className="flex items-start gap-3 rounded-app border border-line bg-danger/10 px-4 py-3 text-sm">
          <span className="flex-1 text-danger">{error}</span>
          <button className={smallButton} onClick={dismissError}>
            скрыть
          </button>
        </div>
      )}

      <div className="task-filters">
        {lockedProjectId === undefined && (
          <select
            aria-label="Проект на плане"
            data-active={!!filter.projectId}
            value={filter.projectId ?? ''}
            onChange={(event) => select({ ...filter, projectId: event.target.value || null })}
          >
            <option value="">все проекты</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.clientName} · {project.name}
              </option>
            ))}
          </select>
        )}

        <label>
          <input
            type="checkbox"
            checked={!filter.includeDone}
            onChange={(event) => select({ ...selected, includeDone: !event.target.checked })}
          />
          скрыть готовые
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!filter.undatedOnly}
            onChange={(event) => select({ ...selected, undatedOnly: event.target.checked })}
          />
          только без дат
        </label>
        {filtered && (
          <button className="text-accent" onClick={resetFilters}>
            Сбросить
          </button>
        )}
        <span aria-live="polite">
          Показано {rows.length} из {all.length}
        </span>
        <button className="task-primary ml-auto" onClick={() => setAdding(true)}>
          Новая задача
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-ink-3">
          Перетащите строку за ручку слева или используйте ↑ и ↓
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <DateStepper
            unit="week"
            from={from}
            today={today}
            onChange={setFrom}
            plan={{
              length,
              custom: customLength !== null,
              select: (range) => {
                setCustomLength(range ? daysBetween(range.from, range.to) + 1 : null);
                if (range) setFrom(range.from);
              }
            }}
          />
          <span className="ml-2 text-xs text-ink-3">показывать</span>
          {RANGES.map((value) => (
            <button
              key={value}
              onClick={() => {
                setCustomLength(null);
                setFrom(startOfWeek(from));
                void setWeeks(value);
              }}
              className={`rounded px-2 py-1 text-xs ${
                !customLength && weeks === value
                  ? 'bg-accent font-medium text-accent-ink'
                  : 'border border-line text-ink-2 hover:bg-surface-2'
              }`}
            >
              {value} нед.
            </button>
          ))}
        </div>
      </div>

      <section
        ref={scroller}
        onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}
        className="min-h-0 flex-1 overflow-auto rounded-app border border-line bg-surface"
      >
        <div style={{ minWidth: NAME_WIDTH + length * dayWidth }}>
          {/* Шапка со днями: липкая и сверху, и слева, иначе при прокрутке
              к декабрю непонятно, чья это строка. */}
          <div className="sticky top-0 z-30 flex border-b border-line bg-surface">
            <div className="sticky left-0 z-40 w-56 shrink-0 border-r border-line bg-surface px-3 py-2 text-xs text-ink-3">
              задача
            </div>
            <div
              aria-hidden="true"
              className="shrink-0"
              style={{ width: firstColumn * dayWidth }}
            />
            {days.map((day) => (
              <div
                key={day}
                className={`shrink-0 border-r border-line py-1 text-center text-[11px] ${
                  day === today ? 'bg-accent/10 font-medium text-accent' : 'text-ink-3'
                } ${isWeekend(day) ? 'bg-surface-2' : ''}`}
                style={{ width: dayWidth }}
              >
                <div>{weekdayShort(day)}</div>
                <div>{shortDay(day)}</div>
              </div>
            ))}
          </div>

          {rows.length === 0 && !busy && !error && (
            <p className="sticky left-0 w-fit max-w-full px-4 py-10 text-sm text-ink-3">
              {emptyProject ? (
                'В этом проекте пока нет задач. Нажмите «Новая задача», чтобы добавить первую.'
              ) : all.length === 0 ? (
                'Задач пока нет. Нажмите «Новая задача», чтобы начать планирование.'
              ) : (
                <>
                  По выбранным условиям задач нет.{' '}
                  <button className="text-accent" onClick={resetFilters}>
                    Сбросить фильтры
                  </button>
                </>
              )}
            </p>
          )}

          {items.map(({ row, header }, index) => {
            const project = projects.find((p) => p.id === row.projectId);
            const placement = drop?.targetId === row.id ? drop.placement : null;
            return (
              <div key={row.id}>
                {header !== null && (
                  <div className="sticky left-0 z-20 border-b border-line bg-surface-2 px-3 py-1 text-xs font-medium text-ink-2">
                    {header}{' '}
                    {project && (project.startsOn || project.endsOn) && (
                      <span className="ml-2 text-ink-3">
                        {project.startsOn ? shortDay(project.startsOn) : '…'} —{' '}
                        {project.endsOn ? shortDay(project.endsOn) : '…'}
                      </span>
                    )}
                  </div>
                )}

                <div
                  className={`relative flex border-b border-line hover:bg-surface-2/40 ${draggedRow?.id === row.id ? 'opacity-50' : ''}`}
                  data-plan-row={row.id}
                  onDragOver={(event) => setDrop(rowTarget(event, row))}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                      setDrop(null);
                  }}
                  onDrop={(event) => {
                    const target = rowTarget(event, row);
                    if (target) moveRow(target);
                    else cancelRowDrag();
                  }}
                >
                  {placement && (
                    <span
                      className={`pointer-events-none absolute inset-x-0 z-30 h-0.5 bg-accent ${placement === 'before' ? 'top-0' : 'bottom-0'}`}
                    />
                  )}
                  <div className="sticky left-0 z-20 flex w-56 shrink-0 items-center gap-1 border-r border-line bg-surface pl-1 pr-3">
                    <RowHandle
                      rows={rows}
                      index={index}
                      busy={busy}
                      onStart={setDraggedRow}
                      onCancel={cancelRowDrag}
                      onMove={moveRow}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <TagDots tags={row.tags} />
                        <button
                          className="min-w-0 flex-1 truncate text-left text-sm hover:text-accent"
                          title={row.title}
                          onClick={() => setEditing(row)}
                        >
                          {row.title}
                        </button>
                      </div>
                      <div className="text-[11px] text-ink-3">
                        {TASK_STATUS_RU[row.status]}
                        {project &&
                          outsideProject(
                            project.startsOn,
                            project.endsOn,
                            row.plannedFrom,
                            row.plannedTo
                          ) && <span className="text-danger"> · Вне сроков</span>}
                        {row.estimateMinutes !== null && ` · ${formatMinutes(row.estimateMinutes)}`}
                      </div>
                    </div>
                  </div>

                  <div
                    ref={(element) => {
                      if (element === null) lanes.current.delete(row.id);
                      else lanes.current.set(row.id, element);
                    }}
                    className="relative"
                    style={{ width: length * dayWidth, height: 48 }}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      const day = dayAt(row.id, event.clientX);
                      event.currentTarget.setPointerCapture(event.pointerId);
                      setDrag({
                        kind: 'create',
                        row,
                        from: day,
                        to: day,
                        originX: event.clientX,
                        originY: event.clientY,
                        moved: 0
                      });
                    }}
                  >
                    {/* Разлиновка по дням и выходным. */}
                    {days.map((day, index) => (
                      <div
                        key={day}
                        className={`absolute inset-y-0 border-r border-line ${
                          isWeekend(day) ? 'bg-surface-2/60' : ''
                        } ${day === today ? 'bg-accent/5' : ''}`}
                        style={{
                          left: (firstColumn + index) * dayWidth,
                          width: dayWidth,
                          borderLeft:
                            day === project?.startsOn ? '2px dashed currentColor' : undefined,
                          borderRight:
                            day === project?.endsOn ? '2px dashed currentColor' : undefined
                        }}
                        title={
                          day === project?.startsOn
                            ? 'Начало проекта'
                            : day === project?.endsOn
                              ? 'Срок проекта'
                              : undefined
                        }
                      />
                    ))}

                    <Bar
                      row={row}
                      first={from}
                      last={last}
                      length={length}
                      dayWidth={dayWidth}
                      drag={drag}
                      onGrab={(event, edge) => {
                        event.stopPropagation();
                        if (event.button !== 0) return;
                        lanes.current.get(row.id)?.setPointerCapture(event.pointerId);
                        const planFrom = row.plannedFrom ?? from;
                        const planTo = row.plannedTo ?? from;
                        setDrag(
                          edge === null
                            ? {
                                kind: 'move',
                                row,
                                from: planFrom,
                                to: planTo,
                                grabbedDay: dayAt(row.id, event.clientX),
                                shift: 0,
                                originX: event.clientX,
                                originY: event.clientY,
                                moved: 0
                              }
                            : {
                                kind: 'resize',
                                row,
                                edge,
                                from: planFrom,
                                to: planTo,
                                originX: event.clientX,
                                originY: event.clientY,
                                moved: 0
                              }
                        );
                      }}
                      onClear={() => void setPlan(row.id, null, null)}
                    />
                  </div>
                </div>
              </div>
            );
          })}
          <div className="sticky left-0 w-56 bg-surface">
            <AddRow label="Новая задача" onClick={() => setAdding(true)} />
          </div>
        </div>
      </section>

      <p className="text-xs text-ink-3">
        Выделите дни в строке задачи. Перетащите полосу, чтобы сдвинуть план, или потяните за край,
        чтобы изменить срок.
      </p>

      {adding && (
        <TaskForm
          projectId={filter.projectId}
          allowProjectChoice={!lockedProjectId}
          initial={null}
          onSaved={(saved) => {
            select({
              projectId: selected.projectId ? saved.projectId : null,
              includeDone: filter.includeDone || saved.status === 'done',
              undatedOnly: filter.undatedOnly && !saved.plannedFrom
            });
          }}
          onClose={() => {
            setAdding(false);
            void load();
            void api()
              .projects.listAll()
              .then(setProjects)
              .catch(() => undefined);
          }}
        />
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

      {busy && <span className="sr-only">идёт обновление</span>}
    </div>
  );
}

type Drag =
  | {
      kind: 'create';
      row: PlanRow;
      from: string;
      to: string;
      originX: number;
      originY: number;
      moved: number;
    }
  | {
      kind: 'move';
      row: PlanRow;
      from: string;
      to: string;
      grabbedDay: string;
      shift: number;
      originX: number;
      originY: number;
      moved: number;
    }
  | {
      kind: 'resize';
      row: PlanRow;
      edge: 'start' | 'end';
      from: string;
      to: string;
      originX: number;
      originY: number;
      moved: number;
    };

/** Полоска плана: своя или та, что сейчас тянут указателем. */
function Bar({
  row,
  first,
  last,
  length,
  dayWidth,
  drag,
  onGrab,
  onClear
}: {
  row: PlanRow;
  first: string;
  last: string;
  length: number;
  dayWidth: number;
  drag: Drag | null;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>, edge: 'start' | 'end' | null) => void;
  onClear: () => void;
}): ReactElement | null {
  const mine = drag !== null && drag.row.id === row.id;

  let planFrom = row.plannedFrom;
  let planTo = row.plannedTo;

  if (mine && drag.kind === 'create') {
    [planFrom, planTo] = order(drag.from, drag.to);
  } else if (mine && drag.kind === 'move') {
    planFrom = addDays(drag.from, drag.shift);
    planTo = addDays(drag.to, drag.shift);
  } else if (mine && drag.kind === 'resize') {
    planFrom = drag.from;
    planTo = drag.to;
  }

  if (planFrom === null || planTo === null) return null;

  // Полоска может начинаться раньше показанного отрезка или уходить за него:
  // обрезаем, но помечаем, что она продолжается.
  if (planTo < first || planFrom > last) return null;

  const startIndex = Math.max(0, daysBetween(first, planFrom));
  const endIndex = Math.min(length - 1, daysBetween(first, planTo));
  const cutStart = planFrom < first;
  const cutEnd = planTo > last;

  return (
    <div
      onPointerDown={(event) => onGrab(event, null)}
      title={`${planFrom} — ${planTo}`}
      className={`absolute top-1/2 flex h-6 -translate-y-1/2 cursor-grab items-center gap-1 rounded-md border px-1.5 text-[11px] ${
        row.status === 'done' ? 'border-ok/50 bg-ok/15 text-ink-2' : 'border-accent/50 bg-accent/15'
      } ${cutStart ? 'rounded-l-none' : ''} ${cutEnd ? 'rounded-r-none' : ''}`}
      style={{
        left: startIndex * dayWidth + 2,
        width: (endIndex - startIndex + 1) * dayWidth - 4
      }}
    >
      {!cutStart && (
        <div
          onPointerDown={(event) => onGrab(event, 'start')}
          className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize"
        />
      )}

      <span className="min-w-0 flex-1 truncate">
        {cutStart && '← '}
        {planDays(planFrom, planTo)}
        {cutEnd && ' →'}
      </span>

      <button
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClear}
        className="shrink-0 text-ink-3 hover:text-danger"
        title="Снять с плана"
      >
        ×
      </button>

      {!cutEnd && (
        <div
          onPointerDown={(event) => onGrab(event, 'end')}
          className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize"
        />
      )}
    </div>
  );
}

function isWeekend(day: string): boolean {
  const weekday = new Date(day).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function order(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

/**
 * Подпись внутри полоски — «3 дня».
 *
 * У однодневного плана подписи нет: в сорок точек ширины она всё равно не
 * помещается и обрезается в огрызок, а дата и так стоит в шапке столбца.
 */
function planDays(from: string, to: string): string {
  const count = daysBetween(from, to) + 1;
  return count === 1 ? '' : `${count} ${plural(count)}`;
}

function plural(count: number): string {
  const last = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  if (!teen && last === 1) return 'день';
  if (!teen && last >= 2 && last <= 4) return 'дня';
  return 'дней';
}
