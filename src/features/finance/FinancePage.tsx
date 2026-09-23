import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { useToday } from '@/clock';
import { formatMinor } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { addDays, humanDay, startOfWeek } from '@shared/dates';
import { Bars, Donut } from '@shared/ui/Charts';
import { plainButton, smallButton } from '@shared/ui/Field';
import type {
  FinanceRange,
  FinanceSummary,
  MoneyRow,
  ProjectEfficiency
} from '@shared/ipc-api';
import { MoneyForm } from './MoneyForm';

type Preset = 'day' | 'week' | 'month' | 'year' | 'custom';

const PRESET_RU: Record<Preset, string> = {
  day: 'день',
  week: 'неделя',
  month: 'месяц',
  year: 'год',
  custom: 'свой период'
};

const PRESETS: Preset[] = ['day', 'week', 'month', 'year', 'custom'];

/**
 * Финансовый дашборд (БТ3).
 *
 * Три суммы, которые легко перепутать, разведены намеренно: заработано —
 * стоимость учтённой работы, получено — деньги, которые действительно
 * пришли, ожидает оплаты — разница. Прибыль показана дважды, по начислению
 * и по деньгам: первая отвечает на вопрос «сколько я заработал», вторая —
 * «сколько у меня есть».
 */
export function FinancePage(): ReactElement {
  const today = useToday();
  const [preset, setPreset] = useState<Preset>('month');
  const [range, setRange] = useState<FinanceRange>(() => rangeFor('month', today));

  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [income, setIncome] = useState<{ day: string; earnedMinor: number; minutes: number }[]>([]);
  const [efficiency, setEfficiency] = useState<ProjectEfficiency[]>([]);
  const [money, setMoney] = useState<MoneyRow[]>([]);
  const [form, setForm] = useState<{ kind: 'expense' | 'payment'; row: MoneyRow | null } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  function reload(): void {
    void Promise.all([
      api().finance.summary(range),
      api().finance.incomeByDay(range),
      api().finance.efficiency(range),
      api().finance.money(range, null)
    ])
      .then(([summaryRow, days, projects, rows]) => {
        setSummary(summaryRow);
        setIncome(days);
        setEfficiency(projects);
        setMoney(rows);
        setError(null);
      })
      .catch((cause: unknown) => setError(message(cause)));
  }

  useEffect(reload, [range]);

  function choose(value: Preset): void {
    setPreset(value);
    if (value !== 'custom') setRange(rangeFor(value, today));
  }

  const bucket = summary?.buckets[0] ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      {error !== null && <p className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
          {PRESETS.map((value) => (
            <button
              key={value}
              onClick={() => choose(value)}
              className={`rounded px-2.5 py-1 text-xs ${
                preset === value
                  ? 'bg-accent/15 font-medium text-accent'
                  : 'text-ink-2 hover:bg-surface-2'
              }`}
            >
              {PRESET_RU[value]}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex items-center gap-2 text-sm">
            <input
              type="date"
              className="rounded-lg border border-line bg-surface px-2 py-1.5"
              value={range.from}
              onChange={(event) => setRange({ ...range, from: event.target.value })}
            />
            <span className="text-ink-3">—</span>
            <input
              type="date"
              className="rounded-lg border border-line bg-surface px-2 py-1.5"
              value={range.to}
              onChange={(event) => setRange({ ...range, to: event.target.value })}
            />
          </div>
        )}

        <span className="text-xs text-ink-3">
          {humanDay(range.from)} — {humanDay(range.to)}
        </span>

        <div className="ml-auto flex gap-2">
          <button className={plainButton} onClick={() => setForm({ kind: 'expense', row: null })}>
            + расход
          </button>
          <button className={plainButton} onClick={() => setForm({ kind: 'payment', row: null })}>
            + поступление
          </button>
        </div>
      </div>

      {summary !== null && summary.buckets.length === 0 && (
        <p className="rounded-app border border-line bg-surface px-4 py-8 text-center text-sm text-ink-3">
          За этот период не было ни работы, ни денег.
        </p>
      )}

      {summary?.buckets.map((row) => (
        <section key={row.currency} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Card title="заработано" value={formatMinor(row.earnedMinor, row.currency)} />
          <Card title="получено" value={formatMinor(row.paidMinor, row.currency)} tone="ok" />
          <Card
            title="ожидает оплаты"
            value={formatMinor(row.awaitingMinor, row.currency)}
            tone={row.awaitingMinor > 0 ? 'warn' : undefined}
            hint={row.overpaidMinor > 0 ? `переплата ${formatMinor(row.overpaidMinor, row.currency)}` : undefined}
          />
          <Card title="расходы" value={formatMinor(row.expensesMinor, row.currency)} />
          <Card
            title="прибыль по начислению"
            value={formatMinor(row.accrualProfitMinor, row.currency)}
            tone={row.accrualProfitMinor < 0 ? 'danger' : 'ok'}
            hint="заработано минус расходы"
          />
          <Card
            title="прибыль по деньгам"
            value={formatMinor(row.cashProfitMinor, row.currency)}
            tone={row.cashProfitMinor < 0 ? 'danger' : undefined}
            hint={`получено минус расходы · ${formatMinutes(row.minutes)}`}
          />
        </section>
      ))}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-app border border-line bg-surface p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Доход по дням
          </h2>
          <Bars
            slices={income.slice(-14).map((row) => ({
              id: row.day,
              label: humanDay(row.day),
              value: row.earnedMinor,
              hint: formatMinor(row.earnedMinor, bucket?.currency ?? 'RUB')
            }))}
          />
        </section>

        <section className="rounded-app border border-line bg-surface p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Доли проектов в заработке
          </h2>
          <Donut
            slices={efficiency
              .filter((row) => row.earnedMinor > 0)
              .map((row) => ({
                id: row.projectId,
                label: row.name,
                value: row.earnedMinor,
                hint: formatMinor(row.earnedMinor, row.currency)
              }))}
            total={formatMinor(bucket?.earnedMinor ?? 0, bucket?.currency ?? 'RUB')}
            caption={PRESET_RU[preset]}
          />
        </section>
      </div>

      <section className="rounded-app border border-line bg-surface">
        <header className="grid grid-cols-[2fr_1.2fr_1fr_1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-xs text-ink-3">
          <span>проект</span>
          <span>клиент</span>
          <span className="text-right">времени</span>
          <span className="text-right">заработано</span>
          <span className="text-right">прибыль</span>
          <span className="text-right">за час</span>
        </header>

        {efficiency.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-ink-3">
            Сравнивать нечего: за период по проектам не было ни работы, ни денег.
          </p>
        )}

        {efficiency.map((row) => (
          <div
            key={row.projectId}
            className="grid grid-cols-[2fr_1.2fr_1fr_1fr_1fr_1fr] items-center gap-3 border-b border-line px-4 py-2 text-sm last:border-b-0"
          >
            <span className="truncate">
              {row.name}
              {row.completed && <span className="ml-2 text-[11px] text-ok">завершён</span>}
            </span>
            <span className="truncate text-ink-2">{row.clientName}</span>
            <span className="text-right font-mono">{formatMinutes(row.minutes)}</span>
            <span className="text-right font-mono">
              {formatMinor(row.earnedMinor, row.currency)}
            </span>
            <span
              className={`text-right font-mono ${row.profitMinor < 0 ? 'text-danger' : ''}`}
            >
              {formatMinor(row.profitMinor, row.currency)}
            </span>
            <span className="text-right font-mono">
              {row.minutes === 0 ? '—' : `${formatMinor(row.perHourMinor, row.currency)}/ч`}
            </span>
          </div>
        ))}
      </section>

      <section className="rounded-app border border-line bg-surface">
        <header className="grid grid-cols-[1.2fr_2fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-xs text-ink-3">
          <span>день</span>
          <span>что это</span>
          <span className="text-right">сумма</span>
          <span className="text-right" />
        </header>

        {money.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-ink-3">
            Расходов и поступлений за период нет.
          </p>
        )}

        {money.map((row) => (
          <div
            key={`${row.kind}-${row.id}`}
            className="grid grid-cols-[1.2fr_2fr_1fr_1fr] items-center gap-3 border-b border-line px-4 py-2 text-sm last:border-b-0"
          >
            <span className="text-ink-2">{humanDay(row.day)}</span>
            <span className="min-w-0 truncate">
              <span className={row.kind === 'payment' ? 'text-ok' : 'text-warn'}>
                {row.kind === 'payment' ? 'поступление' : row.title}
              </span>
              {row.note !== '' && <span className="ml-2 text-xs text-ink-3">{row.note}</span>}
            </span>
            <span className="text-right font-mono">
              {row.kind === 'payment' ? '+' : '−'}
              {formatMinor(row.amountMinor, row.currency)}
            </span>
            <span className="flex justify-end gap-1">
              <button className={smallButton} onClick={() => setForm({ kind: row.kind, row })}>
                правка
              </button>
              <button
                className={smallButton}
                onClick={() => {
                  if (!window.confirm('Удалить запись?')) return;
                  const remove =
                    row.kind === 'payment'
                      ? api().finance.removePayment(row.id)
                      : api().finance.removeExpense(row.id);
                  void remove.then(reload).catch((cause: unknown) => setError(message(cause)));
                }}
              >
                удалить
              </button>
            </span>
          </div>
        ))}
      </section>

      {form !== null && (
        <MoneyForm
          kind={form.kind}
          row={form.row}
          today={today}
          onClose={() => {
            setForm(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function Card({
  title,
  value,
  hint,
  tone
}: {
  title: string;
  value: string;
  hint?: string;
  tone?: 'ok' | 'warn' | 'danger';
}): ReactElement {
  const colour =
    tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : tone === 'danger' ? 'text-danger' : '';

  return (
    <div className="rounded-app border border-line bg-surface px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-ink-3">{title}</div>
      <div className={`mt-1 font-mono text-lg ${colour}`}>{value}</div>
      {hint !== undefined && <div className="mt-0.5 text-[11px] text-ink-3">{hint}</div>}
    </div>
  );
}

/** Границы периода по выбранной кнопке. Свой период задаётся руками. */
function rangeFor(preset: Preset, today: string): FinanceRange {
  if (preset === 'day') return { from: today, to: today };
  if (preset === 'week') {
    const start = startOfWeek(today);
    return { from: start, to: addDays(start, 6) };
  }
  if (preset === 'year') {
    const year = today.slice(0, 4);
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  if (preset === 'month') {
    const month = today.slice(0, 7);
    // Последний день месяца не вычисляем: тридцать первое подходит всегда,
    // потому что сравнение идёт по строкам, а дат «2026-02-31» не бывает.
    return { from: `${month}-01`, to: `${month}-31` };
  }
  return { from: today, to: today };
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}
