import { useState, type ReactElement } from 'react';
import type { PomodoroPlan, TaskPickerRow, TimerPlan } from '@shared/ipc-api';
import { formatMinor } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { defaultPomodoro, pomodoroTotals, restMinutes, timerPlanError } from '@shared/timer-plan';
import { ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { Icon } from '@shared/ui/Icon';
import { Modal } from '@shared/ui/Modal';
import { useTimer } from '../../store/timer';
import { TaskForm } from '../catalog/forms';

const modes = [
  { mode: 'unlimited', label: 'Без ограничения', icon: 'infinity' },
  { mode: 'countdown', label: 'На время', icon: 'timer' },
  { mode: 'pomodoro', label: 'Pomodoro', icon: 'focus' }
] as const;

export function TimerTaskSelect({
  tasks,
  taskId,
  onChange,
  dialog = false
}: {
  tasks: TaskPickerRow[];
  taskId: string;
  onChange: (id: string) => void;
  dialog?: boolean;
}): ReactElement {
  return (
    <select
      className={inputClass}
      aria-label={dialog ? 'Задача для запуска' : 'Задача таймера'}
      data-initial-focus={dialog ? true : undefined}
      value={taskId}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" disabled>
        {tasks.length ? 'Выберите задачу' : 'Пока нет задач'}
      </option>
      {tasks.map((task) => (
        <option key={task.id} value={task.id}>
          {task.title} · {task.projectName} · {task.clientName}
        </option>
      ))}
    </select>
  );
}

const plurals = new Intl.PluralRules('ru');
function intervalWord(count: number): string {
  const form = plurals.select(count);
  return form === 'one' ? 'интервал' : form === 'few' ? 'интервала' : 'интервалов';
}

function NumberField({
  label,
  value,
  change,
  suffix
}: {
  label: string;
  value: number;
  suffix?: string;
  change: (value: number) => void;
}): ReactElement {
  return (
    <label className="timer-number">
      {label}
      <span>
        <input
          type="number"
          aria-label={label}
          min={1}
          step={1}
          value={Number.isFinite(value) ? value : ''}
          onChange={(event) => change(event.target.valueAsNumber)}
          className={inputClass}
        />
        {suffix}
      </span>
    </label>
  );
}

function Rhythm({ plan }: { plan: PomodoroPlan }): ReactElement {
  const { work, rest } = pomodoroTotals(plan);
  const shown = Math.min(plan.cycles, 12);
  return (
    <div className="pomodoro-preview">
      <div className="flex items-center justify-between gap-3">
        <span>
          <Icon name="focus" size={14} />
          {formatMinutes(work)} работы
        </span>
        <span>
          <Icon name="coffee" size={14} />
          {formatMinutes(rest)} отдыха
        </span>
      </div>
      <div className="pomodoro-strip" aria-hidden="true">
        {Array.from({ length: shown }, (_, i) => (
          <div
            key={i}
            style={{
              flex: plan.focusMinutes + (i + 1 < plan.cycles ? restMinutes(plan, i + 1) : 0)
            }}
          >
            <i style={{ flex: plan.focusMinutes }} />
            {i + 1 < plan.cycles && <i style={{ flex: restMinutes(plan, i + 1) }} />}
          </div>
        ))}
        {plan.cycles > shown && <span>+{plan.cycles - shown}</span>}
      </div>
    </div>
  );
}

export function TimerSetup({
  tasks,
  initialTask,
  initialPlan,
  onStarted,
  reloadTasks,
  onClose
}: {
  tasks: TaskPickerRow[];
  initialTask: string;
  initialPlan: TimerPlan;
  onStarted: (taskId: string, plan: TimerPlan) => void;
  reloadTasks: () => void;
  onClose: () => void;
}): ReactElement {
  const { start, busy, error, settings, dismissError } = useTimer();
  const [taskId, setTaskId] = useState(initialTask);
  const [adding, setAdding] = useState(false);
  const [mode, select] = useState<TimerPlan['mode']>(initialPlan.mode);
  const [duration, setDuration] = useState(
    initialPlan.mode === 'countdown' ? initialPlan.minutes : 60
  );
  const [pomo, setPomo] = useState<PomodoroPlan>(
    initialPlan.mode === 'pomodoro' ? { ...initialPlan, autoResume: false } : defaultPomodoro
  );
  const [note, setNote] = useState('');
  const [billable, setBillable] = useState<boolean>();
  const task = tasks.find((row) => row.id === taskId);
  const paid = billable ?? task?.isBillable === 1;
  const plan: TimerPlan =
    mode === 'pomodoro' ? pomo : mode === 'countdown' ? { mode, minutes: duration } : { mode };
  const problem = timerPlanError(plan);
  const canStart = !!task && !problem && !busy && !adding;

  function chooseTask(id: string): void {
    setTaskId(id);
    setBillable(undefined);
    dismissError();
  }

  async function launch(): Promise<void> {
    if (!canStart) return;
    await start({ taskId, confirmed: true, plan, note, isBillable: paid });
    if (useTimer.getState().timer?.active) onStarted(taskId, plan);
  }

  return (
    <Modal title="Запуск таймера" onClose={busy ? undefined : onClose}>
      <div className="timer-setup">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Задача</h3>
          <button
            type="button"
            className="flex items-center gap-1 text-xs font-medium text-accent"
            onClick={() => setAdding(true)}
          >
            <Icon name="plus" size={15} />
            Новая задача
          </button>
        </div>
        <TimerTaskSelect tasks={tasks} taskId={taskId} onChange={chooseTask} dialog />
        {task ? (
          <div className="flex items-center justify-between gap-3 text-xs text-ink-2">
            <span className="min-w-0 truncate">
              {task.payment !== 'hourly'
                ? 'В журнал попадёт только время'
                : !paid
                  ? 'Без оплаты'
                  : task.rateMinorPerHour === null
                    ? 'Ставка не задана'
                    : formatMinor(task.rateMinorPerHour, task.currency) + ' в час'}
            </span>
            {task.payment !== 'hourly' ? (
              <span className="shrink-0">
                {task.payment === 'included'
                  ? 'В цене проекта'
                  : task.isBillable
                    ? formatMinor(task.fixedPriceMinor, task.currency) + ' за задачу'
                    : 'Без оплаты'}
              </span>
            ) : (
              <label className="flex shrink-0 items-center gap-2">
                <input
                  type="checkbox"
                  checked={paid}
                  onChange={(event) => setBillable(event.target.checked)}
                />
                Оплачиваемое время
              </label>
            )}
          </div>
        ) : (
          <p className="text-xs text-ink-2">
            {tasks.length
              ? 'Для запуска выберите задачу.'
              : 'Создайте задачу здесь или внесите время вручную.'}
          </p>
        )}

        <div className="timer-modes" role="group" aria-label="Режим таймера">
          {modes.map((item) => (
            <button
              type="button"
              key={item.mode}
              aria-pressed={mode === item.mode}
              onClick={() => select(item.mode)}
            >
              <Icon name={item.icon} size={16} />
              {item.label}
            </button>
          ))}
        </div>

        {mode === 'unlimited' && (
          <p className="text-sm text-ink-2">Таймер будет идти, пока вы его не остановите.</p>
        )}
        {mode === 'countdown' && (
          <>
            <div className="timer-duration">
              <NumberField label="Время работы, мин" value={duration} change={setDuration} />
              {[15, 25, 45, 60, 90].map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={minutes === duration}
                  onClick={() => setDuration(minutes)}
                >
                  {minutes} мин
                </button>
              ))}
            </div>
            {!problem && (
              <p className="text-xs text-ink-2">
                Через {formatMinutes(duration)} работы таймер остановится. Паузы не входят в отсчёт.
              </p>
            )}
          </>
        )}
        {mode !== 'pomodoro' && !!settings?.breakEveryMinutes && (
          <p className="text-xs text-ink-2">
            Перерыв на {formatMinutes(settings.breakDurationMinutes)} каждые{' '}
            {formatMinutes(settings.breakEveryMinutes)} работы.
          </p>
        )}
        {mode === 'pomodoro' && (
          <>
            <div className="pomodoro-fields">
              <NumberField
                label="Фокус, мин"
                value={pomo.focusMinutes}
                change={(focusMinutes) => setPomo({ ...pomo, focusMinutes })}
              />
              <NumberField
                label="Всего интервалов"
                value={pomo.cycles}
                change={(cycles) => setPomo({ ...pomo, cycles })}
              />
              <NumberField
                label="Короткий отдых, мин"
                value={pomo.shortMinutes}
                change={(shortMinutes) => setPomo({ ...pomo, shortMinutes })}
              />
              <NumberField
                label="Длинный отдых, мин"
                value={pomo.longMinutes}
                change={(longMinutes) => setPomo({ ...pomo, longMinutes })}
              />
              <NumberField
                label="Длинный отдых через"
                suffix={intervalWord(pomo.longEvery)}
                value={pomo.longEvery}
                change={(longEvery) => setPomo({ ...pomo, longEvery })}
              />
            </div>
            {!problem && <Rhythm plan={pomo} />}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pomo.autoResume}
                onChange={(event) => setPomo({ ...pomo, autoResume: event.target.checked })}
              />
              Автоматически продолжать после перерыва
            </label>
            <p className="text-xs text-ink-2">
              {pomo.autoResume
                ? 'После отдыха новый интервал начнётся сам.'
                : 'После отдыха нажмите «Продолжить». Пока вы не вернулись, время не учитывается.'}
            </p>
          </>
        )}
        {problem && (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
        <input
          className={inputClass}
          placeholder="Описание работы (необязательно)"
          aria-label="Описание работы"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="form-actions flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-ink-3">
            {settings?.idlePauseMinutes
              ? 'Автопауза после ' + formatMinutes(settings.idlePauseMinutes) + ' простоя'
              : 'Автопауза отключена'}
          </span>
          <button type="button" className={ghostButton} disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button
            type="button"
            className={primaryButton}
            disabled={!canStart}
            onClick={() => void launch()}
          >
            <Icon name="play" size={15} />
            Запустить таймер
          </button>
        </div>
      </div>
      {adding && (
        <TaskForm
          initial={null}
          projectId={task?.projectId ?? null}
          allowProjectChoice
          onCreated={(row) => {
            chooseTask(row.id);
            reloadTasks();
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </Modal>
  );
}
