import { useEffect, useState } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import { plainButton, ghostButton, primaryButton, smallButton } from '@shared/ui/Field';
import { humanDay, dayKey } from '@shared/dates';
import type { ArchiveItem, ArchiveKind, DeletePreview } from '@shared/ipc-api';
import { SearchField } from '@shared/ui/Filters';
import { Icon } from '@shared/ui/Icon';

const labels = { client: 'Клиент', project: 'Проект', task: 'Задача' };
const errors = (error: unknown) =>
  String(error).split('Error: ').pop() || 'Не удалось выполнить действие';
function archive(kind: ArchiveKind, id: string, value: boolean) {
  return api()[
    kind === 'client' ? 'clients' : kind === 'project' ? 'projects' : 'tasks'
  ].setArchived(id, value);
}

export function RecordActions({
  kind,
  id,
  name,
  onDone,
  archived = false
}: {
  kind: ArchiveKind;
  id: string;
  name: string;
  onDone: () => void;
  archived?: boolean;
}) {
  const [action, choose] = useState<'delete' | 'archive' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [typed, setTyped] = useState('');
  const [attempt, retry] = useState(0);
  const remove = action === 'delete';
  useEffect(() => {
    let active = true;
    if (remove) {
      void api()
        .archive.preview(kind, id)
        .then((result) => {
          if (active) setPreview(result);
        })
        .catch((e) => {
          if (active) setError(errors(e));
        });
    }
    return () => {
      active = false;
    };
  }, [remove, id, kind, attempt]);
  const close = () => {
    if (busy) return;
    choose(null);
    setPreview(null);
    setTyped('');
    setError('');
  };
  async function confirm() {
    if (busy || (remove && (!preview || preview.blockers.length || typed !== preview.name))) return;
    setBusy(true);
    try {
      if (remove && preview) await api().archive.remove(kind, id, typed, preview.revision);
      else await archive(kind, id, true);
      choose(null);
      setPreview(null);
      setTyped('');
      onDone();
    } catch (e) {
      setError(errors(e));
      if (remove) {
        setTyped('');
        setPreview(null);
        retry((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mr-auto flex items-center gap-1">
      {!archived && (
        <button
          type="button"
          className={smallButton + ' flex items-center gap-1'}
          onClick={() => choose('archive')}
        >
          <Icon name="archive" size={15} />В архив
        </button>
      )}
      <button
        type="button"
        className={smallButton + ' hover:text-danger'}
        onClick={() => {
          setTyped('');
          setPreview(null);
          setError('');
          choose('delete');
        }}
      >
        Удалить
      </button>
      {action && (
        <Modal title={remove ? 'Удалить безвозвратно?' : 'Перенести в архив?'} onClose={close}>
          <p className="break-words font-medium">{name}</p>
          <p className="my-3 text-sm text-ink-2">
            {remove
              ? 'Удаление необратимо. Архив сохраняет историю и позволяет вернуть запись.'
              : 'Запись исчезнет из рабочих списков вместе с вложенными элементами. Начисления и отчёты сохранятся. Восстановить можно в разделе «Архив».'}
          </p>
          {remove &&
            (preview ? (
              <div className="delete-review">
                <strong>
                  {kind === 'client'
                    ? 'Вместе с клиентом'
                    : kind === 'project'
                      ? 'Вместе с проектом'
                      : 'Область удаления'}
                </strong>
                <ul>
                  {kind === 'client' && (
                    <li>
                      Проекты: <b>{preview.projects}</b>
                    </li>
                  )}
                  {kind !== 'task' && (
                    <li>
                      Задачи: <b>{preview.tasks}</b>
                    </li>
                  )}
                  <li>
                    Отрезки времени: <b>{preview.sessions}</b>
                  </li>
                </ul>
                {preview.blockers.length ? (
                  <div role="alert">
                    <strong>Удаление недоступно</strong>
                    <ul>
                      {preview.blockers.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    Перенесите запись в архив, чтобы сохранить историю.
                  </div>
                ) : (
                  <label>
                    Для подтверждения введите точное название: <strong>{preview.name}</strong>
                    <input
                      className="mt-2 w-full rounded border border-line bg-surface p-2"
                      autoComplete="off"
                      value={typed}
                      disabled={busy}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          event.stopPropagation();
                          void confirm();
                        }
                      }}
                      onChange={(event) => setTyped(event.target.value)}
                    />
                  </label>
                )}
              </div>
            ) : (
              !error && <p role="status">Проверяю связанные записи…</p>
            ))}
          {error && (
            <p role="alert" className="my-3 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" data-initial-focus className={ghostButton} onClick={close}>
              Отмена
            </button>
            <button
              type="button"
              className={remove ? plainButton + ' text-danger' : primaryButton}
              disabled={
                busy ||
                (remove && (!preview || !!preview.blockers.length || typed !== preview.name))
              }
              onClick={() => void confirm()}
            >
              {remove ? 'Удалить навсегда' : 'Перенести в архив'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function ArchivePage() {
  const [items, setItems] = useState<ArchiveItem[]>([]);
  const [query, search] = useState('');
  const [error, setError] = useState('');
  function reload() {
    void api()
      .archive.list()
      .then((rows) => {
        setItems(rows);
        setError('');
      })
      .catch((e) => setError(errors(e)));
  }
  useEffect(reload, []);
  const visible = items.filter((row) =>
    (row.parent + ' ' + row.name + ' ' + labels[row.kind])
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      <div className="task-filters">
        <SearchField label="Название, клиент или проект" value={query} onChange={search} />
        <span className="text-sm text-ink-3">Записей в архиве · {items.length}</span>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <section className="rounded-app border border-line bg-surface">
        {!visible.length && (
          <p className="p-6 text-sm text-ink-2">
            {items.length
              ? 'Совпадений нет.'
              : 'Здесь появятся клиенты, проекты и задачи, перенесённые в архив. Откройте редактирование записи и выберите «В архив».'}
          </p>
        )}
        {visible.map((row) => (
          <div
            key={row.id}
            className="flex flex-wrap items-center gap-3 border-b border-line p-4 last:border-b-0"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{row.name}</p>
              <p className="text-xs text-ink-3">
                {[labels[row.kind], row.parent, row.at ? humanDay(dayKey(row.at)) : '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            <RecordActions {...row} archived onDone={reload} />
            {row.blockedBy ? (
              <span className="text-xs text-ink-3">Сначала восстановите {row.blockedBy}</span>
            ) : (
              <button
                className={plainButton}
                onClick={() =>
                  void archive(row.kind, row.id, false)
                    .then(reload)
                    .catch((e) => setError(errors(e)))
                }
              >
                Восстановить
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
