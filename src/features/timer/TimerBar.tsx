import { useState, type ReactElement } from 'react';
import { Icon } from '@shared/ui/Icon';
import { useNow } from '@/clock';
import { formatElapsed, elapsedMs } from '@shared/timer-math';
import { timerDisplay } from '@shared/timer-plan';
import { formatMinor } from '@shared/money';
import { formatClock } from '@shared/dates';
import { ghostButton, plainButton, primaryButton } from '@shared/ui/Field';
import type { SessionView, TimerPlan, TimerRun } from '@shared/ipc-api';
import { createScreenState } from '../../store/screenState';
import { useTimer } from '../../store/timer';
import type { TargetOptions } from './TargetPicker';
import { TimerSetup, TimerTaskSelect } from './TimerSetup';

const useLastTimer = createScreenState<{ taskId: string; plan: TimerPlan }>({
  taskId: '',
  plan: { mode: 'unlimited' }
});

function ActiveTimer({ session, run }: { session: SessionView; run: TimerRun }): ReactElement {
  const { busy, pause, resume, stop, discard } = useTimer();
  const now = useNow();
  const { label, clock, progress } = timerDisplay(session, run, now);
  const paused = session.pausedAt !== null;
  const resting = run.breakEndsAt !== null;
  const waiting = paused && !resting && session.autoPauseReason === 'break';
  const status = resting
    ? run.plan.mode === 'pomodoro' && !run.plan.autoResume
      ? 'После отдыха нажмите «Продолжить»'
      : 'После отдыха таймер продолжит работу'
    : waiting
      ? 'Ожидает продолжения'
      : session.autoPauseReason === 'idle'
        ? 'Пауза из-за простоя'
        : paused
          ? 'На паузе'
          : null;
  const rate =
    session.isBillable === 0
      ? 'Без оплаты'
      : session.rateSource === 'included'
        ? 'В цене проекта'
        : session.rateSource === 'fixed'
          ? 'Фиксированная цена'
          : session.rateMinorPerHour !== null
            ? formatMinor(session.rateMinorPerHour, session.currency) + '/ч'
            : null;
  return (
    <section
      className="running-timer rounded-app border border-line bg-surface"
      aria-label="Активный таймер"
      data-paused={paused}
    >
      <div className="timer-readout">
        <div className="text-xs font-medium">{label}</div>
        <div className="font-mono text-3xl font-semibold">{clock}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">
          {session.taskTitle ?? session.projectName ?? 'Без задачи'}
        </div>
        <div className="truncate text-xs text-ink-2">
          {[session.clientName, session.projectName, rate].filter(Boolean).join(' · ')}
        </div>
        <div className="text-xs text-ink-2">
          {run.plan.mode !== 'unlimited' || resting
            ? 'В работе ' + formatElapsed(elapsedMs(session, now))
            : 'Начало в ' + formatClock(session.startedAt)}
          {status && <span className="text-warn"> · {status}</span>}
        </div>
      </div>
      <div className="timer-controls">
        {paused ? (
          <button className={primaryButton} disabled={busy} onClick={() => void resume()}>
            <Icon name="play" size={14} />
            {resting ? 'Закончить перерыв' : 'Продолжить'}
          </button>
        ) : (
          <button className={plainButton} disabled={busy} onClick={() => void pause()}>
            <Icon name="pause" size={14} />
            Пауза
          </button>
        )}
        <button
          className={paused ? plainButton : primaryButton}
          disabled={busy}
          onClick={() => void stop()}
        >
          <Icon name="stop" size={14} />
          Остановить и учесть
        </button>
        <button
          className={ghostButton}
          disabled={busy}
          title="Отбросить отрезок целиком"
          onClick={() => {
            if (window.confirm('Отбросить текущий отрезок? Учтённое время будет потеряно.'))
              void discard();
          }}
        >
          Отбросить
        </button>
      </div>
      {progress !== null && (
        <div className="timer-progress" aria-hidden="true">
          <div style={{ width: progress * 100 + '%' }} />
        </div>
      )}
    </section>
  );
}

export function TimerBar({
  options,
  reloadTasks
}: {
  options: TargetOptions;
  reloadTasks: () => void;
}): ReactElement {
  const { timer, busy, dismissError } = useTimer();
  const [last, remember] = useLastTimer();
  const [open, setOpen] = useState(false);
  const taskId = options.tasks.some((task) => task.id === last.taskId) ? last.taskId : '';
  if (timer?.active && timer.run) return <ActiveTimer session={timer.active} run={timer.run} />;
  return (
    <section className="timer-panel flex flex-wrap items-center gap-3 rounded-app border border-line bg-surface p-4">
      <div className="font-mono text-3xl font-semibold">00:00:00</div>
      <div className="min-w-0 flex-1">
        <TimerTaskSelect
          tasks={options.tasks}
          taskId={taskId}
          onChange={(taskId) => remember({ ...last, taskId })}
        />
      </div>
      <button
        className={primaryButton}
        disabled={busy || !timer}
        onClick={() => {
          dismissError();
          setOpen(true);
        }}
      >
        <Icon name="timer" size={16} />
        Настроить таймер
      </button>
      {open && (
        <TimerSetup
          tasks={options.tasks}
          initialTask={taskId}
          initialPlan={last.plan}
          reloadTasks={reloadTasks}
          onClose={() => {
            dismissError();
            setOpen(false);
          }}
          onStarted={(taskId, plan) => {
            remember({ taskId, plan });
            setOpen(false);
          }}
        />
      )}
    </section>
  );
}
