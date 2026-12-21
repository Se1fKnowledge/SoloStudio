import { DateField } from '@shared/ui/Calendar';
import { useState, type ReactElement } from 'react';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, plainButton, primaryButton } from '@shared/ui/Field';
import { formatClock, fromLocalInput, toLocalInput } from '@shared/dates';
import { formatElapsed, elapsedMs } from '@shared/timer-math';
import { timerDisplay, workLimit } from '@shared/timer-plan';
import type { SessionView, TimerRun } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';

/**
 * Найдена незакрытая сессия (БП5).
 *
 * Приложение закрылось, пока таймер шёл, — например, выключился компьютер.
 * Учтённое время не выбрасывается молча: пользователь выбирает, продолжить
 * отсчёт или закрыть отрезок. По умолчанию предлагается момент последней
 * отметки «сессия жива».
 */
export function RecoveryDialog(): ReactElement | null {
  const { timer } = useTimer();
  const active = timer?.active ?? null;

  if (timer === null || !timer.recoveryPending || active === null || !timer.run) return null;
  // Поля формы заводятся из самой сессии, поэтому она передаётся внутрь: так
  // они заполняются ровно один раз, когда сессия уже известна.
  return <RecoveryForm session={active} run={timer.run} />;
}

function RecoveryForm({ session, run }: { session: SessionView; run: TimerRun }): ReactElement {
  const { busy, error, resolveRecovery } = useTimer();

  // Часы здесь не нужны: последняя отметка живости — и есть последний момент,
  // о котором известно, что работа шла.
  const fallback = session.lastHeartbeatAt ?? session.startedAt;
  const [endedAt, setEndedAt] = useState(() => toLocalInput(fallback));

  let end: number | null = null;
  try {
    end = endedAt === toLocalInput(fallback) ? fallback : fromLocalInput(endedAt);
  } catch {
    // Поле даты очищено или время пропущено при переводе часов.
  }
  const worked = Math.min(elapsedMs(session, fallback), workLimit(run) ?? Infinity);
  const { label, clock } = timerDisplay(session, run, fallback);
  const automaticBreak =
    run.breakEndsAt !== null && (run.plan.mode !== 'pomodoro' || run.plan.autoResume);

  return (
    <Modal title="Таймер остался запущенным">
      <p className="mb-3 text-sm text-ink-2">
        Прошлый сеанс завершился, пока шла работа над{' '}
        <span className="font-medium text-ink">{session.taskTitle ?? 'отрезком без задачи'}</span>.
        Начало — {formatClock(session.startedAt)}, последняя отметка — {formatClock(fallback)}, это{' '}
        {formatElapsed(worked)}.
      </p>
      <p className="mb-4 text-sm text-ink-3">
        {label} · {clock} на момент последней отметки.{' '}
        {automaticBreak
          ? 'После восстановления и окончания перерыва работа продолжится автоматически.'
          : session.pausedAt !== null
            ? 'Таймер был на паузе. Время паузы не учитывается.'
            : run.plan.mode === 'unlimited'
              ? 'Если продолжить, время с момента закрытия приложения войдёт в отрезок.'
              : 'Если продолжить, время с момента последней отметки не учитывается.'}
      </p>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Дата окончания">
          <DateField
            label="Дата окончания"
            value={endedAt.slice(0, 10)}
            onChange={(value) => setEndedAt(value + 'T' + endedAt.slice(11))}
          />
        </Field>
        <Field label="Время окончания">
          <input
            type="time"
            aria-label="Время окончания"
            className={inputClass}
            value={endedAt.slice(11)}
            onChange={(e) => setEndedAt(endedAt.slice(0, 11) + e.target.value)}
          />
        </Field>
      </div>

      {(error || end === null || end <= session.startedAt) && (
        <p role="alert" className="text-danger">
          {error ?? 'Проверьте время окончания'}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          className={ghostButton}
          disabled={busy}
          onClick={() => {
            if (window.confirm('Отбросить отрезок? Учтённое время будет потеряно.')) {
              void resolveRecovery('discard', null);
            }
          }}
        >
          Отбросить
        </button>
        <button
          className={plainButton}
          disabled={busy || end === null || end <= session.startedAt}
          onClick={() => void resolveRecovery('close', end)}
        >
          Закрыть отрезок
        </button>
        <button
          className={primaryButton}
          disabled={busy}
          onClick={() => void resolveRecovery('continue', null)}
        >
          {session.pausedAt === null
            ? 'Продолжить отсчёт'
            : automaticBreak
              ? 'Восстановить таймер'
              : 'Восстановить на паузе'}
        </button>
      </div>
    </Modal>
  );
}
