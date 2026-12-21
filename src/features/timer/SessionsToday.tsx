import { api } from '@/api';
import { shiftRange } from '@shared/periods';
import { CalendarDialog, rangeLabel, dateLabel } from '@shared/ui/Calendar';
import { DateStepper, Pager } from '@shared/ui/PeriodToolbar';
import { useState, useEffect, type ReactElement } from 'react';
import { formatTotals, formatMinor } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { EditButton } from '@shared/ui/Navigation';
import { dayKey, formatClock, startOfDay, endOfDay } from '@shared/dates';
import { useToday } from '@/clock';
import { plainButton, smallButton } from '@shared/ui/Field';
import type { FinanceRange, SessionView } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import { createScreenState } from '../../store/screenState';
import { SessionForm } from './SessionForm';
import { matchesTime, type TimeFilter } from './TimeFilters';
import { TagDots } from '../tags/TagPicker';

const useJournalRange = createScreenState<FinanceRange | null>(null);

/** Учтённые отрезки за день или произвольный период. */
export function SessionsToday({ filter }: { filter: TimeFilter }): ReactElement {
  const { sessions, timer, day, setDay, busy, removeSession, confirmSessions } = useTimer();
  const today = useToday();
  // null — форма закрыта.
  const [form, setForm] = useState<{ row: SessionView | null } | null>(null);

  const [range, setRange] = useJournalRange();
  const [calendar, setCalendar] = useState(false);
  const [result, setResult] = useState<{
    range: FinanceRange;
    version: SessionView[];
    rows: SessionView[];
    error?: string;
  }>();
  // Неделя в хранилище не покрывает произвольный диапазон. После изменений
  // перечитываем журнал, не меняя день сетки или назначение таймера.
  useEffect(() => {
    if (!range) return;
    let active = true;
    void api()
      .sessions.list(startOfDay(range.from), endOfDay(range.to))
      .then((rows) => {
        if (active) setResult({ range, version: sessions, rows });
      })
      .catch(() => {
        if (active)
          setResult({ range, version: sessions, rows: [], error: 'Не удалось загрузить отрезки.' });
      });
    return () => {
      active = false;
    };
  }, [range, sessions]);
  const current = result?.range === range && result.version === sessions ? result : undefined;
  const dayRows = range
    ? (current?.rows ?? [])
    : sessions.filter((session) => dayKey(session.startedAt) === day);
  const rows = dayRows.filter((session) => matchesTime(session, filter));
  const filtered = !!(filter.projectId || filter.taskId);

  const closed = dayRows.filter((session) => session.endedAt !== null);
  const totalMinutes = closed.reduce((sum, session) => sum + session.minutes, 0);
  const billableMinutes = closed
    .filter((session) => session.isBillable === 1)
    .reduce((sum, session) => sum + session.minutes, 0);
  const totalAmount = formatTotals(closed.filter((session) => session.isBillable === 1));

  const drafts = closed
    .filter((session) => session.state === 'draft' && matchesTime(session, filter))
    .map((session) => session.id);

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-app border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        {range ? (
          <>
            <Pager
              label={rangeLabel(range)}
              prev="Предыдущий период"
              next="Следующий период"
              open={() => setCalendar(true)}
              back={() => setRange(shiftRange('custom', range, -1))}
              forward={() => setRange(shiftRange('custom', range, 1))}
            />
            <button className={smallButton} onClick={() => setRange(null)}>
              К дню
            </button>
          </>
        ) : (
          <>
            <DateStepper
              unit="day"
              from={day}
              today={today}
              onChange={(value) => void setDay(value)}
            />
            <button className={smallButton} onClick={() => setCalendar(true)}>
              Свой период
            </button>
          </>
        )}
        {calendar && (
          <CalendarDialog
            title="Свой период"
            initial={range ?? { from: day, to: day }}
            close={() => setCalendar(false)}
            apply={(selection) => {
              setCalendar(false);
              setRange(selection);
            }}
          />
        )}
        <span className="ml-auto text-sm text-ink-2">
          {filtered &&
            `Показано ${rows.length} из ${dayRows.length} · за весь ${range ? 'период' : 'день'} `}
          {formatMinutes(totalMinutes)}
          {billableMinutes !== totalMinutes && ` · оплачиваемого ${formatMinutes(billableMinutes)}`}
          {` · ${totalAmount}`}
        </span>

        {drafts.length > 0 && (
          <button
            className={smallButton}
            disabled={busy}
            onClick={() => void confirmSessions(drafts, true)}
          >
            {filtered ? 'подтвердить показанные' : 'подтвердить все'} ({drafts.length})
          </button>
        )}
        <button className={plainButton} onClick={() => setForm({ row: null })}>
          + вручную
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {range && !current ? (
          <p className="p-4 text-sm text-ink-3">Загрузка…</p>
        ) : current?.error ? (
          <p role="alert" className="p-4 text-sm text-danger">
            {current.error}
          </p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-ink-3">
            {range
              ? 'За выбранный период записей по заданным условиям нет.'
              : dayRows.length
                ? 'По выбранным условиям за день записей нет.'
                : 'За этот день ничего не учтено. Запустите таймер или внесите время вручную.'}
          </p>
        ) : (
          rows.map((session) => (
            <div
              key={session.id}
              className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 hover:bg-surface-2"
            >
              <div className="w-28 shrink-0 font-mono text-sm text-ink-2">
                {range && (
                  <div className="text-xs text-ink-3">{dateLabel(dayKey(session.startedAt))}</div>
                )}
                {formatClock(session.startedAt)}
                {session.endedAt !== null
                  ? `–${formatClock(session.endedAt)}`
                  : timer?.active?.pausedAt != null
                    ? ' · пауза'
                    : ' — идёт'}
              </div>

              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {session.taskTitle ?? session.projectName ?? 'Без задачи'}
                  {session.tags.length > 0 && (
                    <span className="ml-2">
                      <TagDots tags={session.tags} />
                    </span>
                  )}
                  {session.note !== '' && (
                    <span className="ml-2 text-sm font-normal text-ink-3">{session.note}</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-2 text-xs text-ink-3">
                  <span>
                    {[session.clientName, session.projectName].filter(Boolean).join(' · ') ||
                      'вне проектов'}
                  </span>
                  {session.endedAt !== null && dayKey(session.endedAt) !== day && (
                    <span className="text-warn">через полночь</span>
                  )}
                  {session.source === 'manual' && (
                    <span className="text-warn">внесено вручную</span>
                  )}
                  {session.isEdited === 1 && <span className="text-warn">правлено</span>}
                  {session.isAmountOverridden === 1 && (
                    <span className="text-warn">стоимость задана вручную</span>
                  )}
                  {session.isBillable === 0 && <span>не оплачивается</span>}
                  {session.state === 'confirmed' && <span className="text-ok">подтверждено</span>}
                  {session.state === 'invoiced' && <span className="text-accent">в отчёте</span>}
                </div>
              </div>

              <div className="w-24 shrink-0 text-right font-mono text-sm">
                {session.endedAt === null ? '—' : formatMinutes(session.minutes)}
              </div>
              <div className="w-28 shrink-0 text-right font-mono text-sm">
                {session.endedAt === null ? (
                  '—'
                ) : session.rateSource === 'included' ? (
                  <span className="font-sans text-xs text-ink-2">В цене проекта</span>
                ) : session.rateSource === 'fixed' ? (
                  <span className="font-sans text-xs text-ink-2">
                    {session.isBillable ? 'Цена за задачу' : 'Без оплаты'}
                  </span>
                ) : (
                  formatMinor(session.amountMinor, session.currency)
                )}
              </div>

              {session.endedAt !== null && session.state !== 'invoiced' && (
                <div className="flex shrink-0 gap-1">
                  <button
                    className={smallButton}
                    disabled={busy}
                    onClick={() =>
                      void confirmSessions([session.id], session.state !== 'confirmed')
                    }
                  >
                    {session.state === 'confirmed' ? 'в черновик' : 'подтвердить'}
                  </button>
                  <EditButton
                    compact
                    label="Изменить отрезок"
                    onClick={() => setForm({ row: session })}
                  />
                  <button
                    className={smallButton}
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Удалить этот отрезок?')) void removeSession(session.id);
                    }}
                  >
                    удалить
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {form !== null && (
        <SessionForm initial={form.row} day={range?.from ?? day} onClose={() => setForm(null)} />
      )}
    </section>
  );
}
