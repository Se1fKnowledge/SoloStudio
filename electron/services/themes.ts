import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  BUILTIN_THEMES,
  DARK_TOKENS,
  LIGHT_TOKENS,
  THEME_TOKENS,
  THEME_TOKEN_RU,
  parseThemeFile,
  type ResolvedTheme,
  type ThemeInfo
} from '../../src/shared/themes';
import { getSetting } from './settings';

/**
 * Темы оформления (БП7): встроенные и свои, из папки `themes`.
 *
 * Папка лежит рядом с базой в каталоге данных пользователя: туда у
 * приложения всегда есть право записи, и пользователю не нужно лезть в
 * установленную программу. Файлы перечитываются при каждом выборе темы —
 * правка файла применяется без перезапуска и тем более без пересборки.
 */

/** Больше темы не бывает; файл крупнее — явно не тема. */
const MAX_FILE_BYTES = 64 * 1024;
/** Имя файла темы: без путей и спецсимволов, только .json. */
const FILE_NAME = /^[\p{L}\p{N} _.-]{1,80}\.json$/u;

export function themesFolder(): string {
  const folder = join(app.getPath('userData'), 'themes');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  return folder;
}

function readThemeFile(fileName: string) {
  if (!FILE_NAME.test(fileName)) throw new Error('недопустимое имя файла темы');
  const path = join(themesFolder(), fileName);
  if (!existsSync(path)) throw new Error('файл темы не найден');
  if (statSync(path).size > MAX_FILE_BYTES) throw new Error('файл темы больше 64 КБ');
  return parseThemeFile(readFileSync(path, 'utf8'));
}

/** Встроенные темы и файлы из папки тем. */
export function listThemes(): ThemeInfo[] {
  const builtin: ThemeInfo[] = BUILTIN_THEMES.map((theme) => ({
    id: theme.id,
    name: theme.name,
    kind: 'builtin',
    error: null
  }));

  const files = readdirSync(themesFolder())
    .filter((name) => FILE_NAME.test(name))
    .sort((a, b) => a.localeCompare(b, 'ru'))
    .map((fileName): ThemeInfo => {
      const id = `file:${fileName}`;
      try {
        const parsed = readThemeFile(fileName);
        return {
          id,
          name: parsed.name === '' ? basename(fileName, '.json') : parsed.name,
          kind: 'file',
          error: parsed.warnings.length === 0 ? null : parsed.warnings.join('; ')
        };
      } catch (error) {
        return {
          id,
          name: basename(fileName, '.json'),
          kind: 'file',
          error: error instanceof Error ? error.message : String(error)
        };
      }
    });

  return [...builtin, ...files];
}

/**
 * Тема по идентификатору, готовая к применению.
 *
 * Сломанный или пропавший файл не оставляет приложение без оформления:
 * тогда применяется системная тема, а причина возвращается, чтобы экран
 * настроек её показал.
 */
export function resolveTheme(id: string): ResolvedTheme {
  if (id === 'light' || id === 'dark' || id === 'system') {
    return { id, base: id, tokens: {}, error: null };
  }
  if (id.startsWith('file:')) {
    try {
      const parsed = readThemeFile(id.slice('file:'.length));
      return {
        id,
        base: parsed.base,
        tokens: parsed.tokens,
        error:
          parsed.warnings.length === 0
            ? null
            : `часть значений пропущена: ${parsed.warnings.join('; ')}`
      };
    } catch (error) {
      return {
        id,
        base: 'system',
        tokens: {},
        error: `тема не применена — ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
  return { id: 'system', base: 'system', tokens: {}, error: 'неизвестная тема' };
}

/** Тема, выбранная в настройках. */
export function currentTheme(): ResolvedTheme {
  return resolveTheme(getSetting('theme'));
}

/**
 * Положить в папку тем заготовку — копию встроенной темы со всеми токенами
 * и подсказкой к каждому. Начинать свою тему с пустого файла неудобно: не
 * видно, какие ключи вообще есть.
 */
export function createThemeTemplate(base: 'light' | 'dark'): ThemeInfo {
  const folder = themesFolder();
  let fileName = 'моя-тема.json';
  for (let n = 2; existsSync(join(folder, fileName)); n += 1) fileName = `моя-тема-${n}.json`;

  const source = base === 'dark' ? DARK_TOKENS : LIGHT_TOKENS;
  const colors = Object.fromEntries(THEME_TOKENS.map((token) => [token, source[token]]));
  const hints = Object.fromEntries(THEME_TOKENS.map((token) => [token, THEME_TOKEN_RU[token]]));

  const content = {
    name: base === 'dark' ? 'Моя тёмная тема' : 'Моя светлая тема',
    base,
    colors,
    _подсказки: {
      format:
        'Цвета — "#rrggbb", "#rgb" или rgb()/hsl(); radius — размер вроде "12px". ' +
        'Ключ, которого нет в colors, берётся из base. Файл перечитывается при выборе темы.',
      ...hints
    }
  };

  writeFileSync(join(folder, fileName), JSON.stringify(content, null, 2) + '\n', 'utf8');
  return { id: `file:${fileName}`, name: content.name, kind: 'file', error: null };
}
