import { useEffect, useState, type ReactElement } from 'react';
import { smallButton } from '@shared/ui/Field';
import { useTimer } from '../../store/timer';
import { RecoveryDialog } from './RecoveryDialog';
import { SessionsToday } from './SessionsToday';
import { TimerBar } from './TimerBar';
import { WeekGrid } from './WeekGrid';

type View = 'grid' | 'list';

/** Экран учёта времени: таймер, сетка недели или список дня, разбор незакрытой сессии. */
export function TimerPage(): ReactElement {
  const { bootstrap, error, notice, dismissError, dismissNotice } = useTimer();
  const [view, setView] = useState<View>('grid');

  useEffect(() => {
    void bootstrap();
    // Один раз при появлении экрана: дальше состояние обновляют операции и
    // события из главного процесса.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {error !== null && (
        <div className="flex items-start gap-3 rounded-app border border-line bg-danger/10 px-4 py-3 text-sm">
          <span className="flex-1 text-danger">{error}</span>
          <button className={smallButton} onClick={dismissError}>
            скрыть
          </button>
        </div>
      )}

      {notice !== null && (
        <div className="flex items-start gap-3 rounded-app border border-line bg-warn/10 px-4 py-3 text-sm">
          <span className="flex-1 text-warn">{notice}</span>
          <button className={smallButton} onClick={dismissNotice}>
            понятно
          </button>
        </div>
      )}

      <TimerBar />

      {/* Сетка показывает, как лёг день; список нужен для разбора: пометить
          подтверждённым, увидеть правки и источник отрезка. */}
      <div className="flex items-center gap-1 self-start rounded-lg border border-line bg-surface p-1">
        {(['grid', 'list'] as const).map((value) => (
          <button
            key={value}
            onClick={() => setView(value)}
            className={`rounded px-3 py-1 text-xs ${
              view === value ? 'bg-accent/15 font-medium text-accent' : 'text-ink-2 hover:bg-surface-2'
            }`}
          >
            {value === 'grid' ? 'Сетка недели' : 'Список за день'}
          </button>
        ))}
      </div>

      {view === 'grid' ? <WeekGrid /> : <SessionsToday />}
      <RecoveryDialog />
    </div>
  );
}
