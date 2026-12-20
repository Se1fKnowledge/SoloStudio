import { useState, type ReactElement } from 'react';
import { addDays, startOfWeek } from '../dates';
import { PERIOD_PRESET_RU, PERIOD_PRESETS, type PeriodPreset } from '../periods';
import type { FinanceRange } from '../ipc-api';
import type { PeriodFilter } from '../../store/periodFilter';
import { CalendarDialog, rangeLabel } from './Calendar';
import { Icon } from './Icon';
import { Arrow } from './Navigation';

export function Pager({
  label,
  prev,
  next,
  open,
  back,
  forward,
  reset
}: {
  label: string;
  prev: string;
  next: string;
  open: () => void;
  back?: () => void;
  forward?: () => void;
  reset?: () => void;
}): ReactElement {
  return (
    <div className="period-pager">
      {back && <Arrow label={prev} onClick={back} />}
      <button
        type="button"
        className="period-dates"
        title="Открыть календарь"
        aria-haspopup="dialog"
        onClick={open}
      >
        <Icon name="calendar" size={15} />
        {label}
      </button>
      {forward && <Arrow label={next} forward onClick={forward} />}
      {reset && (
        <button
          type="button"
          className="period-reset"
          title="Вернуться к текущему периоду"
          onClick={reset}
        >
          Сегодня
        </button>
      )}
    </div>
  );
}

export function PeriodToolbar({
  control,
  allowAll = false,
  onChange,
  compact = false
}: {
  control: PeriodFilter;
  allowAll?: boolean;
  onChange?: () => void;
  compact?: boolean;
}): ReactElement {
  const { preset, range } = control;
  const [open, setOpen] = useState(false);
  const choices = PERIOD_PRESETS.filter((value) => allowAll || value !== 'all');
  function choose(value: PeriodPreset): void {
    if (value === 'custom') {
      setOpen(true);
      return;
    }
    control.choose(value);
    onChange?.();
  }
  const move = (direction: -1 | 1) => {
    control.move(direction);
    onChange?.();
  };
  const all = preset === 'all';
  return (
    <div className="period-toolbar" data-compact={compact}>
      <div className="period-presets">
        {choices.map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={preset === value}
            onClick={() => choose(value)}
          >
            {PERIOD_PRESET_RU[value]}
          </button>
        ))}
      </div>
      <select
        aria-label="Период"
        value={preset}
        onChange={(event) => choose(event.target.value as PeriodPreset)}
      >
        {choices.map((value) => (
          <option key={value} value={value}>
            {PERIOD_PRESET_RU[value]}
          </option>
        ))}
      </select>
      <Pager
        label={all ? 'Выбрать даты' : rangeLabel(range)}
        prev="Предыдущий период"
        next="Следующий период"
        open={() => setOpen(true)}
        back={all ? undefined : () => move(-1)}
        forward={all ? undefined : () => move(1)}
        reset={control.shifted ? () => choose(preset === 'custom' ? 'day' : preset) : undefined}
      />
      {open && (
        <CalendarDialog
          title="Свой период"
          initial={range}
          close={() => setOpen(false)}
          apply={(value) => {
            setOpen(false);
            control.setRange(value);
            onChange?.();
          }}
        />
      )}
    </div>
  );
}

/** День, сетка недели и Гант перемещаются без переноса задач и отрезков. */
export function DateStepper({
  from,
  today,
  unit,
  onChange,
  plan
}: {
  from: string;
  today: string;
  unit: 'day' | 'week';
  onChange: (value: string) => void;
  plan?: { length: number; custom: boolean; select: (value: FinanceRange | null) => void };
}): ReactElement {
  const [open, setOpen] = useState(false);
  const week = unit === 'week';
  const base = week ? startOfWeek(today) : today;
  const step = plan?.custom ? plan.length : week ? 7 : 1;
  const range = { from, to: addDays(from, (plan?.length ?? step) - 1) };
  return (
    <>
      <Pager
        label={rangeLabel(range)}
        prev={plan?.custom ? 'Предыдущий период' : week ? 'Предыдущая неделя' : 'Предыдущий день'}
        next={plan?.custom ? 'Следующий период' : week ? 'Следующая неделя' : 'Следующий день'}
        back={() => onChange(addDays(from, -step))}
        forward={() => onChange(addDays(from, step))}
        reset={
          from !== base || plan?.custom
            ? () => {
                plan?.select(null);
                onChange(base);
              }
            : undefined
        }
        open={() => setOpen(true)}
      />
      {open && (
        <CalendarDialog
          title={plan ? 'Период плана' : week ? 'Выберите день недели' : 'Выберите день'}
          initial={range}
          single={!plan}
          close={() => setOpen(false)}
          apply={(selected) => {
            setOpen(false);
            if (plan) plan.select(selected);
            else onChange(week ? startOfWeek(selected.from) : selected.from);
          }}
        />
      )}
    </>
  );
}
