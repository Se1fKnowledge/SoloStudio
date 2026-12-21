import type { ReactElement } from 'react';
import {
  CONTACT_TYPES,
  LINK_CATEGORIES,
  contactError,
  formatPhone,
  resourceErrors,
  type ClientContact,
  type ClientResource
} from '@shared/client-profile';
import { inputClass } from '@shared/ui/Field';
import { Icon } from '@shared/ui/Icon';

const examples: Record<ClientContact['type'], string> = {
  phone: '+7 900 000-00-00',
  email: 'name@example.com',
  telegram: '@username или ссылка t.me',
  whatsapp: 'Номер с кодом страны',
  instagram: '@username или ссылка на профиль',
  other: 'Способ связи и контакт'
};

function AddRow({ label, onClick }: { label: string; onClick: () => void }): ReactElement {
  return (
    <button
      type="button"
      className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-accent hover:bg-accent/10"
      onClick={onClick}
    >
      <Icon name="plus" size={14} />
      {label}
    </button>
  );
}

function RemoveRow({ label, onClick }: { label: string; onClick: () => void }): ReactElement {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="shrink-0 rounded-lg p-2 text-ink-3 hover:bg-danger/10 hover:text-danger"
    >
      <Icon name="trash" size={16} />
    </button>
  );
}

export function ContactFields({
  rows,
  onChange
}: {
  rows: ClientContact[];
  onChange: (rows: ClientContact[]) => void;
}): ReactElement {
  function edit(index: number, patch: Partial<ClientContact>): void {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <section aria-label="Контакты" className="mb-3 space-y-2 border-t border-line pt-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Контакты</h3>
        <AddRow
          label="Добавить контакт"
          onClick={() => onChange([...rows, { type: 'phone', value: '' }])}
        />
      </div>
      {rows.map((row, i) => (
        <div key={i} className="grid grid-cols-[9rem_1fr_auto] items-center gap-2 text-sm">
          <select
            className={inputClass}
            aria-label={'Тип контакта ' + (i + 1)}
            value={row.type}
            onChange={(e) => edit(i, { type: e.target.value as ClientContact['type'] })}
          >
            {Object.entries(CONTACT_TYPES).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <input
            required
            autoFocus={!row.value}
            ref={(field) => field?.setCustomValidity(contactError(row))}
            className={inputClass + ' scroll-my-24 user-invalid:border-danger'}
            aria-label={'Контакт ' + (i + 1)}
            type={
              row.type === 'email'
                ? 'email'
                : row.type === 'phone' || row.type === 'whatsapp'
                  ? 'tel'
                  : 'text'
            }
            onBlur={(e) => {
              if (row.type === 'phone' || row.type === 'whatsapp')
                edit(i, { value: formatPhone(e.target.value) });
            }}
            value={row.value}
            placeholder={examples[row.type]}
            onChange={(e) => edit(i, { value: e.target.value })}
          />
          <RemoveRow
            label={'Удалить контакт ' + (i + 1)}
            onClick={() => onChange(rows.filter((_, n) => n !== i))}
          />
        </div>
      ))}
    </section>
  );
}

export function ResourceFields({
  rows,
  previous,
  onChange
}: {
  rows: ClientResource[];
  previous: ClientResource[];
  onChange: (rows: ClientResource[]) => void;
}): ReactElement {
  function edit(index: number, patch: Partial<ClientResource>): void {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <section aria-label="Ссылки" className="mb-4 space-y-2 border-t border-line pt-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Ссылки</h3>
        <AddRow
          label="Добавить ссылку"
          onClick={() => onChange([...rows, { category: 'documents', label: '', url: '' }])}
        />
      </div>
      {rows.map((row, i) => {
        const errors = resourceErrors(row, previous);
        return (
          <div
            key={i}
            className="grid grid-cols-[9rem_1fr_auto] items-center gap-2 rounded-lg border border-line p-2 text-sm"
          >
            <select
              className={inputClass}
              aria-label={'Категория ссылки ' + (i + 1)}
              value={row.category}
              onChange={(e) => edit(i, { category: e.target.value as ClientResource['category'] })}
            >
              {Object.entries(LINK_CATEGORIES).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <input
              autoFocus={!row.label && !row.url}
              ref={(field) => field?.setCustomValidity(errors.label)}
              className={inputClass + ' scroll-my-28 user-invalid:border-danger'}
              aria-label={'Название ссылки ' + (i + 1)}
              value={row.label}
              placeholder="Название ссылки"
              onChange={(e) => edit(i, { label: e.target.value })}
            />
            <RemoveRow
              label={'Удалить ссылку ' + (i + 1)}
              onClick={() => onChange(rows.filter((_, n) => n !== i))}
            />
            <input
              ref={(field) => field?.setCustomValidity(errors.url)}
              className={inputClass + ' col-span-3 scroll-my-24 user-invalid:border-danger'}
              aria-label={'Адрес ссылки ' + (i + 1)}
              required
              value={row.url}
              placeholder="https://…"
              onChange={(e) => edit(i, { url: e.target.value })}
            />
          </div>
        );
      })}
    </section>
  );
}
