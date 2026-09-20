import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { useNow, useToday } from '@/clock';
import { formatMinor } from '@shared/money';
import { formatMinutes, elapsedMs, minutesFromMs } from '@shared/timer-math';
import {
  DAY_MINUTES,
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
  rangeFromDrag,
  sliceForDay,
  type DaySlice,
  type StepMinutes
} from '@shared/grid';
import { smallButton } from '@shared/ui/Field';
import type { SessionView } from '@shared/ipc-api';
import { stepOf, useTimer } from '../../store/timer';
import { SessionForm } from './SessionForm';

/**
 * Неделя в виде сетки тайм-блокинга: семь столбцов-дней, разлинованных по
 * времени от 00:00 до 00:00.
 *
 * Шаг разметки переключается кнопками слева. Он меняет и высоту часа: при
 * пятиминутном шаге час занимает втрое больше места, иначе по делению было
 * бы невозможно попасть указателем.
 *
 * Отрезок, перешедший через полночь, в базе остаётся одной записью, а здесь
 * рисуется двумя кусками — в обоих столбцах, со срезанными краями.
 */
export function WeekGrid(): ReactElement {
  const { sessions, timer, settings, weekStart, day, setWeek, setDay, setStep } = useTimer();

  const step = stepOf(settings);
  const hour = hourHeight(step);
  const dayHeight = hour * 24;
  const slotHeight = (hour * step) / 60;

  const [editing, setEditing] = useState<FormTarget | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const scroller = useRef<HTMLDivElement | null>(null);
  const scrolled = useRef(false);

  const days = [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(weekStart, offset));
  const closed = sessions.filter((session) => session.endedAt !== null);
  const active = timer?.active ?? null;
  const today = useToday();

  // Первый показ открываем там, где на этой неделе есть работа: у кого-то
  // день начинается в шесть утра, у кого-то в полдень. Пусто — показываем
  // рабочее утро, а не пустую ночь.
  const earliest = closed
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
  const weekAmount = closed
    .filter((session) => days.includes(dayKey(session.startedAt)) && session.isBillable === 1)
    .reduce((sum, session) => sum + session.amountMinor, 0);
  const currency = closed[0]?.currency ?? 'RUB';

  function minutesAt(event: ReactPointerEvent<HTMLDivElement>): number {
    const rect = event.currentTarget.getBoundingClientRect();
    return ((event.clientY - rect.top) / rect.height) * DAY_MINUTES;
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
          за неделю {formatMinutes(weekMinutes)}
          {` · ${formatMinor(weekAmount, currency)}`}
        </span>
      </header>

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

              return (
                <div
                  key={key}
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
                    const minutes = minutesAt(event);
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDrag({ day: key, from: minutes, to: minutes });
                  }}
                  onPointerMove={(event) => {
                    if (drag === null || drag.day !== key) return;
                    setDrag({ ...drag, to: minutesAt(event) });
                  }}
                  onPointerUp={(event) => {
                    if (drag === null || drag.day !== key) return;
                    const range = rangeFromDrag(drag.from, minutesAt(event), step);
                    setDrag(null);
                    setEditing({ row: null, day: key, ...range });
                  }}
                  onPointerCancel={() => setDrag(null)}
                >
                  {closed.map((session) => {
                    const slice = sliceForDay(
                      session.startedAt,
                      session.endedAt ?? dayStart,
                      dayStart,
                      dayEnd
                    );
                    if (slice === null) return null;
                    return (
                      <Block
                        key={session.id}
                        session={session}
                        slice={slice}
                        dayHeight={dayHeight}
                        onOpen={() => setEditing({ row: session, day: key })}
                      />
                    );
                  })}

                  {active !== null && (
                    <RunningBlock session={active} dayStart={dayStart} dayEnd={dayEnd} dayHeight={dayHeight} />
                  )}

                  {drag !== null && drag.day === key && (
                    <DragPreview drag={drag} step={step} dayHeight={dayHeight} />
                  )}

                  {key === today && <NowLine dayStart={dayStart} dayHeight={dayHeight} />}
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

interface Drag {
  day: string;
  from: number;
  to: number;
}

interface FormTarget {
  row: SessionView | null;
  day: string;
  startMinutes?: number;
  endMinutes?: number;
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
  dayHeight,
  onOpen
}: {
  session: SessionView;
  slice: DaySlice;
  dayHeight: number;
  onOpen: () => void;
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
    <button
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onOpen}
      title={`${formatClock(session.startedAt)}–${formatClock(session.endedAt ?? session.startedAt)} · ${
        session.taskTitle ?? 'без задачи'
      }`}
      data-session={session.id}
      data-top={slice.topMinutes}
      data-length={slice.lengthMinutes}
      className={`absolute left-0.5 right-0.5 overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[11px] leading-tight ${tone} ${
        slice.cutStart ? 'rounded-t-none' : ''
      } ${slice.cutEnd ? 'rounded-b-none' : ''}`}
      style={{ top, height }}
    >
      <span className="block truncate font-medium">
        {slice.cutStart && <span className="text-ink-3">↑ </span>}
        {session.taskTitle ?? 'Без задачи'}
        {slice.cutEnd && <span className="text-ink-3"> ↓</span>}
      </span>
      {!tight && (
        <span className="block truncate text-ink-2">
          {formatMinutesOfDay(slice.topMinutes)}–{formatMinutesOfDay(slice.topMinutes + slice.lengthMinutes)}
          {session.note !== '' && ` · ${session.note}`}
        </span>
      )}
      {height >= 52 && (
        <span className="block truncate text-ink-3">
          {formatMinutes(session.minutes)}
          {session.isBillable === 1 && ` · ${formatMinor(session.amountMinor, session.currency)}`}
          {session.isBillable === 0 && ' · не оплачивается'}
        </span>
      )}
    </button>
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
      className={`pointer-events-none absolute left-0.5 right-0.5 overflow-hidden rounded-md border px-1.5 py-0.5 text-[11px] leading-tight ${
        paused ? 'border-warn/60 bg-warn/15' : 'border-ok/70 bg-ok/15'
      }`}
      style={{ top, height }}
    >
      <span className="block truncate font-medium">{session.taskTitle ?? 'Без задачи'}</span>
      <span className="block truncate text-ink-2">
        {paused ? 'на паузе' : 'идёт'} · {formatMinutes(minutesFromMs(elapsedMs(session, now)))}
      </span>
    </div>
  );
}

function DragPreview({
  drag,
  step,
  dayHeight
}: {
  drag: Drag;
  step: StepMinutes;
  dayHeight: number;
}): ReactElement {
  const range = rangeFromDrag(drag.from, drag.to, step);
  const top = (range.startMinutes / DAY_MINUTES) * dayHeight;
  const height = ((range.endMinutes - range.startMinutes) / DAY_MINUTES) * dayHeight;

  return (
    <div
      className="pointer-events-none absolute left-0.5 right-0.5 rounded-md border border-dashed border-accent bg-accent/10 px-1.5 text-[11px] text-accent"
      style={{ top, height }}
    >
      {formatMinutesOfDay(range.startMinutes)}–{formatMinutesOfDay(range.endMinutes)}
    </div>
  );
}

function NowLine({ dayStart, dayHeight }: { dayStart: number; dayHeight: number }): ReactElement {
  const now = useNow();
  const top = ((now - dayStart) / (DAY_MINUTES * 60_000)) * dayHeight;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-10 border-t border-danger"
      style={{ top }}
    >
      <span className="absolute -top-1 left-0 h-2 w-2 rounded-full bg-danger" />
    </div>
  );
}
