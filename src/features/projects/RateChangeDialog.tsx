import { MoneyInput } from '@shared/ui/MoneyInput';
import { DateField } from '@shared/ui/Calendar';
import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { formatMinor, toInputValue } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { dayKey } from '@shared/dates';
import {
  RATE_SCOPE_RU,
  type ProjectDetail,
  type RateChangeInput,
  type RateChangePreview,
  type RateScope
} from '@shared/ipc-api';

const SCOPES: RateScope[] = ['forward', 'period', 'all'];

/**
 * Смена тарифа проекта (БП1, БТ1.7).
 *
 * Спецификация требует выбора: пересчитать всё, пересчитать выбранный период
 * или применить новый тариф только с даты изменения. Поэтому диалог сначала
 * показывает, что именно изменится — сколько отрезков, какая сумма была и
 * какая станет, — и лишь потом даёт применить. Смена тарифа задним числом
 * меняет деньги за уже сделанную работу, и делать это вслепую нельзя.
 */
export function RateChangeDialog({
  project,
  today,
  onClose
}: {
  project: ProjectDetail;
  /** Сегодняшний день приходит снаружи: к часам во время отрисовки не ходим. */
  today: string;
  onClose: () => void;
}): ReactElement {
  const [rate, setRate] = useState(() => toInputValue(project.rateMinorPerHour, project.currency));
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [scope, setScope] = useState<RateScope>('forward');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [note, setNote] = useState('');

  const [preview, setPreview] = useState<RateChangePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const input: RateChangeInput = {
    projectId: project.id,
    rate,
    effectiveFrom,
    scope,
    from: scope === 'period' ? from : null,
    to: scope === 'period' ? to : null,
    note
  };

  // Предварительный показ пересчитывается при каждом изменении условий:
  // человек должен видеть последствия до того, как нажмёт «применить».
  useEffect(() => {
    let cancelled = false;
    void api()
      .billing.previewRateChange(input)
      .then((result) => {
        if (cancelled) return;
        setPreview(result);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setPreview(null);
        setError(message(cause));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rate, effectiveFrom, scope, from, to]);

  const difference = preview === null ? 0 : preview.afterMinor - preview.beforeMinor;

  return (
    <Modal title="Смена тарифа" onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={`Новая ставка за час, ${project.currency}`}
          hint={
            project.rateMinorPerHour === null
              ? 'сейчас ставка не задана'
              : `сейчас ${formatMinor(project.rateMinorPerHour, project.currency)}/ч`
          }
        >
          <MoneyInput code={project.currency} value={rate} onChange={setRate} autoFocus />
        </Field>
        <Field label="Действует с" hint="дата попадёт в историю ставок">
          <DateField label="Тариф действует с" value={effectiveFrom} onChange={setEffectiveFrom} />
        </Field>
      </div>

      <span className="mb-1 block text-xs text-ink-2">Что пересчитать</span>
      <div className="mb-3 space-y-1">
        {SCOPES.map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={scope === value}
              onChange={() => setScope(value)}
            />
            {RATE_SCOPE_RU[value]}
          </label>
        ))}
      </div>

      {scope === 'period' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Период с">
            <DateField label="Период с" value={from} onChange={setFrom} />
          </Field>
          <Field label="по включительно">
            <DateField label="Период по" value={to} onChange={setTo} min={from} />
          </Field>
        </div>
      )}

      <Field label="Примечание" hint="зачем меняли тариф — останется в истории">
        <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      <section className="mb-4 rounded-app border border-line bg-surface-2 p-3 text-sm">
        {error !== null && <p className="text-danger">{error}</p>}

        {error === null && preview !== null && (
          <>
            <p>
              Затронет <span className="font-medium">{preview.sessions}</span> отрезков ·{' '}
              {formatMinutes(preview.minutes)}
            </p>
            <p className="mt-1 font-mono">
              {formatMinor(preview.beforeMinor, preview.currency)} →{' '}
              {formatMinor(preview.afterMinor, preview.currency)}
              <span
                className={
                  difference === 0 ? 'text-ink-3' : difference > 0 ? 'text-ok' : 'text-warn'
                }
              >
                {difference === 0
                  ? ' (без изменений)'
                  : ` (${difference > 0 ? '+' : '−'}${formatMinor(Math.abs(difference), preview.currency)})`}
              </span>
            </p>
            {preview.skippedFixed > 0 && (
              <p className="mt-2 text-xs text-ink-3">
                Отрезки с фиксированной ценой задачи исключены из пересчёта ({preview.skippedFixed}
                ).
              </p>
            )}
            {(preview.skippedInvoiced > 0 || preview.skippedManual > 0) && (
              <p className="mt-2 text-xs text-ink-3">
                Не трогаем:
                {preview.skippedInvoiced > 0 && ` ${preview.skippedInvoiced} в выданном отчёте`}
                {preview.skippedInvoiced > 0 && preview.skippedManual > 0 && ','}
                {preview.skippedManual > 0 &&
                  ` ${preview.skippedManual} со стоимостью, заданной вручную`}
                .
              </p>
            )}
          </>
        )}
      </section>

      <div className="flex justify-end gap-2">
        <button type="button" className={ghostButton} onClick={onClose}>
          Отмена
        </button>
        <button
          type="button"
          className={primaryButton}
          disabled={busy || preview === null}
          onClick={() => {
            setBusy(true);
            void api()
              .billing.applyRateChange(input)
              .then(() => onClose())
              .catch((cause: unknown) => setError(message(cause)))
              .finally(() => setBusy(false));
          }}
        >
          Применить
        </button>
      </div>
    </Modal>
  );
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}

/** Сегодняшний день для начальных значений формы. */
export function todayKey(): string {
  return dayKey(Date.now());
}
