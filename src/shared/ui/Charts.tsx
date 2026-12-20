import type { ReactElement } from 'react';

/**
 * Диаграммы рисуются своим SVG, без библиотеки.
 *
 * Приложение работает без интернета, а тянуть в сборку пакет ради двух
 * кругов и нескольких полосок — лишние сотни килобайт и ещё одна
 * зависимость, которую потом обновлять. Здесь ровно столько, сколько нужно.
 */

export interface Slice {
  id: string;
  label: string;
  value: number;
  hint: string;
  colour?: string;
}

const PALETTE = [
  'var(--ss-accent)',
  '#3fc98a',
  '#e0a53f',
  '#f2707f',
  '#5bc0de',
  '#c08bff',
  '#d98f5a',
  '#7ac74f'
];

export function sliceColour(index: number, extendPalette = false): string {
  if (extendPalette && index >= PALETTE.length)
    return 'hsl(' + ((index * 137.5) % 360) + ' 62% 58%)';
  return PALETTE[index % PALETTE.length] ?? 'var(--ss-accent)';
}

/**
 * Кольцевая диаграмма долей.
 *
 * Кольцо, а не сплошной круг: в середине помещается итог, ради которого
 * диаграмму и смотрят. Доли меньше процента не выбрасываются, но и не
 * подписываются — их видно в легенде рядом.
 */
export function Donut({
  slices,
  total,
  caption,
  showShares = false,
  size = 180
}: {
  slices: Slice[];
  /** Подпись в середине кольца. */
  total: string;
  caption: string;
  showShares?: boolean;
  size?: number;
}): ReactElement {
  const sum = slices.reduce((acc, slice) => acc + slice.value, 0);
  const radius = size / 2;
  const stroke = size / 5;
  const inner = radius - stroke / 2;
  const circumference = 2 * Math.PI * inner;

  let offset = 0;

  return (
    <div className={showShares ? 'flex flex-wrap items-center gap-4' : 'flex items-center gap-4'}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <g transform={`rotate(-90 ${radius} ${radius})`}>
          {sum === 0 ? (
            <circle
              cx={radius}
              cy={radius}
              r={inner}
              fill="none"
              stroke="var(--ss-line)"
              strokeWidth={stroke}
            />
          ) : (
            slices.map((slice, index) => {
              const length = (slice.value / sum) * circumference;
              const element = (
                <circle
                  key={slice.id}
                  cx={radius}
                  cy={radius}
                  r={inner}
                  fill="none"
                  stroke={slice.colour ?? sliceColour(index)}
                  strokeWidth={stroke}
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                >
                  <title>{`${slice.label}: ${slice.hint}`}</title>
                </circle>
              );
              offset += length;
              return element;
            })
          )}
        </g>
        <text
          x={radius}
          y={radius - 2}
          textAnchor="middle"
          textLength={showShares && total.length > 12 ? size * 0.53 : undefined}
          lengthAdjust="spacingAndGlyphs"
          className="fill-[var(--ss-ink)] text-[13px] font-medium"
        >
          {total}
        </text>
        <text
          x={radius}
          y={radius + 14}
          textAnchor="middle"
          className="fill-[var(--ss-ink-3)] text-[10px]"
        >
          {caption}
        </text>
      </svg>

      <ul
        className={
          showShares
            ? 'max-h-48 min-w-0 flex-[1_1_10rem] space-y-2 overflow-auto text-xs'
            : 'min-w-0 flex-1 space-y-1 text-xs'
        }
      >
        {slices.length === 0 && <li className="text-ink-3">пока нечего показать</li>}
        {(showShares ? slices : slices.slice(0, 8)).map((slice, index) => (
          <li key={slice.id} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: slice.colour ?? sliceColour(index) }}
            />
            <span className="min-w-0 flex-1" title={slice.label}>
              <span className="block truncate">{slice.label}</span>
              {showShares && <span className="text-ink-3">{slice.hint}</span>}
            </span>
            {showShares ? (
              <span className="shrink-0 font-medium tabular-nums">
                {shareLabel(slice.value, sum)}
              </span>
            ) : (
              <span className="shrink-0 text-ink-3">{slice.hint}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function shareLabel(value: number, sum: number): string {
  const percent = sum ? (value / sum) * 100 : 0;
  if (percent > 0 && percent < 1) return '<1%';
  if (percent > 99 && percent < 100) return '>99%';
  return Math.round(percent) + '%';
}

/** Горизонтальные полоски: сравнение величин в одном столбце. */
export function Bars({ slices }: { slices: Slice[] }): ReactElement {
  const max = slices.reduce((acc, slice) => Math.max(acc, slice.value), 0);

  return (
    <ul className="space-y-1.5">
      {slices.length === 0 && <li className="text-xs text-ink-3">пока нечего показать</li>}
      {slices.map((slice, index) => (
        <li key={slice.id} className="text-xs">
          <div className="mb-0.5 flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate">{slice.label}</span>
            <span className="shrink-0 text-ink-3">{slice.hint}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-surface-2">
            <div
              className="h-full rounded"
              style={{
                width: max === 0 ? '0%' : `${Math.max(2, (slice.value / max) * 100)}%`,
                backgroundColor: sliceColour(index)
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export interface ColumnSeries {
  id: string;
  label: string;
  /** Итог ряда за весь период — для легенды. */
  hint: string;
}

export interface ColumnPart {
  seriesId: string;
  value: number;
}

export interface Column {
  key: string;
  /** Подпись под столбцом; пустая строка — без подписи. */
  label: string;
  /** Подсказка при наведении: начало столбца и его итог. */
  title: string;
  parts: ColumnPart[];
}

/**
 * Столбцы с долями рядов: доход по часам, дням, неделям или месяцам,
 * разложенный по проектам или задачам.
 *
 * Цвет ряда — по его месту в списке рядов, как и в кольце: ряды приходят
 * отсортированными по заработку, поэтому один проект на обеих диаграммах
 * одного цвета. Столбцы на div-ах, а не на SVG: ширина делится между ними
 * поровну сама, а подсказку даёт обычный title.
 */
export function StackedColumns({
  series,
  columns,
  height = 160
}: {
  series: ColumnSeries[];
  columns: Column[];
  height?: number;
}): ReactElement {
  const colour = new Map(series.map((row, index) => [row.id, sliceColour(index)]));
  const max = columns.reduce(
    (acc, column) =>
      Math.max(
        acc,
        column.parts.reduce((sum, part) => sum + part.value, 0)
      ),
    0
  );

  return (
    <div>
      <div className="flex items-end gap-px" style={{ height }}>
        {columns.map((column) => {
          const total = column.parts.reduce((sum, part) => sum + part.value, 0);
          return (
            <div
              key={column.key}
              title={column.title}
              className="flex h-full min-w-0 flex-1 flex-col-reverse rounded-t-sm hover:bg-surface-2"
            >
              {max > 0 &&
                total > 0 &&
                column.parts.map((part) => (
                  <div
                    key={part.seriesId}
                    style={{
                      height: `${(part.value / max) * 100}%`,
                      backgroundColor: colour.get(part.seriesId) ?? 'var(--ss-line)'
                    }}
                  />
                ))}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-px border-t border-line pt-1">
        {columns.map((column) => (
          <div
            key={column.key}
            className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[10px] text-ink-3"
          >
            {column.label}
          </div>
        ))}
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {series.length === 0 && <li className="text-ink-3">пока нечего показать</li>}
        {series.map((row) => (
          <li key={row.id} className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: colour.get(row.id) }}
            />
            <span className="max-w-[12rem] truncate">{row.label}</span>
            <span className="text-ink-3">{row.hint}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
