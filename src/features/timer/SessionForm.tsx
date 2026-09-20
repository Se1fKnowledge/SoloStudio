import { useState, type ReactElement } from 'react';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { combineDayTime, dayKey, formatClock } from '@shared/dates';
import { formatMinutes, minutesFromMs } from '@shared/timer-math';
import { toInputValue } from '@shared/money';
import type { SessionView } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import { NO_TARGET, TargetPicker, type Target } from './TargetPicker';
import { TagPicker } from '../tags/TagPicker';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Ручной ввод и правка учтённого отрезка (БТ2.7, БТ2.8).
 *
 * Меняется всё, что перечислено в БТ2.8: задача или проект целиком, теги,
 * флаг оплачиваемости, описание, начало, окончание, длительность и стоимость.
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

  const [dayValue, setDayValue] = useState(() =>
    initial === null ? day : dayKey(initial.startedAt)
  );
  const [target, setTarget] = useState<Target>(() =>
    initial === null ? NO_TARGET : { taskId: initial.taskId, projectId: initial.projectId }
  );
  const [tagIds, setTagIds] = useState<string[]>(() =>
    initial === null ? [] : initial.tags.map((tag) => tag.id)
  );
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

  const bounds = safeBounds(dayValue, from, to);
  const crossesMidnight = bounds !== null && to <= from;
  const minutes = bounds === null ? 0 : minutesFromMs(bounds.endedAt - bounds.startedAt);

  return (
    <Modal title={initial === null ? 'Внести время вручную' : 'Правка отрезка'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (bounds === null) return;
          void (async () => {
            await saveSession(initial?.id ?? null, {
              taskId: target.taskId,
              projectId: target.projectId,
              isBillable,
              note,
              startedAt: bounds.startedAt,
              endedAt: bounds.endedAt,
              amount,
              tagIds
            });
            // Закрываем только при успехе, иначе введённое пропало бы.
            if (useTimer.getState().error === null) onClose();
          })();
        }}
      >
        <Field label="Задача или проект">
          <TargetPicker value={target} onChange={setTarget} className={inputClass} />
        </Field>

        <div className="grid grid-cols-4 gap-3">
          <Field label="День">
            <input
              type="date"
              className={inputClass}
              value={dayValue}
              onChange={(event) => setDayValue(event.target.value)}
            />
          </Field>
          <Field label="Начало">
            <input
              type="time"
              className={inputClass}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </Field>
          <Field label="Окончание">
            <input
              type="time"
              className={inputClass}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </Field>
          {/* БТ2.8 требует правки и общей длительности, а не только границ:
              «работал два часа» помнится лучше, чем «закончил в 17:23». */}
          <Field label="Длительность">
            <input
              className={inputClass}
              value={durationText(minutes)}
              onChange={(event) => {
                const wanted = parseDuration(event.target.value);
                if (wanted === null || bounds === null) return;
                setTo(minutesToTime((startOfDayMinutes(from) + wanted) % (24 * 60)));
              }}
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

        <TagPicker selected={tagIds} onChange={setTagIds} />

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

function startOfDayMinutes(time: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  return match === null ? 0 : Number(match[1]) * 60 + Number(match[2]);
}

/** Минуты → «2:30». Так длительность и читается, и вводится. */
function durationText(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** «2:30» или «150» → минуты. `null` — введено что-то нечитаемое. */
function parseDuration(value: string): number | null {
  const clean = value.trim();
  const withColon = /^(\d{1,2}):(\d{1,2})$/.exec(clean);
  if (withColon !== null) {
    return Number(withColon[1]) * 60 + Number(withColon[2]);
  }
  if (/^\d{1,4}$/.test(clean)) return Number(clean);
  return null;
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
