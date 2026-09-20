import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { combineDayTime, dayKey, formatClock } from '@shared/dates';
import { formatMinutes, minutesFromMs } from '@shared/timer-math';
import { toInputValue } from '@shared/money';
import type { SessionView, TaskPickerRow } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Ручной ввод и правка учтённого отрезка (БТ2.7, БТ2.8).
 *
 * Меняются задача, флаг оплачиваемости, описание, границы и стоимость.
 * Пустое поле стоимости означает «посчитать из времени и ставки» — так
 * соблюдается БП8: система считает сама, пока человек явно не переопределил
 * сумму, например для фиксированной оплаты.
 *
 * Время указывается в пределах суток: день один, а начало и окончание —
 * обычные часы с минутами. Если окончание не позже начала, значит работа
 * перешла через полночь, и окончание относится к следующим суткам: начал в
 * 23:00, закончил в 01:00 — это два часа работы, а не минус двадцать два.
 */
export function SessionForm({
  initial,
  day,
  startMinutes,
  endMinutes,
  onClose
}: {
  initial: SessionView | null;
  /** День, к которому относится отрезок: столбец сетки или выбранный день. */
  day: string;
  /** Предзаполнение при создании: минуты от начала суток. */
  startMinutes?: number;
  endMinutes?: number;
  onClose: () => void;
}): ReactElement {
  const { saveSession, removeSession, busy, error } = useTimer();
  const [tasks, setTasks] = useState<TaskPickerRow[]>([]);

  const [dayValue, setDayValue] = useState(() =>
    initial === null ? day : dayKey(initial.startedAt)
  );
  const [taskId, setTaskId] = useState(initial?.taskId ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [isBillable, setIsBillable] = useState(initial === null ? true : initial.isBillable === 1);
  const [from, setFrom] = useState(() =>
    initial === null ? minutesToTime(startMinutes ?? 9 * 60) : formatClock(initial.startedAt)
  );
  const [to, setTo] = useState(() =>
    initial === null
      ? minutesToTime(endMinutes ?? 10 * 60)
      : formatClock(initial.endedAt ?? initial.startedAt)
  );
  const [amount, setAmount] = useState(
    initial !== null && initial.isAmountOverridden === 1
      ? toInputValue(initial.amountMinor, initial.currency)
      : ''
  );

  useEffect(() => {
    void api()
      .tasks.listAll()
      .then(setTasks)
      .catch(() => setTasks([]));
  }, []);

  const bounds = safeBounds(dayValue, from, to);
  const crossesMidnight = bounds !== null && bounds.endedAt - bounds.startedAt > 0 && to <= from;
  const minutes = bounds === null ? 0 : minutesFromMs(bounds.endedAt - bounds.startedAt);

  return (
    <Modal title={initial === null ? 'Внести время вручную' : 'Правка отрезка'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (bounds === null) return;
          void (async () => {
            await saveSession(initial?.id ?? null, {
              taskId: taskId === '' ? null : taskId,
              isBillable,
              note,
              startedAt: bounds.startedAt,
              endedAt: bounds.endedAt,
              amount
            });
            // Закрываем только при успехе, иначе введённое пропало бы.
            if (useTimer.getState().error === null) onClose();
          })();
        }}
      >
        <Field label="Задача">
          <select className={inputClass} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">— без задачи —</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>
                {task.clientName} · {task.projectName} · {task.title}
              </option>
            ))}
          </select>
        </Field>

        <div className="grid grid-cols-3 gap-3">
          <Field label="День">
            <input
              type="date"
              className={inputClass}
              value={dayValue}
              onChange={(e) => setDayValue(e.target.value)}
            />
          </Field>
          <Field label="Начало">
            <input
              type="time"
              className={inputClass}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <Field label="Окончание">
            <input
              type="time"
              className={inputClass}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </Field>
        </div>

        <p className="mb-3 -mt-1 text-xs text-ink-3">
          {bounds === null ? (
            <span className="text-danger">Проверьте день и время.</span>
          ) : (
            <>
              Выйдет {formatMinutes(minutes)}
              {crossesMidnight && (
                <span className="text-warn"> · через полночь, окончание на следующий день</span>
              )}
            </>
          )}
        </p>

        <Field label="Описание" hint="попадёт в отчёт клиенту">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        <Field label="Стоимость" hint="пусто — посчитать из времени и ставки">
          <input className={inputClass} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>

        <label className="mb-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isBillable}
            onChange={(e) => setIsBillable(e.target.checked)}
          />
          Оплачиваемое время
        </label>

        {error !== null && <p className="mb-3 text-sm text-danger">{error}</p>}

        <div className="mt-2 flex justify-end gap-2">
          {initial !== null && (
            <button
              type="button"
              className={`${ghostButton} mr-auto text-danger`}
              disabled={busy}
              onClick={() => {
                if (window.confirm('Удалить этот отрезок?')) {
                  void (async () => {
                    await removeSession(initial.id);
                    if (useTimer.getState().error === null) onClose();
                  })();
                }
              }}
            >
              Удалить
            </button>
          )}
          <button type="button" className={ghostButton} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={primaryButton} disabled={busy || bounds === null}>
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}

function minutesToTime(minutes: number): string {
  const whole = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * Границы отрезка из дня и двух времён.
 *
 * Возвращает `null`, если поле очищено или введено неразборчивое время:
 * форма в этом случае просто не даёт сохранить, а не падает.
 */
function safeBounds(
  day: string,
  from: string,
  to: string
): { startedAt: number; endedAt: number } | null {
  try {
    const startedAt = combineDayTime(day, from);
    const sameDayEnd = combineDayTime(day, to);
    // Окончание не позже начала означает переход через полночь.
    const endedAt = sameDayEnd > startedAt ? sameDayEnd : sameDayEnd + DAY_MS;
    return Number.isFinite(startedAt) && Number.isFinite(endedAt) ? { startedAt, endedAt } : null;
  } catch {
    return null;
  }
}
