import { useState, type ReactElement } from 'react';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, plainButton, primaryButton } from '@shared/ui/Field';
import { formatClock, fromLocalInput, toLocalInput } from '@shared/dates';
import { formatElapsed, elapsedMs } from '@shared/timer-math';
import type { SessionView } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';

/**
 * Найдена незакрытая сессия (БП5).
 *
 * Приложение закрылось, пока таймер шёл, — например, выключился компьютер.
 * Учтённое время не выбрасывается молча: пользователь выбирает, продолжить
 * отсчёт или закрыть отрезок. По умолчанию предлагается момент последней
 * отметки «сессия жива»: дальше него работа точно не шла.
 */
export function RecoveryDialog(): ReactElement | null {
  const { timer } = useTimer();
  const active = timer?.active ?? null;

  if (timer === null || !timer.recoveryPending || active === null) return null;
  // Поля формы заводятся из самой сессии, поэтому она передаётся внутрь: так
  // они заполняются ровно один раз, когда сессия уже известна.
  return <RecoveryForm session={active} />;
}

function RecoveryForm({ session }: { session: SessionView }): ReactElement {
  const { busy, resolveRecovery } = useTimer();

  // Часы здесь не нужны: последняя отметка живости — и есть последний момент,
  // о котором известно, что работа шла.
  const fallback = session.lastHeartbeatAt ?? session.startedAt;
  const [endedAt, setEndedAt] = useState(() => toLocalInput(fallback));

  const worked = elapsedMs({ ...session, endedAt: fallback, pausedAt: null }, fallback);

  return (
    <Modal title="Таймер остался запущенным" onClose={() => void resolveRecovery('continue', null)}>
      <p className="mb-3 text-sm text-ink-2">
        Прошлый сеанс завершился, пока шла работа над{' '}
        <span className="font-medium text-ink">{session.taskTitle ?? 'отрезком без задачи'}</span>.
        Начало — {formatClock(session.startedAt)}, последняя отметка —{' '}
        {formatClock(fallback)}, это {formatElapsed(worked)}.
      </p>
      <p className="mb-4 text-sm text-ink-3">Время не потеряно. Выберите, что с ним сделать.</p>

      <Field label="Если закрывать — каким временем">
        <input
          type="datetime-local"
          className={inputClass}
          value={endedAt}
          onChange={(event) => setEndedAt(event.target.value)}
        />
      </Field>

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
          disabled={busy}
          onClick={() => void resolveRecovery('close', fromLocalInput(endedAt))}
        >
          Закрыть отрезок
        </button>
        <button
          className={primaryButton}
          disabled={busy}
          onClick={() => void resolveRecovery('continue', null)}
        >
          Продолжить отсчёт
        </button>
      </div>
    </Modal>
  );
}
