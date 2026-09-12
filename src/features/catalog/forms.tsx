import { useState, type ReactElement } from 'react';
import { Modal } from '@shared/ui/Modal';
import { Field, inputClass } from '@shared/ui/Field';
import { toInputValue } from '@shared/money';
import {
  BILLING_MODES,
  BILLING_MODE_RU,
  TASK_PRIORITIES,
  TASK_PRIORITY_RU,
  TASK_STATUSES,
  TASK_STATUS_RU,
  type BillingMode,
  type ClientRow,
  type ProjectRow,
  type TaskPriority,
  type TaskRow,
  type TaskStatus
} from '@shared/ipc-api';
import { CURRENCY_CODES } from '@shared/money';
import { useCatalog } from '../../store/catalog';

/**
 * Закрывать окно можно только после успешного сохранения: иначе при ошибке
 * (например, не заполнено название) пользователь потерял бы введённое.
 */
async function save(action: () => Promise<void>, onClose: () => void): Promise<void> {
  await action();
  if (useCatalog.getState().error === null) onClose();
}

const actionsRow = 'mt-5 flex justify-end gap-2';
const primaryButton =
  'rounded-lg bg-accent px-4 py-2 font-medium text-accent-ink disabled:opacity-50';
const ghostButton = 'rounded-lg px-4 py-2 text-ink-2 hover:bg-surface-2';

export function ClientForm({
  initial,
  onClose
}: {
  initial: ClientRow | null;
  onClose: () => void;
}): ReactElement {
  const saveClient = useCatalog((state) => state.saveClient);
  const busy = useCatalog((state) => state.busy);
  const [name, setName] = useState(initial?.name ?? '');
  const [contact, setContact] = useState(initial?.contact ?? '');
  const [note, setNote] = useState(initial?.note ?? '');

  return (
    <Modal title={initial === null ? 'Новый клиент' : 'Клиент'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save(() => saveClient(initial?.id ?? null, { name, contact, note }), onClose);
        }}
      >
        <Field label="Название">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Контакт" hint="почта, телеграм — как удобнее связываться">
          <input className={inputClass} value={contact} onChange={(e) => setContact(e.target.value)} />
        </Field>
        <Field label="Заметка">
          <textarea className={inputClass} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className={actionsRow}>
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

export function ProjectForm({
  clientId,
  initial,
  onClose
}: {
  clientId: string;
  initial: ProjectRow | null;
  onClose: () => void;
}): ReactElement {
  const saveProject = useCatalog((state) => state.saveProject);
  const busy = useCatalog((state) => state.busy);
  const [name, setName] = useState(initial?.name ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [currency, setCurrency] = useState(initial?.currency ?? 'RUB');
  const [billingMode, setBillingMode] = useState<BillingMode>(initial?.billingMode ?? 'hourly');
  const [rate, setRate] = useState(toInputValue(initial?.rateMinorPerHour, currency));
  const [fixedFee, setFixedFee] = useState(toInputValue(initial?.fixedFeeMinor, currency));
  const [budget, setBudget] = useState(toInputValue(initial?.budgetMinor, currency));
  const [startsOn, setStartsOn] = useState(initial?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(initial?.endsOn ?? '');

  return (
    <Modal title={initial === null ? 'Новый проект' : 'Проект'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () =>
              saveProject(initial?.id ?? null, {
                clientId,
                name,
                note,
                currency,
                billingMode,
                rate,
                fixedFee,
                budget,
                startsOn: startsOn || null,
                endsOn: endsOn || null
              }),
            onClose
          );
        }}
      >
        <Field label="Название">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Валюта">
            <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Способ расчёта">
            <select
              className={inputClass}
              value={billingMode}
              onChange={(e) => setBillingMode(e.target.value as BillingMode)}
            >
              {BILLING_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {BILLING_MODE_RU[mode]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Ставка за час" hint="пусто — не задана">
            <input className={inputClass} value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Field label="Фиксированная сумма" hint="за проект целиком">
            <input className={inputClass} value={fixedFee} onChange={(e) => setFixedFee(e.target.value)} />
          </Field>
        </div>

        <Field label="Бюджет" hint="согласованный с заказчиком предел">
          <input className={inputClass} value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Начало">
            <input type="date" className={inputClass} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label="Срок">
            <input type="date" className={inputClass} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </Field>
        </div>

        <Field label="Заметка">
          <textarea className={inputClass} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        <div className={actionsRow}>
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

export function TaskForm({
  projectId,
  initial,
  onClose
}: {
  projectId: string;
  initial: TaskRow | null;
  onClose: () => void;
}): ReactElement {
  const saveTask = useCatalog((state) => state.saveTask);
  const busy = useCatalog((state) => state.busy);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [status, setStatus] = useState<TaskStatus>(initial?.status ?? 'todo');
  const [priority, setPriority] = useState<TaskPriority>(initial?.priority ?? 'normal');
  const [isBillable, setIsBillable] = useState(initial === null ? true : initial.isBillable === 1);
  const [estimate, setEstimate] = useState(
    initial?.estimateMinutes === null || initial?.estimateMinutes === undefined
      ? ''
      : String(initial.estimateMinutes)
  );
  const [fixedPrice, setFixedPrice] = useState(toInputValue(initial?.fixedPriceMinor));
  const [plannedFrom, setPlannedFrom] = useState(initial?.plannedFrom ?? '');
  const [plannedTo, setPlannedTo] = useState(initial?.plannedTo ?? '');

  return (
    <Modal title={initial === null ? 'Новая задача' : 'Задача'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save(
            () =>
              saveTask(initial?.id ?? null, {
                projectId,
                title,
                description,
                status,
                priority,
                isBillable,
                estimateMinutes: estimate.trim() === '' ? null : Number(estimate),
                fixedPrice,
                plannedFrom: plannedFrom || null,
                plannedTo: plannedTo || null
              }),
            onClose
          );
        }}
      >
        <Field label="Название">
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Статус">
            <select
              className={inputClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as TaskStatus)}
            >
              {TASK_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {TASK_STATUS_RU[value]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Приоритет">
            <select
              className={inputClass}
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
            >
              {TASK_PRIORITIES.map((value) => (
                <option key={value} value={value}>
                  {TASK_PRIORITY_RU[value]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Оценка, минут">
            <input
              type="number"
              min={0}
              className={inputClass}
              value={estimate}
              onChange={(e) => setEstimate(e.target.value)}
            />
          </Field>
          <Field label="Фиксированная цена" hint="не зависит от затраченного времени">
            <input className={inputClass} value={fixedPrice} onChange={(e) => setFixedPrice(e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="План с" hint="для диаграммы Ганта">
            <input
              type="date"
              className={inputClass}
              value={plannedFrom}
              onChange={(e) => setPlannedFrom(e.target.value)}
            />
          </Field>
          <Field label="План по">
            <input
              type="date"
              className={inputClass}
              value={plannedTo}
              onChange={(e) => setPlannedTo(e.target.value)}
            />
          </Field>
        </div>

        <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isBillable} onChange={(e) => setIsBillable(e.target.checked)} />
          Оплачиваемая работа
        </label>

        <Field label="Описание">
          <textarea
            className={inputClass}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>

        <div className={actionsRow}>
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
