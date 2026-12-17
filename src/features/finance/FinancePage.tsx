import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { useToday } from '@/clock';
import { formatMinor, formatTotals } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { humanDay, shortDay, daysBetween, isCalendarDay } from '@shared/dates';
import { PERIOD_PRESETS as PRESETS, PERIOD_PRESET_RU as PRESET_RU } from '@shared/periods';
import { usePeriodFilter } from '../../store/periodFilter';
import { Donut, StackedColumns, type Column } from '@shared/ui/Charts';
import { plainButton, smallButton } from '@shared/ui/Field';
import {
  WHOLE_SCOPE,
  type FinanceRange,
  type FinanceScope,
  type FinanceSummary,
  type IncomeByCurrency,
  type IncomeChart,
  type IncomeStep,
  type MoneyRow,
  type ProjectEfficiency
} from '@shared/ipc-api';
import { MoneyForm } from './MoneyForm';
import { createScreenState } from '../../store/screenState';

const useMoneyKind = createScreenState<MoneyRow['kind'] | ''>('');

/**
 * Финансовый дашборд (БТ3).
 *
 * Три суммы, которые легко перепутать, разведены намеренно: заработано —
 * стоимость учтённой работы, получено — деньги, которые действительно
 * пришли, ожидает оплаты — разница. Прибыль показана дважды, по начислению
 * и по деньгам: первая отвечает на вопрос «сколько я заработал», вторая —
 * «сколько у меня есть».
 *
 * Один и тот же экран показывает все деньги, деньги клиента или проекта —
 * его встраивают в карточки клиента и проекта с нужной областью. Внутри
 * проекта доход раскладывается по задачам, а сравнение проектов прячется:
 * сравнивать там не с чем.
 */
