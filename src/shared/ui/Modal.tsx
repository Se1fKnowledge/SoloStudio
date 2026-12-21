import { useEffect, useId, useRef, type ReactElement, type ReactNode } from 'react';

/** Нативный диалог запирает фокус и обрабатывает Escape только на верхнем уровне. */
export function Modal({
  title,
  onClose,
  children
}: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    const first =
      dialog.querySelector<HTMLElement>('[data-initial-focus]') ??
      dialog.querySelector<HTMLElement>('input:not([type="hidden"]):not([type="file"]),textarea');
    first?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="studio-modal m-auto w-full max-w-lg rounded-app border border-line bg-surface text-ink shadow-xl"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }}
    >
      <div className="modal-head">
        <h2 id={id} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        {onClose && (
          <button type="button" aria-label="Закрыть" onClick={onClose}>
            ×
          </button>
        )}
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
