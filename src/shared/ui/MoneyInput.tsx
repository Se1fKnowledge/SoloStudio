import { useRef, useLayoutEffect, useState } from 'react';
import { currency, groupMoney } from '../money';
import { inputClass } from './Field';

/** Храним строку суммы отдельно от единицы валюты. При группировке цифр сохраняем позицию курсора. */
export function MoneyInput({
  code,
  value,
  onChange,
  required,
  autoFocus
}: {
  code?: string;
  value: string;
  onChange: (raw: string) => void;
  required?: boolean;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [focused, focus] = useState(false);
  const display = groupMoney(value, focused);
  useLayoutEffect(() => {
    if (!ref.current || caret.current === null) return;
    ref.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  return (
    <span className="relative block">
      <input
        ref={ref}
        inputMode="decimal"
        autoFocus={autoFocus}
        required={required}
        className={inputClass + ' tabular-nums'}
        style={{ paddingRight: '2.25rem' }}
        value={display}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
        onChange={(event) => {
          const field = event.currentTarget;
          const raw = field.value
            .replace(/\s/g, '')
            .replace('.', ',')
            .replace(/[₽€$₸]$/, '');
          if (!/^-?\d*(,\d{0,2})?$/.test(raw)) return;
          const count = field.value.slice(0, field.selectionStart ?? 0).replace(/\s/g, '').length;
          const next = groupMoney(raw, true);
          let position = 0;
          for (let n = 0; n < count && position < next.length; position++)
            if (next[position] !== ' ') n++;
          caret.current = position;
          onChange(raw);
        }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-3"
      >
        {code ? currency(code).symbol : ''}
      </span>
    </span>
  );
}