export function FinancePage({ scope = WHOLE_SCOPE }: { scope?: FinanceScope }): ReactElement {
  const today = useToday();
  const { clientId, projectId } = scope;
  const areaKey = projectId ?? clientId ?? 'global';
  const { preset, range, choose, setRange } = usePeriodFilter('money:' + areaKey, today);

  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [income, setIncome] = useState<IncomeChart | null>(null);
  /** Шаг, выбранный руками; null — по длине периода. */
  const [chosenStep, setChosenStep] = useState<IncomeStep | null>(null);
  const [metric, setMetric] = useState<'money' | 'time'>('money');
  const [efficiency, setEfficiency] = useState<ProjectEfficiency[]>([]);
  const [money, setMoney] = useState<MoneyRow[]>([]);
  const [form, setForm] = useState<{ kind: 'expense' | 'payment'; row: MoneyRow | null } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const allowed = allowedSteps(range);
  const step =
    chosenStep !== null && allowed.includes(chosenStep) ? chosenStep : defaultStep(range);
  const [kind, setKind] = useMoneyKind(areaKey);
  const visibleMoney = kind ? money.filter((row) => row.kind === kind) : money;

  function reload(): void {
    const area: FinanceScope = { clientId, projectId };
    void Promise.all([
      api().finance.summary(range, area),
      api().finance.income(range, area, step),
      api().finance.efficiency(range, area),
      api().finance.money(range, area)
    ])
      .then(([summaryRow, chart, projects, rows]) => {
        setSummary(summaryRow);
        setIncome(chart);
        setEfficiency(projects);
        setMoney(rows);
        setError(null);
      })
      .catch((cause: unknown) => setError(message(cause)));
  }

  useEffect(reload, [range, clientId, projectId, step]);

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
            hint={
              row.overpaidMinor > 0
                ? `переплата ${formatMinor(row.overpaidMinor, row.currency)}`
                : undefined
            }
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

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="rounded-app border border-line bg-surface p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-3">
              {metric === 'money' ? 'Доход' : 'Время'} по {STEP_RU[step]}
              {projectId !== null ? ' и задачам' : ' и проектам'}
            </h2>
            <div className="ml-auto flex items-center gap-1 rounded-lg border border-line p-0.5">
              {(['money', 'time'] as const).map((value) => (
                <button
                  key={value}
                  onClick={() => setMetric(value)}
                  className={`rounded px-2 py-0.5 text-xs ${
                    metric === value
                      ? 'bg-accent/15 font-medium text-accent'
                      : 'text-ink-2 hover:bg-surface-2'
                  }`}
                >
                  {value === 'money' ? 'деньги' : 'время'}
                </button>
              ))}
            </div>
            {allowed.length > 1 && (
              <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
                {allowed.map((value) => (
                  <button
                    key={value}
                    onClick={() => setChosenStep(value)}
                    className={`rounded px-2 py-0.5 text-xs ${
                      step === value
                        ? 'bg-accent/15 font-medium text-accent'
                        : 'text-ink-2 hover:bg-surface-2'
                    }`}
                  >
                    {STEP_BUTTON_RU[value]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {(income === null || income.currencies.length === 0) && (
            <StackedColumns series={[]} columns={chartColumns(income, null, metric)} />
          )}
          {income?.currencies.map((row) => (
            <div key={row.currency} className="mb-4 last:mb-0">
              {income.currencies.length > 1 && (
                <div className="mb-1 text-xs text-ink-3">{row.currency}</div>
              )}
              <StackedColumns
                series={row.series.map((series) => ({
                  id: series.id,
                  label: series.label,
                  hint:
                    metric === 'money'
                      ? formatMinor(series.amountMinor, row.currency)
                      : formatMinutes(series.minutes)
                }))}
                columns={chartColumns(income, row, metric)}
              />
            </div>
          ))}
        </section>

        <section className="rounded-app border border-line bg-surface p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Доли {projectId !== null ? 'задач' : 'проектов'}{' '}
            {metric === 'money' ? 'в заработке' : 'во времени'}
          </h2>
          {income?.currencies.length === 0 && (
            <p className="text-sm text-ink-3">За этот период нет работы.</p>
          )}
          {income?.currencies.map((row) => (
            <div className="finance-donut" key={row.currency}>
              <Donut
                size={150}
                slices={row.series
                  .filter(
                    (series) => (metric === 'money' ? series.amountMinor : series.minutes) > 0
                  )
                  .map((series) => ({
                    id: series.id,
                    label: series.label,
                    value: metric === 'money' ? series.amountMinor : series.minutes,
                    hint:
                      metric === 'money'
                        ? formatMinor(series.amountMinor, row.currency)
                        : formatMinutes(series.minutes)
                  }))}
                total={
                  metric === 'money'
                    ? formatTotals(
                        row.series.map((s) => ({
                          currency: row.currency,
                          amountMinor: s.amountMinor
                        }))
                      )
                    : formatMinutes(row.series.reduce((sum, s) => sum + s.minutes, 0))
                }
                caption={income.currencies.length > 1 ? row.currency : PRESET_RU[preset]}
              />
            </div>
          ))}
        </section>
      </div>

      {projectId === null && (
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
              <span className={`text-right font-mono ${row.profitMinor < 0 ? 'text-danger' : ''}`}>
                {formatMinor(row.profitMinor, row.currency)}
              </span>
              <span className="text-right font-mono">
                {row.minutes === 0 ? '—' : `${formatMinor(row.perHourMinor, row.currency)}/ч`}
              </span>
            </div>
          ))}
        </section>
      )}

      <section className="rounded-app border border-line bg-surface">
        <div className="task-filters border-b border-line px-4 py-3">
          <select
            aria-label="Вид операции"
            value={kind}
            data-active={!!kind}
            onChange={(event) => setKind(event.target.value as MoneyRow['kind'] | '')}
          >
            <option value="">все операции</option>
            <option value="payment">поступления</option>
            <option value="expense">расходы</option>
          </select>
          {kind && (
            <button className="text-accent" onClick={() => setKind('')}>
              Сбросить
            </button>
          )}
          <span className="ml-auto" aria-live="polite">
            Показано {visibleMoney.length} из {money.length}
          </span>
        </div>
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

        {money.length > 0 && !visibleMoney.length && (
          <p className="px-4 py-6 text-center text-sm text-ink-3">
            Операций выбранного вида за период нет.
          </p>
        )}
        {visibleMoney.map((row) => (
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
          scope={scope}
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
    tone === 'ok'
      ? 'text-ok'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'danger'
          ? 'text-danger'
          : '';

  return (
    <div className="rounded-app border border-line bg-surface px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-ink-3">{title}</div>
      <div className={`mt-1 font-mono text-lg ${colour}`}>{value}</div>
      {hint !== undefined && <div className="mt-0.5 text-[11px] text-ink-3">{hint}</div>}
    </div>
  );
}

const STEP_RU: Record<IncomeStep, string> = {
  hour: 'часам',
  day: 'дням',
  week: 'неделям',
  month: 'месяцам'
};

const STEP_BUTTON_RU: Record<IncomeStep, string> = {
  hour: 'час',
  day: 'день',
  week: 'неделя',
  month: 'месяц'
};

const MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек'
];
const MONTHS_FULL = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь'
];

function periodDays(range: FinanceRange): number {
  if (range.to < range.from) return 1;
  return isCalendarDay(range.from) && isCalendarDay(range.to)
    ? daysBetween(range.from, range.to) + 1
    : 1;
}

/**
 * Какие шаги осмысленны для периода. Час — только на коротком: за месяц
 * это семьсот столбцов-волосков. Месяц — только на длинном: за неделю это
 * один столбец, сравнивать нечего.
 */
function allowedSteps(range: FinanceRange): IncomeStep[] {
  const days = periodDays(range);
  const steps: IncomeStep[] = [];
  if (days <= 3) steps.push('hour');
  if (days <= 120) steps.push('day');
  if (days >= 14 && days <= 2000) steps.push('week');
  if (days >= 60) steps.push('month');
  return steps.length === 0 ? ['month'] : steps;
}

/** Шаг по умолчанию: час для дня, день для недели и месяца, месяц для года. */
function defaultStep(range: FinanceRange): IncomeStep {
  const days = periodDays(range);
  if (days === 1) return 'hour';
  if (days <= 62) return 'day';
  if (days <= 200) return 'week';
  return 'month';
}

function columnTitle(key: string, step: IncomeStep): string {
  if (step === 'hour') {
    const hour = Number(key.slice(11, 13));
    return `${humanDay(key.slice(0, 10))}, ${key.slice(11, 13)}:00–${String(hour + 1).padStart(2, '0')}:00`;
  }
  if (step === 'week') return `неделя с ${humanDay(key)}`;
  if (step === 'month')
    return `${MONTHS_FULL[Number(key.slice(5, 7)) - 1] ?? ''} ${key.slice(0, 4)}`;
  return humanDay(key);
}

function columnLabel(key: string, step: IncomeStep, index: number): string {
  if (step === 'hour') return key.slice(11, 13);
  if (step === 'month') {
    const month = Number(key.slice(5, 7));
    const name = MONTHS_SHORT[month - 1] ?? '';
    return index === 0 || month === 1 ? `${name} ${key.slice(2, 4)}` : name;
  }
  return shortDay(key);
}

/**
 * Столбцы для диаграммы. Подписи — не под каждым: больше полутора десятков
 * подписей в ряд сливаются в кашу.
 */
function chartColumns(
  chart: IncomeChart | null,
  row: IncomeByCurrency | null,
  metric: 'money' | 'time'
): Column[] {
  if (chart === null) return [];
  const every = Math.max(1, Math.ceil(chart.keys.length / 14));
  return chart.keys.map((key, index) => {
    const parts = (row?.columns[index] ?? []).map((part) => ({
      seriesId: part.seriesId,
      value: metric === 'money' ? part.amountMinor : part.minutes
    }));
    const amount = (row?.columns[index] ?? []).reduce((sum, part) => sum + part.amountMinor, 0);
    const minutes = (row?.columns[index] ?? []).reduce((sum, part) => sum + part.minutes, 0);
    return {
      key,
      label: index % every === 0 ? columnLabel(key, chart.step, index) : '',
      title:
        `${columnTitle(key, chart.step)}: ` +
        (row === null
          ? 'нет работы'
          : `${formatMinor(amount, row.currency)} · ${formatMinutes(minutes)}`),
      parts
    };
  });
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}
