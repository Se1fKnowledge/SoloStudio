import { useState, type ReactElement } from 'react';
import { Icon } from '@shared/ui/Icon';
import { useNow } from '@/clock';
import { formatElapsed, elapsedMs } from '@shared/timer-math';
import { formatMinor } from '@shared/money';
import { formatClock } from '@shared/dates';
import { ghostButton, okButton, plainButton, primaryButton } from '@shared/ui/Field';
import type { SessionView } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import {
  NO_TARGET,
  TargetPicker,
  fixedTarget,
  type Target,
  type TargetOptions
} from './TargetPicker';

/**
 * Бегущий счётчик. Вынесен в отдельный компонент, чтобы секундный тикер
 * существовал только когда сессия идёт: на паузе и без сессии пересчитывать
 * нечего, и подписка не создаётся.
 */
function Elapsed({ session, paused }: { session: SessionView; paused: boolean }): ReactElement {
  const now = useNow();
  const shown = paused ? (session.pausedAt ?? now) : now;
  return (
    <div className={`font-mono text-3xl font-semibold ${paused ? 'text-warn' : 'text-ok'}`}>
      {formatElapsed(elapsedMs(session, shown))}
    </div>
  );
}

/**
 * Управление таймером.
 *
 * Секунды на счётчике интерфейс досчитывает сам, раз в секунду, из начала
 * сессии и накопленных пауз. Всё остальное приходит из главного процесса:
 * он может поставить таймер на паузу сам, из-за простоя или перерыва, и
 * интерфейс должен это отражать, а не спорить.
 */
export function TimerBar({ options }: { options: TargetOptions }): ReactElement {
  const { timer, busy, start, pause, resume, stop, discard } = useTimer();
  const [target, setTarget] = useState<Target>(NO_TARGET);
  const fixedTask = fixedTarget(options, target.taskId);
  const [note, setNote] = useState('');
  const [isBillable, setIsBillable] = useState(true);

  const active = timer?.active ?? null;
  const paused = active !== null && active.pausedAt !== null;

  if (active !== null) {
    return (
      <section
        className={`flex flex-wrap items-center gap-4 rounded-app border p-4 ${
          paused ? 'border-warn/40 bg-warn/5' : 'border-ok/40 bg-ok/5'
        }`}
      >
        <Elapsed session={active} paused={paused} />

        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {active.taskTitle ?? active.projectName ?? 'Без задачи'}
            {paused && (
              <span className="ml-2 text-xs text-warn">
                на паузе
                {active.autoPauseReason === 'idle' && ' — не было активности'}
                {active.autoPauseReason === 'break' && ' — перерыв'}
              </span>
            )}
          </div>
          <div className="truncate text-xs text-ink-3">
            {[active.clientName, active.projectName].filter(Boolean).join(' · ') || 'вне проектов'}
            {' · начат в '}
            {formatClock(active.startedAt)}
            {active.rateMinorPerHour !== null &&
              ` · ${formatMinor(active.rateMinorPerHour, active.currency)}/ч`}
            {active.rateSource === 'fixed' && ' · фиксированная цена за задачу'}
            {active.isBillable === 0 && ' · не оплачивается'}
          </div>
        </div>

        {paused ? (
          <button className={primaryButton} disabled={busy} onClick={() => void resume()}>
            Продолжить
          </button>
        ) : (
          <button className={plainButton} disabled={busy} onClick={() => void pause()}>
            Пауза
          </button>
        )}
        <button className={okButton} disabled={busy} onClick={() => void stop()}>
          Остановить и учесть
        </button>
        <button
          className={ghostButton}
          disabled={busy}
          title="Отбросить отрезок целиком"
          onClick={() => {
            if (window.confirm('Отбросить текущий отрезок? Учтённое время будет потеряно.')) {
              void discard();
            }
          }}
        >
          Отбросить
        </button>
      </section>
    );
  }

  return (
    <section className="timer-panel flex flex-wrap items-center gap-3 rounded-app border border-line bg-surface p-4">
      <div className="font-mono text-3xl font-semibold text-ink-3">00:00:00</div>

      {/* БТ2.7: время можно засекать без задачи и даже без проекта,
          разобрав его потом. */}
      <TargetPicker
        value={target}
        options={options}
        onChange={setTarget}
        className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 py-2"
      />

      <input
        className="w-56 rounded-lg border border-line bg-surface-2 px-3 py-2"
        placeholder="Над чем работаете?"
        aria-label="Описание работы"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />

      {fixedTask ? (
        <span className="text-sm text-ink-2">
          {fixedTask.isBillable
            ? `${formatMinor(fixedTask.fixedPriceMinor, fixedTask.currency)} за задачу`
            : 'Без оплаты'}
        </span>
      ) : (
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input
            type="checkbox"
            checked={isBillable}
            onChange={(event) => setIsBillable(event.target.checked)}
          />
          оплачивается
        </label>
      )}

      <button
        className={primaryButton}
        disabled={busy}
        onClick={() =>
          void start({ taskId: target.taskId, projectId: target.projectId, note, isBillable })
        }
      >
        <Icon name="play" size={15} /> Запустить
      </button>
    </section>
  );
}
