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

export function sliceColour(index: number): string {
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
  size = 180
}: {
  slices: Slice[];
  /** Подпись в середине кольца. */
  total: string;
  caption: string;
  size?: number;
}): ReactElement {
  const sum = slices.reduce((acc, slice) => acc + slice.value, 0);
  const radius = size / 2;
  const stroke = size / 5;
  const inner = radius - stroke / 2;
  const circumference = 2 * Math.PI * inner;

  let offset = 0;

  return (
    <div className="flex items-center gap-4">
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
                  stroke={sliceColour(index)}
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

      <ul className="min-w-0 flex-1 space-y-1 text-xs">
        {slices.length === 0 && <li className="text-ink-3">пока нечего показать</li>}
        {slices.slice(0, 8).map((slice, index) => (
          <li key={slice.id} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: sliceColour(index) }}
            />
            <span className="min-w-0 flex-1 truncate">{slice.label}</span>
            <span className="shrink-0 text-ink-3">{slice.hint}</span>
          </li>
        ))}
      </ul>
    </div>
  );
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
