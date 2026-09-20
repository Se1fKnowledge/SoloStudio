import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import type { TagRow } from '@shared/ipc-api';

/**
 * Теги отрезка (БТ2.8).
 *
 * Существующие теги выбираются нажатием, новый заводится вводом имени. Тег с
 * таким же именем не создаётся дважды — главный процесс отдаёт существующий,
 * иначе список тегов быстро превратился бы в свалку почти одинаковых строк.
 */
export function TagPicker({
  selected,
  onChange
}: {
  selected: string[];
  onChange: (tagIds: string[]) => void;
}): ReactElement {
  const [all, setAll] = useState<TagRow[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api()
      .tags.list()
      .then(setAll)
      .catch(() => setAll([]));
  }, []);

  function toggle(id: string): void {
    onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  }

  function add(): void {
    const name = draft.trim();
    if (name === '' || busy) return;
    setBusy(true);
    void api()
      .tags.create(name)
      .then((tag) => {
        setAll((rows) => (rows.some((row) => row.id === tag.id) ? rows : [...rows, tag]));
        if (!selected.includes(tag.id)) onChange([...selected, tag.id]);
        setDraft('');
      })
      .catch(() => {
        // Ошибка создания тега не должна мешать сохранить сам отрезок:
        // теги — дополнение, а не обязательное поле.
      })
      .finally(() => setBusy(false));
  }

  return (
    <div className="mb-3">
      <span className="mb-1 block text-xs text-ink-2">Теги</span>

      <div className="flex flex-wrap items-center gap-1.5">
        {all.map((tag) => {
          const on = selected.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => toggle(tag.id)}
              className={`rounded-full border px-2.5 py-1 text-xs ${
                on ? 'border-transparent text-white' : 'border-line text-ink-2 hover:bg-surface-2'
              }`}
              style={on ? { backgroundColor: tag.colour } : undefined}
            >
              {tag.name}
            </button>
          );
        })}

        <input
          className="w-36 rounded-full border border-dashed border-line bg-transparent px-2.5 py-1 text-xs outline-none focus:border-accent"
          placeholder="+ новый тег"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              // Иначе Enter отправил бы всю форму, не заведя тег.
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
}

/** Точки тегов: в сетке и в списке на подпись места нет. */
export function TagDots({ tags }: { tags: TagRow[] }): ReactElement | null {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      {tags.map((tag) => (
        <span
          key={tag.id}
          title={tag.name}
          className="inline-block h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: tag.colour }}
        />
      ))}
    </span>
  );
}
