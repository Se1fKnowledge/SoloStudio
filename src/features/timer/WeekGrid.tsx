import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react';
import { useNow, useToday } from '@/clock';
import { formatTotals, formatMinor, toInputValue } from '@shared/money';
import { formatMinutes, elapsedMs, minutesFromMs } from '@shared/timer-math';
import {
  DAY_MINUTES,
  combineDayTime,
  addDays,
  dayKey,
  formatClock,
  formatMinutesOfDay,
  humanWeek,
  minutesOfDay,
  shortDay,
  startOfDay,
  startOfWeek,
  weekdayShort
} from '@shared/dates';
import {
  STEP_LABELS,
  STEP_MINUTES,
  hourHeight,
  layoutDay,
  rangeFromDrag,
  sliceForDay,
  snapMinutes,
  type DaySlice,
  type Lane,
  type StepMinutes
} from '@shared/grid';
import { smallButton } from '@shared/ui/Field';
import type { SessionInput, SessionView } from '@shared/ipc-api';
import { stepOf, useTimer } from '../../store/timer';
import { SessionForm } from './SessionForm';
import { matchesTime, type TimeFilter } from './TimeFilters';
import { TagDots } from '../tags/TagPicker';

/** Сколько точек указатель должен пройти, чтобы это считалось перетаскиванием. */
const DRAG_THRESHOLD = 4;

/**
 * Неделя в виде сетки тайм-блокинга: семь столбцов-дней, разлинованных по
 * времени от 00:00 до 00:00.
 *
 * Шаг разметки переключается кнопками слева. Он меняет и высоту часа: при
 * пятиминутном шаге час занимает втрое больше места, иначе по делению было
 * бы невозможно попасть указателем.
 *
 * Отрезок можно перетащить — в том числе в другой день, — и растянуть за
 * край. Границы прилипают к выбранному шагу. Отрезок, перешедший через
 * полночь, в базе остаётся одной записью, а здесь рисуется двумя кусками.
 */
