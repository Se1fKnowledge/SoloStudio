import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { fromLocalInput, toLocalInput } from '@shared/dates';
import { toInputValue } from '@shared/money';
import type { SessionView, TaskPickerRow } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';

/**
 * Ручной ввод и правка учтённого отрезка (БТ2.7, БТ2.8).
 *
 * Меняются задача, флаг оплачиваемости, описание, границы и стоимость.
 * Пустое поле стоимости означает «посчитать из времени и ставки» — так
 * соблюдается БП8: система считает сама, пока человек явно не переопределил
 * сумму, например для фиксированной оплаты.
 *
 * `now` передаёт вызывающий экран из обработчика нажатия: для нового отрезка
 * поля времени заполняются этим моментом.
 */
export function SessionForm({
  initial,
  now,
  onClose
}: {
  initial: SessionView | null;
  now: number;
  onClose: () => void;
}): ReactElement {
  const { saveSession, busy, error } = useTimer();
  const [tasks, setTasks] = useState<TaskPickerRow[]>([]);

  const [taskId, setTaskId] = useState(initial?.taskId ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [isBillable, setIsBillable] = useState(initial === null ? true : initial.isBillable === 1);
  const [startedAt, setStartedAt] = useState(
    toLocalInput(initial?.startedAt ?? now - 60 * 60 * 1000)
  );
  const [endedAt, setEndedAt] = useState(toLocalInput(initial?.endedAt ?? now));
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

  return (
    <Modal title={initial === null ? 'Внести время вручную' : 'Правка отрезка'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void (async () => {
            await saveSession(initial?.id ?? null, {
              taskId: taskId === '' ? null : taskId,
              isBillable,
              note,
              startedAt: fromLocalInput(startedAt),
              endedAt: fromLocalInput(endedAt),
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

        <div className="grid grid-cols-2 gap-3">
          <Field label="Начало">
            <input
              type="datetime-local"
              className={inputClass}
              value={startedAt}
              onChange={(e) => setStartedAt(e.target.value)}
            />
          </Field>
          <Field label="Окончание">
            <input
              type="datetime-local"
              className={inputClass}
              value={endedAt}
              onChange={(e) => setEndedAt(e.target.value)}
            />
          </Field>
        </div>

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
          <button type="button" className={ghostButton} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={primaryButton} disabled={busy}>
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}
