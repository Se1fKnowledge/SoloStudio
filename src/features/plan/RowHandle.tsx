import { useLayoutEffect, useRef, type DragEvent, type ReactElement } from 'react';
import type { PlanMove, PlanRow } from '@shared/ipc-api';
import { Icon } from '@shared/ui/Icon';

export type RowDrop = Pick<PlanMove, 'id' | 'targetId' | 'placement'>;

/** У полосы дат свой жест. Перетаскивание строки начинается только за ручку. */
export function RowHandle({
  rows,
  index,
  busy,
  onStart,
  onCancel,
  onMove
}: {
  rows: PlanRow[];
  index: number;
  busy: boolean;
  onStart: (row: PlanRow) => void;
  onCancel: () => void;
  onMove: (drop: RowDrop) => void;
}): ReactElement | null {
  const grip = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (grip.current === document.activeElement) {
      grip.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [index]);
  const row = rows[index];
  if (!row) return null;
  const canMove =
    rows[index - 1]?.projectId === row.projectId || rows[index + 1]?.projectId === row.projectId;
  if (!canMove) return <span className="w-6 shrink-0" />;

  function start(event: DragEvent<HTMLButtonElement>, task: PlanRow): void {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', task.title);
    onStart(task);
  }

  return (
    <button
      ref={grip}
      type="button"
      draggable={!busy}
      aria-disabled={busy}
      aria-label={`Переместить задачу «${row.title}»`}
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
      title="Перетащите строку или нажмите ↑ / ↓. В начало или конец — Home / End"
      className="plan-grip flex h-9 w-6 shrink-0 scroll-mt-14 items-center justify-center rounded text-ink-3 hover:bg-surface-2 hover:text-accent"
      onDragStart={(event) => start(event, row)}
      onDragEnd={onCancel}
      onKeyDown={(event) => {
        const { key } = event;
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
        event.preventDefault();
        if (busy) return;
        const before = key === 'ArrowUp' || key === 'Home';
        const target =
          key === 'Home'
            ? rows.find((r) => r.projectId === row.projectId)
            : key === 'End'
              ? rows.findLast((r) => r.projectId === row.projectId)
              : rows[index + (before ? -1 : 1)];
        if (target?.projectId !== row.projectId || target.id === row.id) return;
        onMove({ id: row.id, targetId: target.id, placement: before ? 'before' : 'after' });
      }}
    >
      <Icon name="grip" size={18} />
    </button>
  );
}
