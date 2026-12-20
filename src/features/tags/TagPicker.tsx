import { useEffect, useState, type CSSProperties, type ReactElement } from 'react';
import { api } from '@/api';
import type { TagRow, TagScope, TagInput } from '@shared/ipc-api';
import { Icon } from '@shared/ui/Icon';
import { Modal } from '@shared/ui/Modal';
import { Field, inputClass, primaryButton, ghostButton } from '@shared/ui/Field';

const palette = [
  ['Лавандовый', '#9386ed'],
  ['Синий', '#5188e8'],
  ['Голубой', '#49b4df'],
  ['Бирюзовый', '#2ab9b2'],
  ['Мятный', '#39bd84'],
  ['Зелёный', '#70b854'],
  ['Лайм', '#a8bd45'],
  ['Жёлтый', '#e3b938'],
  ['Янтарный', '#df9835'],
  ['Апельсиновый', '#ef8349'],
  ['Коралловый', '#f2707f'],
  ['Малиновый', '#dc5583'],
  ['Розовый', '#de73c0'],
  ['Сиреневый', '#be81e8'],
  ['Фиолетовый', '#9656d3'],
  ['Серый', '#8795aa']
] as const;
const owners = {
  client: 'клиентов',
  project: 'проектов',
  task: 'задач',
  session: 'записей времени'
};

/** В списке фильтруем только по тегам, которые хотя бы раз назначены. */
export function assignedTags(rows: { tags: TagRow[] }[]): TagRow[] {
  const unique = new Map(rows.flatMap((row) => row.tags).map((tag) => [tag.id, tag]));
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

function style(tag: TagInput): CSSProperties {
  return { '--tag': tag.colour } as CSSProperties;
}

export function TagBadge({ tag }: { tag: TagInput }): ReactElement {
  return (
    <span className="studio-tag" style={style(tag)} data-outline={tag.outlined}>
      <i />
      {tag.name}
    </span>
  );
}

export function TagPicker({
  scope,
  selected,
  onChange,
  onPending,
  onCatalogChange
}: {
  scope: TagScope;
  selected: string[];
  onChange: (ids: string[]) => void;
  onPending: (pending: boolean) => void;
  onCatalogChange?: () => void;
}): ReactElement {
  const [all, setAll] = useState<TagRow[]>([]);
  const [problem, setProblem] = useState(false);
  const [editor, edit] = useState<TagRow | null | undefined>();
  useEffect(() => {
    let active = true;
    void api()
      .tags.list(scope)
      .then((rows) => {
        if (active) setAll(rows);
      })
      .catch(() => {
        if (active) setProblem(true);
      });
    return () => {
      active = false;
    };
  }, [scope]);

  function open(tag?: TagRow | null): void {
    edit(tag);
    onPending(tag !== undefined);
  }

  return (
    <section className="mb-4" aria-label="Теги">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-medium">Теги {owners[scope]}</h3>
        <button
          type="button"
          className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-accent hover:bg-accent/10"
          onClick={() => open(null)}
        >
          <Icon name="plus" size={14} />
          Новый тег
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          Не удалось загрузить теги.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {all.map((tag) => {
          const on = selected.includes(tag.id);
          return (
            <span
              className="studio-tag"
              key={tag.id}
              style={style(tag)}
              data-selected={on}
              data-outline={tag.outlined}
            >
              <button
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onChange(on ? selected.filter((id) => id !== tag.id) : [...selected, tag.id])
                }
              >
                {on ? <Icon name="check" size={14} /> : <i />}
                {tag.name}
              </button>
              <button
                type="button"
                aria-label={'Изменить тег ' + tag.name}
                title="Изменить или удалить тег"
                onClick={() => open(tag)}
              >
                <Icon name="edit" size={13} />
              </button>
            </span>
          );
        })}
      </div>
      {editor !== undefined && (
        <TagEditor
          scope={scope}
          initial={editor}
          catalog={all}
          close={() => open()}
          saved={(tag) => {
            if (editor) onCatalogChange?.();
            const rest = all.filter((t) => t.id !== (tag?.id ?? editor?.id));
            setAll(tag ? [...rest, tag].sort((a, b) => a.name.localeCompare(b.name, 'ru')) : rest);
            if (!tag) onChange(selected.filter((id) => id !== editor?.id));
            else if (!editor && !selected.includes(tag.id)) onChange([...selected, tag.id]);
            open();
          }}
        />
      )}
    </section>
  );
}

