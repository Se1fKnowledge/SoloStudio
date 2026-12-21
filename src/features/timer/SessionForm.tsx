import { MoneyInput } from '@shared/ui/MoneyInput';
import { DateField } from '@shared/ui/Calendar';
import { useState, type ReactElement } from 'react';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { addDays, combineDayTime, dayKey, formatClock, formatMinutesOfDay } from '@shared/dates';
import { formatMinutes, minutesFromMs } from '@shared/timer-math';
import { formatMinor, toInputValue } from '@shared/money';
import type { SessionView } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import { lockedRate } from '@shared/project-billing';
import { NO_TARGET, TargetPicker, useTimeTargets, fixedTarget, type Target } from './TargetPicker';
import { TagPicker } from '../tags/TagPicker';

/**
 * Ручной ввод и правка учтённого отрезка (БТ2.7, БТ2.8).
 *
 * Меняется всё, что перечислено в БТ2.8: задача или проект целиком, теги,
 * флаг оплачиваемости, описание, начало, окончание, длительность и стоимость.
 * У почасовой работы пустая стоимость означает расчёт по ставке.
 * У фиксированной цена задаётся только в задаче.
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
  const { saveSession, removeSession, refresh, busy, error } = useTimer();

  const [dayValue, setDayValue] = useState(() =>
    initial === null ? day : dayKey(initial.startedAt)
  );
  const [target, setTarget] = useState<Target>(() =>
    initial === null ? NO_TARGET : { taskId: initial.taskId, projectId: initial.projectId }
  );
  const defaultCurrency = useTimer((state) => state.settings?.defaultCurrency);
  const options = useTimeTargets();
  const fixedTask = fixedTarget(options, target.taskId);
  // При правке старого отрезка сохраняется его снимок, пока не сменили задачу.
  const sameTask =
    initial !== null &&
    initial.taskId === target.taskId &&
    (target.taskId !== null || initial.projectId === target.projectId);
  const source = sameTask
    ? initial.rateSource
    : target.taskId
      ? options.tasks.find((t) => t.id === target.taskId)?.payment
      : options.projects.find((p) => p.id === target.projectId)?.billingMode === 'fixed'
        ? 'included'
        : null;
  const fixed = lockedRate(source);
  const [tagIds, setTagIds] = useState<string[]>(() =>
    initial === null ? [] : initial.tags.map((tag) => tag.id)
  );
  const [note, setNote] = useState(initial?.note ?? '');
  const [isBillable, setIsBillable] = useState(initial === null ? true : initial.isBillable === 1);
  const [from, setFrom] = useState(() =>
    initial === null ? formatMinutesOfDay(startMinutes ?? 9 * 60) : formatClock(initial.startedAt)
  );
  const [to, setTo] = useState(() =>
    initial === null
      ? formatMinutesOfDay(endMinutes ?? 10 * 60)
      : formatClock(initial.endedAt ?? initial.startedAt)
  );
  const [amount, setAmount] = useState(
    initial !== null && initial.isAmountOverridden === 1
      ? toInputValue(initial.amountMinor, initial.currency)
      : ''
  );

  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [durationOverride, setDurationOverride] = useState<number | null>(null);
  const [tagPending, setTagPending] = useState(false);
  const pausedMs = initial?.pausedMs ?? 0;
  const bounds = safeBounds(dayValue, from, to, initial, durationOverride);
  const crossesMidnight = bounds !== null && dayKey(bounds.endedAt) !== dayValue;
  const minutes =
    bounds === null ? 0 : minutesFromMs(Math.max(0, bounds.endedAt - bounds.startedAt - pausedMs));
  const invalidDuration =
    durationDraft !== null && (parseDuration(durationDraft) !== minutes || minutes === 0);
  function resetDuration(): void {
    setDurationDraft(null);
    setDurationOverride(null);
  }

  return (
    <Modal title={initial === null ? 'Внести время вручную' : 'Правка отрезка'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (bounds === null || invalidDuration || tagPending) return;
          void (async () => {
            await saveSession(initial?.id ?? null, {
              taskId: target.taskId,
              projectId: target.projectId,
              isBillable,
              note,
              startedAt: bounds.startedAt,
              endedAt: bounds.endedAt,
              amount: fixed ? '' : amount,
              tagIds
            });
            // Закрываем только при успехе, иначе введённое пропало бы.
            if (useTimer.getState().error === null) onClose();
          })();
        }}
      >
        <Field label="Задача или проект">
          <TargetPicker
            value={target}
            options={options}
            onChange={setTarget}
            className={inputClass}
          />
        </Field>

        <div className="grid grid-cols-4 gap-3">
          <Field label="День">
            <DateField
              label="День работы"
              value={dayValue}
              onChange={(day) => {
                resetDuration();
                setDayValue(day);
              }}
            />
          </Field>
          <Field label="Начало">
            <input
              type="time"
              className={inputClass}
              value={from}
              onChange={(event) => {
                resetDuration();
                setFrom(event.target.value);
              }}
            />
          </Field>
          <Field label="Окончание">
            <input
              type="time"
              className={inputClass}
              value={to}
              onChange={(event) => {
                resetDuration();
                setTo(event.target.value);
              }}
            />
          </Field>
          {/* БТ2.8 требует правки и общей длительности, а не только границ:
              «работал два часа» помнится лучше, чем «закончил в 17:23». */}
          <Field label="Длительность">
            <input
              className={inputClass}
              value={durationDraft ?? durationText(minutes)}
              placeholder="1:30"
              onBlur={() => {
                if (!invalidDuration) setDurationDraft(null);
              }}
              onChange={(event) => {
                const value = event.target.value;
                setDurationDraft(value);
                const wanted = parseDuration(value);
                if (wanted === null || wanted <= 0 || !bounds) return;
                setDurationOverride(wanted);
                setTo(formatClock(bounds.startedAt + pausedMs + wanted * 60_000));
              }}
            />
          </Field>
        </div>

        <p className="mb-3 -mt-1 text-xs text-ink-3">
          {bounds === null ? (
            <span className="text-danger">
              Проверьте день и время. При переводе часов некоторые минуты могут отсутствовать.
            </span>
          ) : invalidDuration ? (
            <span className="text-danger">Введите длительность в минутах или в формате Ч:ММ.</span>
          ) : (
            <>
              Выйдет {formatMinutes(minutes)}
              {pausedMs > 0 && ' · паузы вычтены'}
              {crossesMidnight && (
                <span className="text-warn"> · окончание {dayKey(bounds.endedAt)}</span>
              )}
            </>
          )}
        </p>

        <TagPicker
          scope="session"
          onCatalogChange={() => void refresh()}
          onPending={setTagPending}
          selected={tagIds}
          onChange={setTagIds}
        />

        <Field label="Описание" hint="попадёт в отчёт клиенту">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        {fixed ? (
          <p className="mb-3 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-2">
            {source === 'fixed' && fixedTask?.isBillable === 1 && (
              <strong className="block text-ink">
                {formatMinor(fixedTask.fixedPriceMinor, fixedTask.currency)} за задачу
              </strong>
            )}
            {source === 'included'
              ? 'Время уже входит в стоимость проекта.'
              : source === 'free' || fixedTask?.isBillable === 0
                ? 'Задача без оплаты. Сохранится только время.'
                : 'Учитываем только время. Цена задачи начисляется один раз в статусе «Готово».'}
          </p>
        ) : (
          <>
            <Field label="Стоимость" hint="пусто — посчитать из времени и ставки">
              <MoneyInput
                code={
                  sameTask
                    ? initial.currency
                    : (options.tasks.find((t) => t.id === target.taskId)?.currency ??
                      options.projects.find((p) => p.id === target.projectId)?.currency ??
                      defaultCurrency)
                }
                value={amount}
                onChange={setAmount}
              />
            </Field>

            <label className="mb-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isBillable}
                onChange={(e) => setIsBillable(e.target.checked)}
              />
              Оплачиваемое время
            </label>
          </>
        )}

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
          <button
            type="submit"
            className={primaryButton}
            disabled={busy || bounds === null || invalidDuration || tagPending}
          >
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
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
    if (Number(withColon[2]) > 59) return null;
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
  to: string,
  initial: SessionView | null,
  duration: number | null
): { startedAt: number; endedAt: number } | null {
  try {
    // При изменении только описания сохраняем секунды и вхождение повторного часа.
    const sameStart =
      initial && day === dayKey(initial.startedAt) && from === formatClock(initial.startedAt);
    const startedAt = sameStart ? initial.startedAt : combineDayTime(day, from);
    const endedAt =
      duration !== null
        ? startedAt + (initial?.pausedMs ?? 0) + duration * 60_000
        : sameStart && initial.endedAt !== null && to === formatClock(initial.endedAt)
          ? initial.endedAt
          : combineDayTime(to <= from ? addDays(day, 1) : day, to);
    return endedAt > startedAt ? { startedAt, endedAt } : null;
  } catch {
    return null;
  }
}
