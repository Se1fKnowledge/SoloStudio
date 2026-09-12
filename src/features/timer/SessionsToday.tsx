import { useState, type ReactElement } from 'react';
import { formatMinor } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { addDays, formatClock, humanDay } from '@shared/dates';
import { useToday } from '@/clock';
import { plainButton, smallButton } from '@shared/ui/Field';
import type { SessionView } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import { SessionForm } from './SessionForm';

/** Учтённые отрезки за день: итоги, правка, подтверждение. */
export function SessionsToday(): ReactElement {
  const { sessions, day, setDay, busy, removeSession, confirmSessions } = useTimer();
  const today = useToday();
  // null — форма закрыта. «Сейчас» запоминается в момент нажатия: подставлять
  // в поля время отрисовки нельзя, да и незачем — человеку нужен тот момент,
  // когда он решил внести отрезок.
  const [form, setForm] = useState<{ row: SessionView | null; now: number } | null>(null);

  const closed = sessions.filter((session) => session.endedAt !== null);
  const totalMinutes = closed.reduce((sum, session) => sum + session.minutes, 0);
  const billableMinutes = closed
    .filter((session) => session.isBillable === 1)
    .reduce((sum, session) => sum + session.minutes, 0);
  const totalAmount = closed
    .filter((session) => session.isBillable === 1)
    .reduce((sum, session) => sum + session.amountMinor, 0);
  const currency = closed[0]?.currency ?? 'RUB';
  const drafts = closed.filter((session) => session.state === 'draft').map((session) => session.id);

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-app border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <button className={smallButton} onClick={() => void setDay(addDays(day, -1))}>
          ← день назад
        </button>
        <span className="font-medium">
          {humanDay(day)}
          {day === today && <span className="ml-2 text-xs text-ink-3">сегодня</span>}
        </span>
        <button className={smallButton} onClick={() => void setDay(addDays(day, 1))}>
          день вперёд →
        </button>
        {day !== today && (
          <button className={smallButton} onClick={() => void setDay(today)}>
            к сегодня
          </button>
        )}

        <span className="ml-auto text-sm text-ink-2">
          {formatMinutes(totalMinutes)}
          {billableMinutes !== totalMinutes && ` · оплачиваемого ${formatMinutes(billableMinutes)}`}
          {` · ${formatMinor(totalAmount, currency)}`}
        </span>

        {drafts.length > 0 && (
          <button
            className={smallButton}
            disabled={busy}
            onClick={() => void confirmSessions(drafts, true)}
          >
            подтвердить все ({drafts.length})
          </button>
        )}
        <button
          className={plainButton}
          onClick={() => setForm({ row: null, now: Date.now() })}
        >
          + вручную
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {sessions.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-ink-3">
            За этот день ничего не учтено. Запустите таймер или внесите время вручную.
          </p>
        ) : (
          sessions.map((session) => (
            <div
              key={session.id}
              className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 hover:bg-surface-2"
            >
              <div className="w-28 shrink-0 font-mono text-sm text-ink-2">
                {formatClock(session.startedAt)}
                {session.endedAt === null ? ' — идёт' : `–${formatClock(session.endedAt)}`}
              </div>

              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {session.taskTitle ?? 'Без задачи'}
                  {session.note !== '' && (
                    <span className="ml-2 text-sm font-normal text-ink-3">{session.note}</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-2 text-xs text-ink-3">
                  <span>
                    {[session.clientName, session.projectName].filter(Boolean).join(' · ') ||
                      'вне проектов'}
                  </span>
                  {session.source === 'manual' && <span className="text-warn">внесено вручную</span>}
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
                {session.endedAt === null ? '—' : formatMinor(session.amountMinor, session.currency)}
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
                  <button
                    className={smallButton}
                    onClick={() => setForm({ row: session, now: Date.now() })}
                  >
                    правка
                  </button>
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
        <SessionForm initial={form.row} now={form.now} onClose={() => setForm(null)} />
      )}
    </section>
  );
}