function TagEditor({
  scope,
  catalog,
  initial,
  close,
  saved
}: {
  scope: TagScope;
  catalog: TagRow[];
  initial: TagRow | null;
  close: () => void;
  saved: (tag: TagRow | null) => void;
}): ReactElement {
  const [name, setName] = useState(initial?.name ?? '');
  const [colour, setColour] = useState<string>(initial?.colour ?? palette[0][1]);
  const [outlined, setOutlined] = useState(initial?.outlined ?? false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const existing =
    !initial &&
    catalog.find(
      (tag) => tag.name.toLowerCase() === name.trim().replace(/\s+/g, ' ').toLowerCase()
    );
  async function apply(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      if (confirm && initial) {
        await api().tags.remove(scope, initial.id);
        saved(null);
      } else {
        saved(await api().tags.save(scope, initial?.id ?? null, { name, colour, outlined }));
      }
    } catch (cause) {
      setError(String(cause).split('Error: ').pop() ?? 'Не удалось сохранить тег');
      setBusy(false);
    }
  }

  return (
    <Modal
      title={confirm ? 'Удалить тег?' : initial ? 'Изменить тег' : 'Новый тег'}
      onClose={busy ? undefined : close}
    >
      {confirm ? (
        <p className="text-sm">
          Тег «{initial?.name}» исчезнет у всех {owners[scope]}. Другие каталоги тегов сохранятся.
          Отмена основной формы не вернёт тег.
        </p>
      ) : (
        <>
          <Field label="Название">
            <input
              className={inputClass}
              aria-label="Новый тег"
              value={name}
              placeholder="Например, Дизайн"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (name.trim()) void apply();
                }
              }}
            />
          </Field>
          {existing ? (
            <div className="flex items-center gap-2 text-sm text-ink-2">
              Такой тег уже есть <TagBadge tag={existing} />
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center justify-between gap-3">
                <span className="text-xs text-ink-2">Цвет</span>
                <TagBadge tag={{ name: name.trim() || 'Пример', colour, outlined }} />
              </div>
              <div className="tag-palette" role="group" aria-label="Палитра">
                {palette.map(([title, code]) => (
                  <button
                    key={code}
                    type="button"
                    aria-label={title}
                    title={title}
                    style={{ backgroundColor: code }}
                    aria-pressed={colour === code}
                    onClick={() => setColour(code)}
                  >
                    {colour === code && <Icon name="check" size={16} />}
                  </button>
                ))}
              </div>
              <label className="mt-4 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={outlined}
                  onChange={(event) => setOutlined(event.target.checked)}
                />
                Цветная обводка
              </label>
            </>
          )}
          {initial && (
            <p className="mt-3 text-xs text-ink-2">
              Изменения применятся ко всем записям с этим тегом в каталоге {owners[scope]}.
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-5 flex items-center justify-end gap-2">
        {initial && !confirm && (
          <button
            type="button"
            className="mr-auto flex items-center gap-2 text-sm text-danger"
            onClick={() => setConfirm(true)}
            disabled={busy}
          >
            <Icon name="trash" />
            Удалить тег
          </button>
        )}
        <button
          type="button"
          className={ghostButton}
          disabled={busy}
          onClick={confirm ? () => setConfirm(false) : close}
        >
          Отмена
        </button>
        <button
          type="button"
          className={confirm ? 'rounded-lg bg-danger px-4 py-2 text-white' : primaryButton}
          onClick={() => void apply()}
          disabled={busy || (!confirm && !name.trim())}
        >
          {confirm
            ? 'Удалить'
            : initial
              ? 'Сохранить тег'
              : existing
                ? 'Выбрать тег'
                : 'Добавить тег'}
        </button>
      </div>
    </Modal>
  );
}

export function TagDots({ tags }: { tags: TagRow[] }): ReactElement | null {
  if (!tags.length) return null;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1 align-middle">
      {tags.map((tag) => (
        <span
          key={tag.id}
          title={tag.name}
          aria-label={tag.name}
          className="inline-block h-2 w-2 rounded-full border-2"
          style={{
            borderColor: tag.colour,
            backgroundColor: tag.outlined ? 'transparent' : tag.colour
          }}
        />
      ))}
    </span>
  );
}
