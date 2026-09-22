import type { ReactElement } from 'react';

/**
 * Фото клиента, а без фото — кружок с инициалами.
 *
 * Цвет кружка выводится из названия: одинаковые клиенты всегда одного цвета,
 * и список не выглядит серой простынёй, пока фотографий нет.
 */
export function Avatar({
  name,
  avatar,
  size = 32
}: {
  name: string;
  avatar: string | null;
  size?: number;
}): ReactElement {
  if (avatar !== null && avatar !== '') {
    return (
      <img
        src={avatar}
        alt=""
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }

  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-medium text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size / 2.6),
        backgroundColor: `hsl(${hue(name)} 45% 45%)`
      }}
    >
      {letters === '' ? '?' : letters}
    </span>
  );
}

function hue(value: string): number {
  let sum = 0;
  for (let index = 0; index < value.length; index += 1) {
    sum = (sum * 31 + value.charCodeAt(index)) % 360;
  }
  return sum;
}
