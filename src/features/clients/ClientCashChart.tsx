import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { useToday } from '@/clock';
import { clientCashBuckets, type CashStep, type ClientCashBucket } from '@shared/client-finance';
import { humanDay } from '@shared/dates';
import { currency as currencyInfo, formatMinor } from '@shared/money';
import type { MoneyRow } from '@shared/ipc-api';
import type { PeriodFilter } from '../../store/periodFilter';

const stepNames = { day: 'По дням', week: 'По неделям', month: 'По месяцам', year: 'По годам' };
const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const year = (date: string) => date.slice(0, 4);
function span(from: string, to: string) {
  const full = (day: string) => humanDay(day) + ' ' + year(day);
  return from === to ? full(from) : full(from) + ' — ' + full(to);
}

export function ClientCashChart({
  clientId,
  control
}: {
  clientId: string;
  control: PeriodFilter;
}): ReactElement {
  const all = control.preset === 'all';
  const today = useToday();
  const from = all ? '0001-01-01' : control.range.from;
  // Upcoming dates may appear in period controls but aren't actual cash movements.
  const to = all || control.range.to > today ? today : control.range.to;
  const request = clientId + '|' + from + '|' + to;
  const [result, setResult] = useState<{ key: string; rows: MoneyRow[]; error?: true }>();
  const [chosen, choose] = useState('');
  const [hovered, setHovered] = useState<{ key: string; i: number }>();
  const [focused, setFocused] = useState<{ key: string; i: number }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    const rows =
      from > to
        ? Promise.resolve([])
        : api().finance.money({ from, to }, { clientId, projectId: null });
    void rows
      .then((data) => {
        if (live) setResult({ key: request, rows: data });
      })
      .catch(() => {
        if (live) setResult({ key: request, rows: [], error: true });
      });
    return () => {
      live = false;
    };
  }, [request, from, to, clientId, attempt]);

  const ready = result?.key === request;
  const rows = useMemo(() => (ready ? result.rows : []), [ready, result]);
  const codes = useMemo(() => [...new Set(rows.map((row) => row.currency))].toSorted(), [rows]);
  const currency = codes.includes(chosen)
    ? chosen
    : codes.includes('RUB')
      ? 'RUB'
      : (codes[0] ?? '');
  const { step, buckets } = useMemo(
    () => clientCashBuckets(rows, currency, { from, to }, all),
    [rows, currency, from, to, all]
  );
  const graphKey = request + '|' + currency;
  const focusedIndex = focused?.key === graphKey ? focused.i : -1;
  const selected = hovered?.key === graphKey && hovered.i >= 0 ? hovered.i : focusedIndex;
  const point = buckets[selected];
  const totals = buckets.reduce(
    (v, b) => ({ received: v.received + b.receivedMinor, spent: v.spent + b.spentMinor }),
    { received: 0, spent: 0 }
  );

  return (
    <section
      className="client-cash rounded-app border border-line bg-surface"
      aria-label="Денежный результат по клиенту"
    >
      <div className="client-cash-heading">
        <div>
          <h2>Денежный результат по клиенту</h2>
          <p>Полученные платежи минус записанные расходы. Накопление с нуля за выбранный период.</p>
        </div>
        {codes.length > 0 && (
          <div className="view-switch" role="group" aria-label="Валюта графика клиента">
            {codes.map((code) => (
              <button
                type="button"
                key={code}
                aria-pressed={currency === code}
                onClick={() => choose(code)}
              >
                {code}
              </button>
            ))}
          </div>
        )}
      </div>
      {!ready ? (
        <p role="status" className="client-cash-message">
          Загрузка движений денег…
        </p>
      ) : result.error ? (
        <p role="alert" className="client-cash-message">
          Не удалось загрузить движения денег.{' '}
          <button
            type="button"
            className="text-accent"
            onClick={() => {
              setResult(undefined);
              retry((n) => n + 1);
            }}
          >
            Повторить
          </button>
        </p>
      ) : buckets.length === 0 ? (
        <p className="client-cash-message">За этот период поступлений и учтённых расходов нет.</p>
      ) : (
        <>
          <dl className="client-cash-summary">
            <div>
              <dt>Получено</dt>
              <dd className="text-ok">{formatMinor(totals.received, currency)}</dd>
            </div>
            <div>
              <dt>Прямые расходы</dt>
              <dd className="text-danger">{formatMinor(totals.spent, currency)}</dd>
            </div>
            <div>
              <dt>Разница за период</dt>
              <dd className="text-accent">
                {formatMinor(totals.received - totals.spent, currency)}
              </dd>
            </div>
          </dl>
          <div className="client-cash-legend" aria-hidden="true">
            <span data-series="in">Поступления</span>
            <span data-series="out">Расходы</span>
            <span data-series="net">Накопленная разница</span>
          </div>
          <CashPlot
            buckets={buckets}
            currency={currency}
            step={step}
            chosen={selected}
            focused={focusedIndex}
            onHover={(i) => setHovered({ key: graphKey, i })}
            onFocus={(i) => setFocused({ key: graphKey, i })}
          />
          <p className="client-cash-readout" data-cash-period={point?.from}>
            <strong>{point ? span(point.from, point.to) : stepNames[step]}</strong>
            {point
              ? ' · ' + pointDescription(point, currency)
              : ' · Все проекты этого клиента, включая архивные.'}
          </p>
          <details className="client-cash-data">
            <summary>Показать значения по периодам</summary>
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th>Период</th>
                    <th>Поступления</th>
                    <th>Расходы</th>
                    <th>Накопленная разница</th>
                  </tr>
                </thead>
                <tbody>
                  {buckets.map((b) => (
                    <tr key={b.from}>
                      <th scope="row">{span(b.from, b.to)}</th>
                      <td>{formatMinor(b.receivedMinor, currency)}</td>
                      <td>{formatMinor(-b.spentMinor, currency)}</td>
                      <td>{formatMinor(b.cumulativeMinor, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}

function pointDescription(b: ClientCashBucket, code: string) {
  return (
    'Получено: ' +
    formatMinor(b.receivedMinor, code) +
    '; расходы: ' +
    formatMinor(-b.spentMinor, code) +
    '; накопленная разница: ' +
    formatMinor(b.cumulativeMinor, code)
  );
}

function CashPlot({
  buckets,
  currency,
  step,
  chosen,
  focused,
  onHover,
  onFocus
}: {
  buckets: ClientCashBucket[];
  currency: string;
  step: CashStep;
  chosen: number;
  focused: number;
  onHover: (index: number) => void;
  onFocus: (index: number) => void;
}) {
  const width = 960,
    height = 238,
    left = 72,
    right = 24,
    top = 13,
    bottom = 36;
  const slot = (width - left - right) / buckets.length;
  const startX = (i: number) => left + slot * i;
  const centerX = (i: number) => startX(i) + slot / 2;
  const high = buckets.reduce((n, b) => Math.max(n, b.receivedMinor, b.cumulativeMinor), 0);
  const low = buckets.reduce((n, b) => Math.min(n, -b.spentMinor, b.cumulativeMinor), 0);
  const unit = Math.max(1, (high - low) / 5);
  const power = 10 ** Math.floor(Math.log10(unit));
  const factor = [1, 2, 2.5, 5, 10].find((f) => f * power >= unit) ?? 10;
  const tick = Math.max(1, Math.round(power * factor));
  const max = Math.max(tick, Math.ceil(high / tick) * tick);
  const min = Math.floor(low / tick) * tick;
  const y = (n: number) => top + ((max - n) / (max - min)) * (height - top - bottom);
  const zero = y(0);
  const ticks = Array.from({ length: 1 + (max - min) / tick }, (_, i) => min + i * tick);
  const barWidth = Math.min(26, slot * 0.22);
  const hop = Math.ceil(buckets.length / 7);
  const pointLabel = (b: ClientCashBucket) =>
    step === 'year'
      ? year(b.from)
      : step === 'month'
        ? b.from.slice(5, 7) + '.' + year(b.from)
        : humanDay(b.from);
  const points = [
    left + ',' + zero,
    ...buckets.map((b, i) => centerX(i) + ',' + y(b.cumulativeMinor))
  ].join(' ');
  return (
    <div className="client-cash-plot" onPointerLeave={() => onHover(-1)}>
      <div className="client-cash-frame">
        <svg viewBox={'0 0 ' + width + ' ' + height} aria-hidden="true" focusable="false">
          {ticks.map((t) => (
            <g key={t} className={t === 0 ? 'cash-zero' : 'cash-grid'} aria-hidden="true">
              <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} />
              <text x={left - 9} y={y(t) + 4} textAnchor="end">
                {compact.format(t / currencyInfo(currency).minorInMajor)}
              </text>
            </g>
          ))}
          {buckets.map((b, i) => (
            <g key={b.from} aria-hidden="true">
              {i === chosen && (
                <rect
                  className="cash-active"
                  x={startX(i)}
                  y={top}
                  width={slot}
                  height={height - top - bottom}
                  rx={4}
                />
              )}
              {b.receivedMinor > 0 && (
                <rect
                  className="cash-in"
                  x={centerX(i) - barWidth - 2}
                  y={y(b.receivedMinor)}
                  width={barWidth}
                  height={zero - y(b.receivedMinor)}
                  rx={3}
                />
              )}
              {b.spentMinor > 0 && (
                <rect
                  className="cash-out"
                  x={centerX(i) + 2}
                  y={zero}
                  width={barWidth}
                  height={y(-b.spentMinor) - zero}
                  rx={3}
                />
              )}
              {(i % hop === 0 || (i === buckets.length - 1 && i % hop > hop / 2)) && (
                <text x={centerX(i)} y={height - 9} textAnchor="middle">
                  {pointLabel(b)}
                </text>
              )}
            </g>
          ))}
          <polyline className="cash-net" points={points} aria-hidden="true" />
          {buckets.map((b, i) => (
            <circle
              key={b.from}
              className="cash-point"
              cx={centerX(i)}
              cy={y(b.cumulativeMinor)}
              r={i === chosen ? 5 : 3}
            />
          ))}
        </svg>
        <div
          className="client-cash-points"
          role="group"
          aria-label={
            'График движения денег, ' + currency + '. Стрелки влево и вправо переключают период.'
          }
          style={{
            inset: [top / height, right / width, bottom / height, left / width]
              .map((n) => 100 * n + '%')
              .join(' ')
          }}
        >
          {buckets.map((b, i) => (
            <button
              type="button"
              key={b.from}
              data-cash-point={b.from}
              aria-label={span(b.from, b.to) + '. ' + pointDescription(b, currency)}
              tabIndex={i === Math.max(0, focused) ? 0 : -1}
              onPointerEnter={() => onHover(i)}
              onFocus={() => {
                onHover(-1);
                onFocus(i);
              }}
              onBlur={() => onFocus(-1)}
              onClick={() => onHover(i)}
              onKeyDown={(event) => {
                const next =
                  event.key === 'ArrowLeft'
                    ? i - 1
                    : event.key === 'ArrowRight'
                      ? i + 1
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? buckets.length - 1
                          : null;
                if (next === null) return;
                event.preventDefault();
                const candidate =
                  event.currentTarget.parentElement?.children[
                    Math.max(0, Math.min(buckets.length - 1, next))
                  ];
                if (candidate instanceof HTMLButtonElement) candidate.focus();
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
