/**
 * Темы оформления (БП7).
 *
 * Тема — это набор значений для токенов оформления: цвета поверхностей,
 * текста, акцента и состояний плюс скругление углов. Компоненты обращаются
 * только к токенам (через CSS-переменные `--ss-*` из styles/theme.css),
 * поэтому подмена значений перекрашивает всё приложение без пересборки.
 *
 * Своя тема — JSON-файл в папке `themes` рядом с данными приложения. Формат
 * намеренно JSON, а не CSS: в CSS можно вписать `url(...)` и заставить
 * приложение ходить в сеть (БП6) или подсунуть правила, ломающие разметку, а
 * значения JSON проверяются по одному и пропускаются только безопасные.
 */

export const THEME_TOKENS = [
  'bg',
  'surface',
  'surface-2',
  'line',
  'ink',
  'ink-2',
  'ink-3',
  'accent',
  'accent-ink',
  'ok',
  'warn',
  'danger',
  'radius'
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];

export type ThemeTokens = Partial<Record<ThemeToken, string>>;

export const THEME_TOKEN_RU: Record<ThemeToken, string> = {
  bg: 'фон окна',
  surface: 'фон карточек',
  'surface-2': 'фон полей и наведения',
  line: 'линии и рамки',
  ink: 'основной текст',
  'ink-2': 'второстепенный текст',
  'ink-3': 'подписи',
  accent: 'акцент',
  'accent-ink': 'текст на акценте',
  ok: 'успех, деньги пришли',
  warn: 'предупреждение',
  danger: 'ошибка, убыток',
  radius: 'скругление углов'
};

/** Значения встроенных тем. Совпадают с styles/theme.css. */
export const LIGHT_TOKENS: Required<ThemeTokens> = {
  bg: '#f4f6f9',
  surface: '#ffffff',
  'surface-2': '#eff1f6',
  line: '#e2e6ee',
  ink: '#0d1017',
  'ink-2': '#59616f',
  'ink-3': '#8b93a5',
  accent: '#4c5ce8',
  'accent-ink': '#ffffff',
  ok: '#0d8f5b',
  warn: '#a86a0c',
  danger: '#cb3245',
  radius: '12px'
};

export const DARK_TOKENS: Required<ThemeTokens> = {
  bg: '#0a0c11',
  surface: '#14171f',
  'surface-2': '#1b1f29',
  line: '#242a36',
  ink: '#e9ecf3',
  'ink-2': '#99a2b5',
  'ink-3': '#6d7688',
  accent: '#8b96ff',
  'accent-ink': '#0b0d15',
  ok: '#3fc98a',
  warn: '#e0a53f',
  danger: '#f2707f',
  radius: '12px'
};

/** Встроенные темы. Своя тема получает идентификатор `file:<имя файла>`. */
export const BUILTIN_THEMES = [
  { id: 'system', name: 'Как в системе' },
  { id: 'light', name: 'Светлая' },
  { id: 'dark', name: 'Тёмная' }
] as const;

export type ColorScheme = 'system' | 'light' | 'dark';

/** Тема, готовая к применению в окне. */
export interface ResolvedTheme {
  id: string;
  /** Светлая или тёмная основа: от неё берутся токены, которых тема не задала. */
  base: ColorScheme;
  /** Заданные темой значения поверх основы. */
  tokens: ThemeTokens;
  /** Если файл темы не прочитался — почему; тогда применена системная тема. */
  error: string | null;
}

/** Тема в списке выбора. */
export interface ThemeInfo {
  id: string;
  name: string;
  kind: 'builtin' | 'file';
  /** Файл есть, но с ним что-то не так. */
  error: string | null;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_COLOUR = /^(?:rgb|rgba|hsl|hsla)\(\s*[\d.\s%,/+-]+\)$/i;
const RADIUS = /^(?:\d{1,2}(?:\.\d+)?)px$/;

/** Безопасно ли значение для токена: только цвет или размер, никаких url(). */
export function isValidTokenValue(token: ThemeToken, value: string): boolean {
  if (token === 'radius') return RADIUS.test(value);
  return HEX.test(value) || FUNCTION_COLOUR.test(value);
}

/**
 * Разобрать содержимое файла темы.
 *
 * Неизвестные ключи и негодные значения не роняют тему целиком: они
 * перечисляются в предупреждениях, а остальное применяется. Тот, кто
 * правит файл руками, должен видеть, какая строка не сработала, а не
 * получать молча нетронутое приложение.
 */
export function parseThemeFile(raw: string): {
  name: string;
  base: ColorScheme;
  tokens: ThemeTokens;
  warnings: string[];
} {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('файл не похож на JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('в файле должен быть объект { "name": …, "colors": { … } }');
  }
  const record = data as Record<string, unknown>;
  const warnings: string[] = [];

  const name =
    typeof record['name'] === 'string' && record['name'].trim() !== ''
      ? record['name'].trim().slice(0, 60)
      : '';

  const baseRaw = record['base'];
  const base: ColorScheme = baseRaw === 'light' || baseRaw === 'dark' ? baseRaw : 'system';
  if (baseRaw !== undefined && base === 'system' && baseRaw !== 'system') {
    warnings.push('base: ожидается "light", "dark" или "system"');
  }

  const colours = record['colors'];
  const tokens: ThemeTokens = {};
  if (colours !== undefined) {
    if (colours === null || typeof colours !== 'object' || Array.isArray(colours)) {
      throw new Error('"colors" должен быть объектом');
    }
    for (const [key, value] of Object.entries(colours as Record<string, unknown>)) {
      if (!(THEME_TOKENS as readonly string[]).includes(key)) {
        warnings.push(`${key}: такого токена нет`);
        continue;
      }
      const token = key as ThemeToken;
      if (typeof value !== 'string' || !isValidTokenValue(token, value.trim())) {
        warnings.push(
          `${key}: ${token === 'radius' ? 'ожидается размер вроде "12px"' : 'ожидается цвет вроде "#4c5ce8"'}`
        );
        continue;
      }
      tokens[token] = value.trim();
    }
  }

  return { name, base, tokens, warnings };
}

/**
 * Корневой элемент документа — описан по форме, а не типом DOM: этот файл
 * собирается и для главного процесса, где DOM-типов нет.
 */
interface ThemeRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  style: { setProperty(name: string, value: string): void; removeProperty(name: string): unknown };
}

/** Применить тему к документу: основа — атрибутом, свои значения — переменными. */
export function applyTheme(root: ThemeRoot, theme: ResolvedTheme): void {
  if (theme.base === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme.base);

  for (const token of THEME_TOKENS) {
    const value = theme.tokens[token];
    if (value === undefined) root.style.removeProperty(`--ss-${token}`);
    else root.style.setProperty(`--ss-${token}`, value);
  }
}
