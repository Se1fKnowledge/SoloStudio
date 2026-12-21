import { useState } from 'react';
import { api } from '@/api';
import { Modal } from '@shared/ui/Modal';
import { Field, ghostButton, inputClass, primaryButton, smallButton } from '@shared/ui/Field';
import { defaultBoard } from '@shared/boards';
import {
  TASK_STATUSES,
  TASK_STATUS_RU,
  type BoardLane,
  type ProjectBoard,
  type ProjectPickerRow
} from '@shared/ipc-api';

export function BoardEditor({
  projects,
  initial,
  projectId,
  locked,
  onClose,
  onSaved
}: {
  projects: ProjectPickerRow[];
  projectId: string | null;
  initial: ProjectBoard | null;
  locked: boolean;
  onClose: () => void;
  onSaved: (project: string, board: ProjectBoard) => void;
}) {
  const [id, select] = useState(projectId ?? (projects.length === 1 ? projects[0]!.id : ''));
  const [name, rename] = useState(initial?.name ?? '');
  const [lanes, change] = useState(initial?.lanes ?? defaultBoard().lanes);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const patch = (key: string, edit: Partial<BoardLane>) =>
    change(lanes.map((lane) => (lane.id === key ? { ...lane, ...edit } : lane)));
  const swap = (i: number, j: number) => {
    const copy = [...lanes];
    copy[i] = lanes[j]!;
    copy[j] = lanes[i]!;
    change(copy);
  };
  async function save() {
    if (!id || busy) return;
    setBusy(true);
    try {
      const board = await api().board.save(id, { id: initial?.id ?? '', name, lanes });
      onSaved(id, board);
    } catch (e) {
      setError(String(e).split('Error: ').pop()!);
      setBusy(false);
    }
  }
  return (
    <Modal
      title={initial ? 'Настроить рабочее пространство' : 'Новое рабочее пространство'}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p className="mb-4 text-sm text-ink-2">
          Пространство объединяет задачи одного направления внутри проекта. Его колонки задают этапы
          работы.
        </p>
        <Field label="Проект">
          <select
            aria-label="Проект пространства"
            className={inputClass}
            required
            disabled={locked || !!initial}
            value={id}
            onChange={(event) => select(event.target.value)}
          >
            <option value="">Выберите проект</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.clientName} · {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Название пространства">
          <input
            aria-label="Название пространства"
            required
            value={name}
            onChange={(event) => rename(event.target.value)}
            className={inputClass}
            placeholder="Например, Поддержка"
          />
        </Field>
        <section className="workspace-lane-editor">
          <h3 className="mb-1 text-sm font-medium">Колонки и порядок</h3>
          <p className="mb-3 text-xs leading-relaxed text-ink-2">
            Названия видны на доске, а статус связывает колонку с общим списком задач. Фиксированная
            цена начисляется только в колонке «Готово».
          </p>
          {lanes.map((lane, index) => {
            const extra = lane.status !== lane.id;
            return (
              <div key={lane.id} className="workspace-lane-row">
                <input
                  aria-label={'Название колонки ' + (index + 1)}
                  required
                  disabled={lane.id === 'done'}
                  value={lane.name}
                  className={inputClass}
                  onChange={(event) => patch(lane.id, { name: event.target.value })}
                />
                {extra ? (
                  <select
                    className="rounded border border-line bg-surface px-1 py-2 text-xs"
                    aria-label={'Статус колонки ' + (index + 1)}
                    value={lane.status}
                    onChange={(event) =>
                      patch(lane.id, { status: event.target.value as BoardLane['status'] })
                    }
                  >
                    {TASK_STATUSES.filter((s) => s !== 'done').map((status) => (
                      <option key={status} value={status}>
                        {TASK_STATUS_RU[status]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="pl-1 text-xs text-ink-3">{TASK_STATUS_RU[lane.status]}</span>
                )}
                <div className="flex">
                  <button
                    type="button"
                    className={smallButton}
                    aria-label={'Выше · ' + lane.name}
                    disabled={!index}
                    onClick={() => swap(index, index - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={smallButton}
                    aria-label={'Ниже · ' + lane.name}
                    disabled={index === lanes.length - 1}
                    onClick={() => swap(index, index + 1)}
                  >
                    ↓
                  </button>
                  {extra && (
                    <button
                      type="button"
                      className={smallButton}
                      aria-label={'Удалить колонку ' + lane.name}
                      onClick={() => change(lanes.filter((item) => item !== lane))}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <button
            type="button"
            className="my-2 text-sm text-accent"
            onClick={() => {
              const copy = [...lanes];
              copy.splice(
                lanes.findIndex((l) => l.id === 'done'),
                0,
                { id: 'col-' + crypto.randomUUID(), name: '', status: 'doing' }
              );
              change(copy);
            }}
          >
            + Добавить колонку
          </button>
        </section>
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="form-actions mt-3 flex justify-end gap-2">
          <button type="button" className={ghostButton} onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={primaryButton} disabled={busy || !id}>
            {initial ? 'Сохранить изменения' : 'Создать пространство'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
