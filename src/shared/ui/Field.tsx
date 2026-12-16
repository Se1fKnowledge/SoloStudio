import type { ReactElement, ReactNode } from 'react';

/** Подпись над полем ввода. Подсказка остаётся видимой при вводе. */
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

export const primaryButton =
  'studio-primary rounded-lg bg-accent px-4 py-2 font-medium text-accent-ink disabled:opacity-50';
export const okButton = 'rounded-lg bg-ok px-4 py-2 font-medium text-white disabled:opacity-50';
export const plainButton =
  'studio-button rounded-lg border border-line px-3 py-2 hover:bg-surface-2 disabled:opacity-50';
export const ghostButton = 'rounded-lg px-3 py-2 text-ink-2 hover:bg-surface-2 disabled:opacity-50';
export const smallButton = 'rounded px-2 py-1 text-xs text-ink-3 hover:bg-surface-2 hover:text-ink';
