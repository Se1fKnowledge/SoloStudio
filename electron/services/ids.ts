import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * Идентификатор записи: короткий случайный ключ с понятным префиксом.
 *
 * Не автоинкремент: БТ5 требует переносить данные между устройствами, а
 * числовые счётчики из двух баз при слиянии столкнулись бы. Префикс нужен
 * человеку — по строке `prj_8k2m…` сразу видно, что это проект.
 */
export function newId(prefix: string): string {
  let out = '';
  for (const byte of randomBytes(10)) out += ALPHABET[byte % ALPHABET.length];
  return `${prefix}_${out}`;
}
