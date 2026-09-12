import type { ReactElement, ReactNode } from 'react';

/** Подпись над полем ввода. Оформления минимум: M1 про данные, не про красоту. */
export function Field({
  label,
  hint,
  children
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-xs text-ink-2">{label}</span>
      {children}
      {hint !== undefined && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-lg border border-line bg-surface-2 px-3 py-2 outline-none focus:border-accent';