export function WeekGrid({ filter }: { filter: TimeFilter }): ReactElement {
  const { sessions, timer, settings, weekStart, day, setWeek, setDay, setStep, saveSession } =
    useTimer();

  const step = stepOf(settings);
  const hour = hourHeight(step);
  const dayHeight = hour * 24;
  const slotHeight = (hour * step) / 60;

  const [editing, setEditing] = useState<FormTarget | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);

  const scroller = useRef<HTMLDivElement | null>(null);
  const scrolled = useRef(false);
  const columns = useRef(new Map<string, HTMLDivElement>());

  const days = [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(weekStart, offset));
  const closed = sessions.filter((session) => session.endedAt !== null);
  const visible = closed.filter((session) => matchesTime(session, filter));
  const active = timer?.active && matchesTime(timer.active, filter) ? timer.active : null;
  const filtered = !!(filter.projectId || filter.taskId);
  const weekFrom = startOfDay(weekStart);
  const weekTo = startOfDay(addDays(weekStart, 7));
  const inWeek = (row: SessionView) =>
    row.startedAt < weekTo && (row.endedAt === null || row.endedAt > weekFrom);
  const weekRows = sessions.filter(inWeek);
  const shown = weekRows.filter((row) => matchesTime(row, filter)).length;
  const today = useToday();

  // Первый показ открываем там, где на этой неделе есть работа: у кого-то
  // день начинается в шесть утра, у кого-то в полдень. Пусто — показываем
  // рабочее утро, а не пустую ночь.
  const earliest = visible
    .filter((session) => days.includes(dayKey(session.startedAt)))
    .reduce(
      (min, session) => Math.min(min, minutesOfDay(session.startedAt)),
      active === null ? Number.POSITIVE_INFINITY : minutesOfDay(active.startedAt)
    );
  const openAtMinutes = Number.isFinite(earliest) ? Math.max(0, earliest - 30) : 7 * 60;

  // Ждём первой загрузки: до неё отрезков ещё нет, и прокрутка встала бы
  // на семь утра, а потом уже не повторилась бы. Состояние таймера приходит
  // из того же ответа, что и отрезки, поэтому по нему и определяем момент.
  useEffect(() => {
    if (scrolled.current || scroller.current === null || timer === null) return;
    scroller.current.scrollTop = (openAtMinutes / 60) * hour;
    scrolled.current = true;
  }, [hour, openAtMinutes, timer]);

  const weekMinutes = closed
    .filter((session) => days.includes(dayKey(session.startedAt)))
    .reduce((sum, session) => sum + session.minutes, 0);
  const weekAmount = formatTotals(
    closed.filter((session) => days.includes(dayKey(session.startedAt)) && session.isBillable === 1)
  );

  /** Минуты от начала суток по положению указателя внутри столбца. */
  function minutesAt(key: string, clientY: number): number {
    const column = columns.current.get(key);
    if (column === undefined) return 0;
    const rect = column.getBoundingClientRect();
    return ((clientY - rect.top) / rect.height) * DAY_MINUTES;
  }

  /** Над каким днём сейчас указатель: перетаскивать можно и в соседний день. */
  function dayAt(clientX: number, fallback: string): string {
    for (const [key, column] of columns.current) {
      const rect = column.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right) return key;
    }
    return fallback;
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>): void {
    if (gesture === null) return;
    const moved =
      Math.abs(event.clientX - gesture.originX) + Math.abs(event.clientY - gesture.originY);

    if (gesture.kind === 'create') {
      setGesture({ ...gesture, toMinutes: minutesAt(gesture.day, event.clientY), moved });
      return;
    }

    const key = gesture.kind === 'move' ? dayAt(event.clientX, gesture.day) : gesture.day;
    const pointerMinutes = minutesAt(key, event.clientY);

    if (gesture.kind === 'move') {
      const start = snapMinutes(pointerMinutes - gesture.grabMinutes, step);
      setGesture({ ...gesture, day: key, startMinutes: clampStart(start), moved });
      return;
    }

    // Растягивание: двигается только схваченный край, второй стоит на месте.
    const snapped = snapMinutes(pointerMinutes, step);
    if (gesture.edge === 'start') {
      setGesture({
        ...gesture,
        startMinutes: Math.max(0, Math.min(snapped, gesture.endMinutes - step)),
        moved
      });
    } else {
      setGesture({
        ...gesture,
        endMinutes: Math.min(DAY_MINUTES, Math.max(snapped, gesture.startMinutes + step)),
        moved
      });
    }
  }

  function onPointerUp(): void {
    if (gesture === null) return;
    const finished = gesture;
    setGesture(null);

    if (finished.kind === 'create') {
      const range = rangeFromDrag(finished.fromMinutes, finished.toMinutes, step);
      setEditing({ row: null, day: finished.day, ...range });
      return;
    }

    // Короткое нажатие без движения — это не перетаскивание, а открытие
    // отрезка на правку.
    if (finished.moved < DRAG_THRESHOLD) {
      setEditing({ row: finished.session, day: finished.day });
      return;
    }

    // Перенос сохраняет длительность, растягивание — второй край.
    const at = (min: number): number =>
      min >= DAY_MINUTES
        ? startOfDay(addDays(finished.day, 1))
        : combineDayTime(finished.day, formatMinutesOfDay(min));
    try {
      const startedAt =
        finished.kind === 'resize' && finished.edge === 'end'
          ? finished.session.startedAt
          : at(finished.startMinutes);
      const endedAt =
        finished.kind === 'move'
          ? startedAt + finished.durationMs
          : finished.edge === 'start'
            ? finished.session.endedAt!
            : at(finished.endMinutes);
      void saveSession(finished.session.id, inputFrom(finished.session, startedAt, endedAt));
    } catch {
      useTimer.setState({
        error: 'Это местное время пропущено при переводе часов. Выберите другое время.'
      });
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-app border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <button className={smallButton} onClick={() => void setWeek(addDays(weekStart, -7))}>
          ← неделя
        </button>
        <span className="font-medium">{humanWeek(weekStart)}</span>
        <button className={smallButton} onClick={() => void setWeek(addDays(weekStart, 7))}>
          неделя →
        </button>
        {weekStart !== startOfWeek(today) && (
          <button className={smallButton} onClick={() => void setWeek(startOfWeek(today))}>
            к текущей неделе
          </button>
        )}

        <span className="ml-auto text-sm text-ink-2">
          {filtered && `Показано ${shown} из ${weekRows.length} · `}
          {filtered ? 'за всю неделю' : 'за неделю'} {formatMinutes(weekMinutes)}
          {` · ${weekAmount}`}
        </span>
      </header>
      {filtered && shown === 0 && (
        <p className="border-b border-line px-4 py-2 text-sm text-ink-2">
          {weekRows.length
            ? 'По выбранным условиям за неделю записей нет.'
            : 'За эту неделю ничего не учтено.'}
        </p>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-16 shrink-0 flex-col items-stretch gap-1 border-r border-line p-2">
          <span className="px-1 pb-1 text-[10px] uppercase tracking-wider text-ink-3">шаг</span>
          {STEP_MINUTES.map((value) => (
            <button
              key={value}
              onClick={() => void setStep(value)}
              className={`rounded-lg px-2 py-1.5 text-xs ${
                step === value
                  ? 'bg-accent font-medium text-accent-ink'
                  : 'border border-line text-ink-2 hover:bg-surface-2'
              }`}
            >
              {STEP_LABELS[value]}
            </button>
          ))}
        </aside>

        <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
          <div className="grid min-w-[640px] grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
            {/* Шапка столбцов липкая: при прокрутке к вечеру дни должны остаться видны. */}
            <div className="sticky top-0 z-20 border-b border-line bg-surface" />
            {days.map((key) => (
              <button
                key={key}
                onClick={() => void setDay(key)}
                className={`sticky top-0 z-20 border-b border-l border-line px-2 py-2 text-left ${
                  key === day ? 'bg-accent/15' : 'bg-surface hover:bg-surface-2'
                }`}
              >
                <div className="flex items-baseline gap-1.5">
                  <span className={`text-sm font-medium ${key === today ? 'text-accent' : ''}`}>
                    {weekdayShort(key)}
                  </span>
                  <span className="text-xs text-ink-3">{shortDay(key)}</span>
                </div>
                <div className="truncate text-xs text-ink-3">{dayTotal(closed, key)}</div>
              </button>
            ))}

            <div className="relative" style={{ height: dayHeight }}>
              {Array.from({ length: 24 }, (_, index) => index).map((h) => (
                <span
                  key={h}
                  className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-ink-3"
                  style={{ top: h * hour }}
                >
                  {h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}
                </span>
              ))}
              <span
                className="absolute right-2 -translate-y-full text-[11px] tabular-nums text-ink-3"
                style={{ top: dayHeight }}
              >
                24:00
              </span>
            </div>

            {days.map((key) => {
              const dayStart = startOfDay(key);
              const dayEnd = startOfDay(addDays(key, 1));

              // Отрезок, который сейчас тащат, рисуется по указателю, а не по
              // своим прежним границам.
              const pieces: { session: SessionView; slice: DaySlice }[] = [];
              for (const session of visible) {
                if (
                  gesture !== null &&
                  gesture.kind !== 'create' &&
                  gesture.session.id === session.id
                ) {
                  continue;
                }
                const slice = sliceForDay(
                  session.startedAt,
                  session.endedAt ?? dayStart,
                  dayStart,
                  dayEnd
                );
                if (slice !== null) pieces.push({ session, slice });
              }
              const lanes = layoutDay(pieces.map((piece) => piece.slice));

              return (
                <div
                  key={key}
                  ref={(element) => {
                    if (element === null) columns.current.delete(key);
                    else columns.current.set(key, element);
                  }}
                  className="relative border-l border-line"
                  style={{
                    height: dayHeight,
                    backgroundImage: [
                      `repeating-linear-gradient(to bottom, var(--ss-line) 0 1px, transparent 1px ${hour}px)`,
                      `repeating-linear-gradient(to bottom, color-mix(in srgb, var(--ss-line) 50%, transparent) 0 1px, transparent 1px ${slotHeight}px)`
                    ].join(',')
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    const minutes = minutesAt(key, event.clientY);
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setGesture({
                      kind: 'create',
                      day: key,
                      fromMinutes: minutes,
                      toMinutes: minutes,
                      originX: event.clientX,
                      originY: event.clientY,
                      moved: 0
                    });
                  }}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={() => setGesture(null)}
                >
                  {pieces.map((piece, index) => (
                    <Block
                      key={piece.session.id}
                      session={piece.session}
                      slice={piece.slice}
                      place={lanes[index] ?? { lane: 0, lanes: 1 }}
                      dayHeight={dayHeight}
                      onGrab={(event, edge) => {
                        event.stopPropagation();
                        if (event.button !== 0) return;
                        columns.current.get(key)?.setPointerCapture(event.pointerId);
                        const pointerMinutes = minutesAt(key, event.clientY);
                        const common = {
                          session: piece.session,
                          day: key,
                          originX: event.clientX,
                          originY: event.clientY,
                          moved: 0
                        };
                        setGesture(
                          edge === null
                            ? {
                                ...common,
                                kind: 'move',
                                startMinutes: clampStart(snapMinutes(piece.slice.topMinutes, step)),
                                durationMs:
                                  (piece.session.endedAt ?? piece.session.startedAt) -
                                  piece.session.startedAt,
                                grabMinutes: pointerMinutes - piece.slice.topMinutes
                              }
                            : {
                                ...common,
                                kind: 'resize',
                                edge,
                                startMinutes: piece.slice.topMinutes,
                                endMinutes: piece.slice.topMinutes + piece.slice.lengthMinutes
                              }
                        );
                      }}
                    />
                  ))}

                  {active !== null && (
                    <RunningBlock
                      session={active}
                      dayStart={dayStart}
                      dayEnd={dayEnd}
                      dayHeight={dayHeight}
                    />
                  )}

                  {gesture !== null && gesture.day === key && (
                    <GesturePreview gesture={gesture} step={step} dayHeight={dayHeight} />
                  )}

                  {key === today && <NowLine dayHeight={dayHeight} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {editing !== null && (
        <SessionForm
          initial={editing.row}
          day={editing.day}
          startMinutes={editing.startMinutes}
          endMinutes={editing.endMinutes}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

/** Начало не должно уехать за пределы суток настолько, чтобы блок исчез. */
function clampStart(minutes: number): number {
  return Math.max(0, Math.min(DAY_MINUTES - 5, minutes));
}

interface GestureBase {
  day: string;
  originX: number;
  originY: number;
  /** Насколько указатель уехал от точки нажатия: отличает щелчок от переноса. */
  moved: number;
}

type Gesture =
  | (GestureBase & { kind: 'create'; fromMinutes: number; toMinutes: number })
  | (GestureBase & {
      kind: 'move';
      session: SessionView;
      startMinutes: number;
      durationMs: number;
      grabMinutes: number;
    })
  | (GestureBase & {
      kind: 'resize';
      session: SessionView;
      edge: 'start' | 'end';
      startMinutes: number;
      endMinutes: number;
    });

interface FormTarget {
  row: SessionView | null;
  day: string;
  startMinutes?: number;
  endMinutes?: number;
}

/**
 * Границы поменялись — остальное у отрезка остаётся прежним.
 *
 * Стоимость, заданную руками, приходится передавать обратно строкой: пустое
 * поле означало бы «посчитать заново», и перенос блока по сетке стёр бы
 * введённую человеком сумму (БП8).
 */
function inputFrom(session: SessionView, startedAt: number, endedAt: number): SessionInput {
  return {
    taskId: session.taskId,
    projectId: session.projectId,
    isBillable: session.isBillable === 1,
    note: session.note,
    startedAt,
    endedAt,
    amount:
      session.isAmountOverridden === 1 ? toInputValue(session.amountMinor, session.currency) : '',
    tagIds: session.tags.map((tag) => tag.id)
  };
}

function dayTotal(sessions: SessionView[], key: string): string {
  const minutes = sessions
    .filter((session) => dayKey(session.startedAt) === key)
    .reduce((sum, session) => sum + session.minutes, 0);
  return minutes === 0 ? '—' : formatMinutes(minutes);
}

function Block({
  session,
  slice,
  place,
  dayHeight,
  onGrab
}: {
  session: SessionView;
  slice: DaySlice;
  place: Lane;
  dayHeight: number;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>, edge: 'start' | 'end' | null) => void;
}): ReactElement {
  const top = (slice.topMinutes / DAY_MINUTES) * dayHeight;
  const height = Math.max(14, (slice.lengthMinutes / DAY_MINUTES) * dayHeight);
  const tight = height < 34;

  const tone =
    session.isBillable === 0
      ? 'border-line bg-surface-2 text-ink-2'
      : session.state === 'invoiced'
        ? 'border-accent/70 bg-accent/25'
        : session.state === 'confirmed'
          ? 'border-ok/50 bg-ok/15'
          : 'border-accent/45 bg-accent/12';

  return (
    <div
      data-session={session.id}
      data-top={slice.topMinutes}
      data-length={slice.lengthMinutes}
      onPointerDown={(event) => onGrab(event, null)}
      title={`${formatClock(session.startedAt)}–${formatClock(
        session.endedAt ?? session.startedAt
      )} · ${session.taskTitle ?? session.projectName ?? 'без задачи'}`}
      className={`absolute cursor-grab overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[11px] leading-tight ${tone} ${
        slice.cutStart ? 'rounded-t-none' : ''
      } ${slice.cutEnd ? 'rounded-b-none' : ''}`}
      style={{
        top,
        height,
        left: `calc(${(place.lane / place.lanes) * 100}% + 2px)`,
        width: `calc(${100 / place.lanes}% - 4px)`
      }}
    >
      {/* Края для растягивания. Тонкие, но по ним и целятся. */}
      {!slice.cutStart && (
        <div
          onPointerDown={(event) => onGrab(event, 'start')}
          className="absolute inset-x-0 top-0 h-1.5 cursor-ns-resize"
        />
      )}
      {!slice.cutEnd && (
        <div
          onPointerDown={(event) => onGrab(event, 'end')}
          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
        />
      )}

      {/* Точки тегов идут перед названием: длинное название обрезается, и
          поставленные после него точки исчезли бы вместе с хвостом строки. */}
      <span className="block truncate font-medium">
        {slice.cutStart && <span className="text-ink-3">↑ </span>}
        {session.tags.length > 0 && (
          <>
            <TagDots tags={session.tags} />{' '}
          </>
        )}
        {session.taskTitle ?? session.projectName ?? 'Без задачи'}
        {slice.cutEnd && <span className="text-ink-3"> ↓</span>}
      </span>
      {!tight && (
        <span className="block truncate text-ink-2">
          {slice.cutStart ? '00:00' : formatClock(session.startedAt)}–
          {slice.cutEnd ? '00:00' : formatClock(session.endedAt ?? session.startedAt)}
          {session.note !== '' && ` · ${session.note}`}
        </span>
      )}
      {height >= 52 && (
        <span className="block truncate text-ink-3">
          {formatMinutes(session.minutes)}
          {session.isBillable === 1 &&
            (session.rateSource === 'fixed'
              ? ' · фикс. цена за задачу'
              : ` · ${formatMinor(session.amountMinor, session.currency)}`)}
          {session.isBillable === 0 && ' · не оплачивается'}
        </span>
      )}
    </div>
  );
}

/** Идущая сессия: единственное место сетки, которому нужны текущие часы. */
function RunningBlock({
  session,
  dayStart,
  dayEnd,
  dayHeight
}: {
  session: SessionView;
  dayStart: number;
  dayEnd: number;
  dayHeight: number;
}): ReactElement | null {
  const now = useNow();
  const slice = sliceForDay(session.startedAt, now, dayStart, dayEnd);
  if (slice === null) return null;

  const top = (slice.topMinutes / DAY_MINUTES) * dayHeight;
  const height = Math.max(14, (slice.lengthMinutes / DAY_MINUTES) * dayHeight);
  const paused = session.pausedAt !== null;

  return (
    <div
      className={`pointer-events-none absolute left-0.5 right-0.5 z-10 overflow-hidden rounded-md border px-1.5 py-0.5 text-[11px] leading-tight ${
        paused ? 'border-warn/60 bg-warn/15' : 'border-ok/70 bg-ok/15'
      }`}
      style={{ top, height }}
    >
      <span className="block truncate font-medium">
        {session.taskTitle ?? session.projectName ?? 'Без задачи'}
      </span>
      <span className="block truncate text-ink-2">
        {paused ? 'на паузе' : 'идёт'} · {formatMinutes(minutesFromMs(elapsedMs(session, now)))}
      </span>
    </div>
  );
}

/** Где окажется отрезок, если отпустить указатель сейчас. */
function GesturePreview({
  gesture,
  step,
  dayHeight
}: {
  gesture: Gesture;
  step: StepMinutes;
  dayHeight: number;
}): ReactElement | null {
  let startMinutes: number;
  let endMinutes: number;

  if (gesture.kind === 'create') {
    const range = rangeFromDrag(gesture.fromMinutes, gesture.toMinutes, step);
    startMinutes = range.startMinutes;
    endMinutes = range.endMinutes;
  } else if (gesture.kind === 'move') {
    if (gesture.moved < DRAG_THRESHOLD) return null;
    startMinutes = gesture.startMinutes;
    endMinutes = gesture.startMinutes + gesture.durationMs / 60_000;
  } else {
    if (gesture.moved < DRAG_THRESHOLD) return null;
    startMinutes = gesture.startMinutes;
    endMinutes = gesture.endMinutes;
  }

  const top = (startMinutes / DAY_MINUTES) * dayHeight;
  const height = ((endMinutes - startMinutes) / DAY_MINUTES) * dayHeight;

  return (
    <div
      className="pointer-events-none absolute left-0.5 right-0.5 z-10 overflow-hidden rounded-md border border-dashed border-accent bg-accent/10 px-1.5 text-[11px] text-accent"
      style={{ top, height }}
    >
      {formatMinutesOfDay(startMinutes)}–{formatMinutesOfDay(Math.min(DAY_MINUTES, endMinutes))}
      {endMinutes > DAY_MINUTES && ' (+1 день)'}
    </div>
  );
}

function NowLine({ dayHeight }: { dayHeight: number }): ReactElement {
  const now = useNow();
  const top = (minutesOfDay(now) / DAY_MINUTES) * dayHeight;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-10 border-t border-danger"
      style={{ top }}
    >
      <span className="absolute -top-1 left-0 h-2 w-2 rounded-full bg-danger" />
    </div>
  );
}
