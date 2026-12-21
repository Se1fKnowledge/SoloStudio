import { useState, type ReactElement } from 'react';
import { api } from '@/api';
import {
  CONTACT_TYPES,
  LINK_CATEGORIES,
  contactRows,
  contactUrl,
  formatPhone,
  linkRows,
  webUrl
} from '@shared/client-profile';
import type { ClientRow } from '@shared/ipc-api';
import { ghostButton, inputClass, primaryButton } from '@shared/ui/Field';
import { Icon } from '@shared/ui/Icon';

export function ContactChips({ client }: { client: ClientRow }): ReactElement | null {
  const contacts = contactRows(client.contacts ?? client.contact);
  if (!contacts.length) return null;
  const chip =
    'inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-1.5 text-xs';
  return (
    <ul className="mt-3 flex flex-wrap gap-2" aria-label="Контакты">
      {contacts.map((contact, i) => {
        const url = contactUrl(contact);
        const type = CONTACT_TYPES[contact.type];
        const content = (
          <>
            <span className="shrink-0 text-accent">
              <Icon name={contact.type} size={15} />
            </span>
            <span className="sr-only">{type} </span>
            <span className="select-text whitespace-pre-wrap [overflow-wrap:anywhere]">
              {contact.type === 'phone' || contact.type === 'whatsapp'
                ? formatPhone(contact.value)
                : contact.value}
            </span>
          </>
        );
        return (
          <li key={i} className="max-w-full">
            {url ? (
              <a
                className={chip + ' hover:border-accent hover:text-accent'}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title={type}
              >
                {content}
              </a>
            ) : (
              <span className={chip} title={type}>
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ClientNote({
  client,
  onSaved
}: {
  client: ClientRow;
  onSaved: (note: string) => void;
}): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(): Promise<void> {
    if (busy || draft === null) return;
    setBusy(true);
    setFailed(false);
    try {
      onSaved(await api().clients.updateNote(client.id, draft));
      setDraft(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Заметка"
      className="min-w-0 flex-1 rounded-app border border-line bg-surface p-4"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Заметка</h2>
        {draft === null && (
          <button
            className="text-xs font-medium text-accent hover:underline"
            onClick={() => {
              setDraft(client.note);
              setFailed(false);
            }}
          >
            {client.note ? 'Изменить заметку' : 'Добавить заметку'}
          </button>
        )}
      </header>
      {draft === null ? (
        client.note && (
          <p className="mt-3 select-text whitespace-pre-wrap text-sm text-ink-2 [overflow-wrap:anywhere]">
            {client.note}
          </p>
        )
      ) : (
        <div className="mt-3">
          <textarea
            autoFocus
            aria-label="Текст заметки"
            className={inputClass + ' text-sm'}
            rows={4}
            disabled={busy}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {failed && (
            <p role="alert" className="mt-2 text-sm text-danger">
              Не удалось сохранить заметку. Попробуйте ещё раз.
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2 text-sm">
            <button disabled={busy} className={ghostButton} onClick={() => setDraft(null)}>
              Отмена
            </button>
            <button disabled={busy} className={primaryButton} onClick={() => void save()}>
              Сохранить заметку
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function ProfileDetails({
  client,
  onSaved
}: {
  client: ClientRow;
  onSaved: (note: string) => void;
}): ReactElement {
  const resources = linkRows(client.resources ?? client.links);
  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      {resources.length > 0 && (
        <section
          aria-label="Ссылки"
          className="min-w-0 flex-1 space-y-3 rounded-app border border-line bg-surface p-4"
        >
          <h2 className="font-semibold">Ссылки</h2>
          {Object.entries(LINK_CATEGORIES).map(([key, category]) => {
            const rows = resources.filter((row) => row.category === key);
            if (!rows.length) return null;
            return (
              <div className="grid grid-cols-[7rem_1fr] gap-2" key={key}>
                <h3 className="pt-0.5 text-xs text-ink-3">{category}</h3>
                <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm">
                  {rows.map(({ url, label }, i) => {
                    const href = webUrl(url);
                    return (
                      <li key={i} className="max-w-full select-text [overflow-wrap:anywhere]">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={url}
                            className="inline-flex items-center gap-1.5 text-accent hover:underline"
                          >
                            {label || url}
                            <span className="shrink-0">
                              <Icon name="external" size={13} />
                            </span>
                          </a>
                        ) : (
                          url
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </section>
      )}
      <ClientNote client={client} onSaved={onSaved} />
    </div>
  );
}
