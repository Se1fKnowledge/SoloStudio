import { AVATAR_LIMIT } from '../../src/shared/client-profile';

/** В проекте храним локальный растр, без URL или SVG. Декодирование/уменьшение выполняет renderer. */
export function projectLogo(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > AVATAR_LIMIT)
    throw new Error('Логотип должен быть изображением до 512 КБ');
  const match = /^data:image\/(png|jpeg|webp|gif|avif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error('Логотип должен быть локальным растровым изображением');
  const signature = Buffer.from(match[2]!.slice(0, 64), 'base64');
  const ascii = signature.toString('ascii');
  const ok =
    match[1] === 'png'
      ? signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : match[1] === 'jpeg'
        ? signature.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
        : match[1] === 'gif'
          ? /^GIF8[79]a/.test(ascii)
          : match[1] === 'webp'
            ? ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP'
            : ascii.slice(4, 8) === 'ftyp' && /avif|avis/.test(ascii.slice(8));
  if (!ok || match[2]!.length % 4 !== 0) throw new Error('Файл логотипа повреждён');
  return value;
}
