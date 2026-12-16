import { minutesOfDay } from './dates';
/**
 * Геометрия сетки тайм-блокинга.
 *
 * Чистые функции без обращений к DOM: их использует экран недели и
 * самопроверка. Главное здесь — отрезок, перешедший через полночь. В базе
 * он остаётся одной записью (начал в 23:00, кончил в 01:00 — это два часа
 * одной работы), а в сетке его приходится рисовать в двух столбцах.
 */

export const STEP_MINUTES = [60, 30, 15, 5] as const;

export type StepMinutes = (typeof STEP_MINUTES)[number];

export const STEP_LABELS: Record<StepMinutes, string> = {
  60: '1 ч',
  30: '30 м',
  15: '15 м',
  5: '5 м'
};

export function isStepMinutes(value: number): value is StepMinutes {
  return (STEP_MINUTES as readonly number[]).includes(value);
}

/**
 * Высота часа в точках при выбранном шаге.
 *
 * Чем мельче шаг, тем выше час: иначе пятиминутный отрезок превратился бы
 * в полоску в четыре точки, по которой невозможно попасть.
 */
export function hourHeight(step: StepMinutes): number {
  switch (step) {
    case 60:
      return 48;
    case 30:
      return 64;
    case 15:
      return 96;
    case 5:
      return 144;
  }
}

/** Округление к ближайшему делению сетки. */
export function snapMinutes(minutes: number, step: StepMinutes): number {
  return Math.round(minutes / step) * step;
}

/** Видимая часть отрезка в пределах одних суток. */
export interface DaySlice {
  /** Минуты от начала суток до верхнего края. */
  topMinutes: number;
  /** Высота в минутах по настенным часам. */
  lengthMinutes: number;
  /** Отрезок начался в предыдущих сутках. */
  cutStart: boolean;
  /** Отрезок продолжается в следующих сутках. */
  cutEnd: boolean;
}

/**
 * Часть отрезка, попадающая в заданные сутки, или `null`, если не попадает.
 *
 * Положение считается по настенным часам, а не делением на длительность
 * суток: при переходе на летнее время сутки длятся 23 или 25 часов, а
 * линейка слева всё равно нарисована от 00:00 до 24:00, и блок должен
 * совпадать с её делениями.
 */
export function sliceForDay(
  startedAt: number,
  endedAt: number,
  dayStart: number,
  dayEnd: number
): DaySlice | null {
  if (endedAt <= dayStart || startedAt >= dayEnd) return null;

  const from = Math.max(startedAt, dayStart);
  const to = Math.min(endedAt, dayEnd);

  const topMinutes = from <= dayStart ? 0 : minutesOfDayLocal(from);
  const bottomMinutes = to >= dayEnd ? 24 * 60 : minutesOfDayLocal(to);

  return {
    topMinutes,
    // В повторный осенний час окончание может выглядеть раньше начала.
    lengthMinutes:
      bottomMinutes > topMinutes
        ? bottomMinutes - topMinutes
        : Math.min(1440 - topMinutes, (to - from) / 60_000),
    cutStart: startedAt < dayStart,
    cutEnd: endedAt > dayEnd
  };
}

function minutesOfDayLocal(ms: number): number {
  return minutesOfDay(ms) + new Date(ms).getUTCSeconds() / 60;
}

/**
 * Границы нового отрезка по движению указателя.
 *
 * Возвращает минуты от начала суток. Тянуть можно в обе стороны, поэтому
 * порядок концов не важен; нулевая протяжка превращается в один шаг сетки,
 * иначе щелчок по пустому месту не создавал бы ничего.
 */
export function rangeFromDrag(
  fromMinutes: number,
  toMinutes: number,
  step: StepMinutes
): { startMinutes: number; endMinutes: number } {
  const a = snapMinutes(Math.min(fromMinutes, toMinutes), step);
  const b = snapMinutes(Math.max(fromMinutes, toMinutes), step);
  const start = Math.max(0, Math.min(24 * 60 - step, a));
  const end = Math.min(24 * 60, Math.max(start + step, b));
  return { startMinutes: start, endMinutes: end };
}

/** Место блока в столбце, когда отрезки накладываются друг на друга. */
export interface Lane {
  /** Номер дорожки слева направо. */
  lane: number;
  /** Сколько всего дорожек в этой группе наложившихся отрезков. */
  lanes: number;
}

/**
 * Разложить отрезки дня по дорожкам.
 *
 * Пересечения в учтённом времени служба не допускает, но идущий таймер может
 * наложиться на уже учтённый час, да и данные, перенесённые с другого
 * устройства, бывают какими угодно. Прятать один отрезок под другим нельзя:
 * человек должен видеть, что час записан дважды.
 *
 * Дорожки считаются по группам: отрезки, связанные наложениями, делят ширину
 * между собой, а следующая группа снова занимает столбец целиком.
 */
export function layoutDay(items: { topMinutes: number; lengthMinutes: number }[]): Lane[] {
  const order = items
    .map((item, index) => ({
      index,
      top: item.topMinutes,
      bottom: item.topMinutes + item.lengthMinutes
    }))
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);

  const result: Lane[] = items.map(() => ({ lane: 0, lanes: 1 }));

  let group: typeof order = [];
  let groupEnd = Number.NEGATIVE_INFINITY;

  function closeGroup(): void {
    if (group.length === 0) return;
    const laneEnds: number[] = [];
    for (const item of group) {
      let lane = laneEnds.findIndex((end) => end <= item.top);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.bottom);
      } else {
        laneEnds[lane] = item.bottom;
      }
      result[item.index] = { lane, lanes: 1 };
    }
    for (const item of group) {
      const place = result[item.index];
      if (place !== undefined) place.lanes = laneEnds.length;
    }
    group = [];
    groupEnd = Number.NEGATIVE_INFINITY;
  }

  for (const item of order) {
    if (item.top >= groupEnd) closeGroup();
    group.push(item);
    groupEnd = Math.max(groupEnd, item.bottom);
  }
  closeGroup();

  return result;
}
