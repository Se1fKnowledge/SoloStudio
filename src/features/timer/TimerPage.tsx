import { useEffect, type ReactElement } from 'react';
import { smallButton } from '@shared/ui/Field';
import { useTimer } from '../../store/timer';
import { RecoveryDialog } from './RecoveryDialog';
import { SessionsToday } from './SessionsToday';
import { TimerBar } from './TimerBar';

/** Экран учёта времени: таймер, отрезки за день и разбор незакрытой сессии. */
export function TimerPage(): ReactElement {
  const { bootstrap, error, notice, dismissError, dismissNotice } = useTimer();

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
      <SessionsToday />
      <RecoveryDialog />
    </div>
  );
}
