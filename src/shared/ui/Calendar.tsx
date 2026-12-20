import { useState, type KeyboardEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Temporal } from '@js-temporal/polyfill';
import { useToday } from '@/clock';
import { addDays, startOfWeek } from '../dates';
import type { FinanceRange } from '../ipc-api';
import { Icon } from './Icon';
import { Arrow } from './Navigation';
import { Modal } from './Modal';
import { primaryButton, ghostButton } from './Field';

const months = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь'
];
const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function dateLabel(day: string): string {
  return day.split('-').reverse().join('.');
}

export function rangeLabel({ from, to }: FinanceRange): string {
  if (from === to) return dateLabel(from);
  return (
    (from.slice(0, 4) === to.slice(0, 4) ? dateLabel(from).slice(0, 5) : dateLabel(from)) +
    ' – ' +
    dateLabel(to)
  );
}

type DialogProps = {
  title: string;
  initial: FinanceRange;
  close: () => void;
  apply: (range: FinanceRange) => void;
  single?: boolean;
  optional?: boolean;
  min?: string;
};

export function CalendarDialog({
  title,
  initial,
  close,
  apply,
  single,
  optional,
  min
}: DialogProps): ReactElement {
  const today = useToday();
  const [focus, setFocus] = useState(initial.from);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [end, setEnd] = useState(false);
  const date = Temporal.PlainDate.from(focus);
  const monthStart = date.with({ day: 1 }).toString();
  const first = startOfWeek(monthStart);

  function pick(day: string): void {
    if (single) {
      apply({ from: day, to: day });
      return;
    }
    if (!end) {
      setFrom(day);
      setTo('');
      setEnd(true);
    } else {
      setFrom(day < from ? day : from);
      setTo(day < from ? from : day);
      setEnd(false);
    }
    setFocus(day);
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, day: string): void {
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7
    };
    const offset = offsets[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = addDays(day, offset);
    if (min && next < min) return;
    const grid = event.currentTarget.parentElement;
    setFocus(next);
    requestAnimationFrame(() =>
      grid?.querySelector<HTMLButtonElement>('[data-day="' + next + '"]')?.focus()
    );
  }
  const years = Array.from({ length: 51 }, (_, i) => date.year - 25 + i).filter(
    (y) => y > 0 && y <= 9999
  );
  return createPortal(
    <Modal title={title} onClose={close}>
      <div className="studio-calendar">
        {!single && (
          <div className="calendar-range">
            <button
              type="button"
              aria-pressed={!end}
              onClick={() => {
                setEnd(false);
                setFocus(from);
              }}
            >
              С <strong>{dateLabel(from)}</strong>
            </button>
            <button
              type="button"
              aria-pressed={end}
              onClick={() => {
                setEnd(true);
                setFocus(to || from);
              }}
            >
              По <strong>{to ? dateLabel(to) : 'Выберите дату'}</strong>
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <Arrow
            label="Предыдущий месяц"
            onClick={() => setFocus(date.subtract({ months: 1 }).toString())}
          />
          <select
            aria-label="Месяц календаря"
            value={date.month}
            onChange={(event) =>
              setFocus(date.with({ month: Number(event.target.value) }).toString())
            }
          >
            {months.map((label, i) => (
              <option key={label} value={i + 1}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Год календаря"
            value={date.year}
            onChange={(event) =>
              setFocus(date.with({ year: Number(event.target.value) }).toString())
            }
          >
            {years.map((year) => (
              <option key={year}>{year}</option>
            ))}
          </select>
          <Arrow
            forward
            label="Следующий месяц"
            onClick={() => setFocus(date.add({ months: 1 }).toString())}
          />
        </div>
        <div className="calendar-grid">
          {days.map((day) => (
            <span key={day}>{day}</span>
          ))}
          {Array.from({ length: 42 }, (_, i) => {
            const day = addDays(first, i);
            const edge = day === from || day === to;
            return (
              <button
                key={day}
                type="button"
                data-day={day}
                aria-label={dateLabel(day)}
                aria-current={day === today ? 'date' : undefined}
                aria-pressed={edge}
                data-muted={day.slice(0, 7) !== monthStart.slice(0, 7)}
                data-between={day > from && day < to}
                tabIndex={day === focus ? 0 : -1}
                disabled={!!min && day < min}
                onKeyDown={(event) => navigate(event, day)}
                onClick={() => pick(day)}
              >
                {Number(day.slice(8))}
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
          <button
            type="button"
            className="text-accent disabled:opacity-40"
            disabled={!!min && min > today}
            onClick={() => {
              if (single) pick(today);
              else {
                setFocus(today);
                setFrom(today);
                setTo(today);
                setEnd(false);
              }
            }}
          >
            Сегодня
          </button>
          {optional && (
            <button
              type="button"
              className={ghostButton}
              onClick={() => apply({ from: '', to: '' })}
            >
              Очистить
            </button>
          )}
          <span className="flex-1" />
          <button type="button" className={ghostButton} onClick={close}>
            Отмена
          </button>
          {!single && (
            <button
              type="button"
              className={primaryButton}
              disabled={!to}
              onClick={() => apply({ from, to })}
            >
              Применить
            </button>
          )}
        </div>
      </div>
    </Modal>,
    document.body
  );
}

export function DateField({
  value,
  onChange,
  label,
  optional,
  min
}: {
  value: string;
  onChange: (day: string) => void;
  label: string;
  optional?: boolean;
  min?: string;
}): ReactElement {
  const today = useToday();
  const [open, setOpen] = useState(false);
  const day = min && (value || today) < min ? min : value || today;
  return (
    <>
      <button
        className="studio-date"
        aria-label={label}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="calendar" size={15} />
        {value ? dateLabel(value) : 'Выбрать дату'}
      </button>
      {open && (
        <CalendarDialog
          title={label}
          initial={{ from: day, to: day }}
          single
          min={min}
          optional={optional}
          close={() => setOpen(false)}
          apply={(range) => {
            onChange(range.from);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
