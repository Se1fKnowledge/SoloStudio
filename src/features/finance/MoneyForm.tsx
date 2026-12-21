import { MoneyInput } from '@shared/ui/MoneyInput';
import { DateField } from '@shared/ui/Calendar';
import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { toInputValue } from '@shared/money';
import {
  WHOLE_SCOPE,
  type FinanceScope,
  type MoneyRow,
  type ProjectPickerRow
} from '@shared/ipc-api';

/**
 * Расход или поступление (БТ3.2, БТ3.5).
 *
 * Обе записи крепятся к проекту: «подписка на инструменты» без проекта не
 * скажет, какая работа стала дороже, а поступление без проекта не закроет
 * ничей долг. Валюта не спрашивается — она берётся у проекта, иначе в одном
 * проекте завелись бы суммы в разных валютах.
 *
 * Открытая из карточки проекта, форма сразу привязана к нему, а из карточки
 * клиента — предлагает только его проекты: запись, ушедшая в чужой проект,
 * тут же пропала бы с экрана, на котором её завели.
 */
export function MoneyForm({
  kind,
  row,
  today,
  scope = WHOLE_SCOPE,
  onClose
}: {
  kind: 'expense' | 'payment';
  row: MoneyRow | null;
  today: string;
  scope?: FinanceScope;
  onClose: () => void;
}): ReactElement {
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);
  const [projectId, setProjectId] = useState(row?.projectId ?? scope.projectId ?? '');
  const [title, setTitle] = useState(row?.kind === 'expense' ? row.title : '');
  const [amount, setAmount] = useState(() =>
    row === null ? '' : toInputValue(row.amountMinor, row.currency)
  );
  const [day, setDay] = useState(row?.day ?? today);
  const [note, setNote] = useState(row?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api()
      .projects.listAll()
      .then((all) => {
        const rows = all.filter(
          (project) =>
            (scope.projectId === null || project.id === scope.projectId) &&
            (scope.clientId === null || project.clientId === scope.clientId)
        );
        setProjects(rows);
        if (projectId === '' && rows[0] !== undefined) setProjectId(rows[0].id);
      })
      .catch(() => setProjects([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isExpense = kind === 'expense';

  return (
    <Modal title={isExpense ? 'Расход по проекту' : 'Поступление'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          const request = isExpense
            ? api().finance.saveExpense(row?.id ?? null, {
                projectId,
                title,
                amount,
                spentOn: day,
                note
              })
            : api().finance.savePayment(row?.id ?? null, {
                projectId,
                amount,
                paidOn: day,
                note
              });

          void request
            .then(() => onClose())
            .catch((cause: unknown) => setError(message(cause)))
            .finally(() => setBusy(false));
        }}
      >
        <Field label="Проект" hint="валюта берётся у проекта">
          <select
            className={inputClass}
            value={projectId}
            disabled={scope.projectId !== null}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">— выберите проект —</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.clientName} · {project.name}
              </option>
            ))}
          </select>
        </Field>

        {isExpense && (
          <Field label="На что" hint="например, подписка на инструмент">
            <input
              className={inputClass}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              autoFocus
            />
          </Field>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Сумма">
            <MoneyInput
              code={projects.find((p) => p.id === projectId)?.currency ?? row?.currency}
              value={amount}
              onChange={setAmount}
              autoFocus={!isExpense}
            />
          </Field>
          <Field label={isExpense ? 'Когда потрачено' : 'Когда пришло'}>
            <DateField label="Дата операции" value={day} onChange={setDay} />
          </Field>
        </div>

        <Field label="Примечание">
          <input
            className={inputClass}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>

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

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}
