import { useState, type ReactElement } from 'react';
import { smallButton } from '@shared/ui/Field';
import { useTimer } from '../../store/timer';
import { SessionForm } from './SessionForm';
import { Icon } from '@shared/ui/Icon';
import { SessionsToday } from './SessionsToday';
import { TimerBar } from './TimerBar';
import { WeekGrid } from './WeekGrid';
import { useTimeTargets } from './TargetPicker';
import { TimeFilters, allTime } from './TimeFilters';
import { createScreenState } from '../../store/screenState';

type View = 'grid' | 'list';
const useView = createScreenState<View>('grid');
const useTimeFilter = createScreenState(allTime);

/** Экран учёта времени: таймер, сетка недели или список отрезков, разбор незакрытой сессии. */
export function TimerPage(): ReactElement {
  const { day, error, notice, dismissError, dismissNotice } = useTimer();
  const [view, setView] = useView();
  const [filter, setFilter] = useTimeFilter(view);
  const [revision, setRevision] = useState(0);
  const options = useTimeTargets(revision);

  const [manual, setManual] = useState(false);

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

      <TimerBar options={options} reloadTasks={() => setRevision((value) => value + 1)} />

      {/* Сетка показывает, как лёг день; список нужен для разбора: пометить
          подтверждённым, увидеть правки и источник отрезка. */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="view-switch">
          <button aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
            <Icon name="calendar" />
            Сетка недели
          </button>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <Icon name="list" />
            Список отрезков
          </button>
        </div>
        <TimeFilters options={options} filter={filter} onChange={setFilter} />
        {view === 'grid' && (
          <button
            className="ml-auto inline-flex items-center gap-1 text-sm text-accent"
            onClick={() => setManual(true)}
          >
            <Icon name="plus" />
            Внести время вручную
          </button>
        )}
      </div>
      {view === 'grid' ? <WeekGrid filter={filter} /> : <SessionsToday filter={filter} />}
      {manual && <SessionForm initial={null} day={day} onClose={() => setManual(false)} />}
    </div>
  );
}
