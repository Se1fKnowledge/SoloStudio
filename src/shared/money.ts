/**
 * Деньги — только целые минимальные единицы валюты (копейки, центы).
 *
 * БП8 требует, чтобы суммы считались из фактических данных, а БП1 — чтобы
 * стоимость завершённой работы не «плыла». Чисел с плавающей точкой здесь нет:
 * расхождение в копейку между дашбордом и счётом клиента разрушает доверие к
 * инструменту. Алгоритмы перенесены из прежнего прототипа, где они покрыты
 * тестами (legacy/test/run.js, группа БП-7).
 */

/** Неразрывный пробел: «1 500,00 ₽» не разрывается при переносе строки. */
const NBSP = ' ';

interface CurrencyInfo {
  code: string;
  symbol: string;
  minorInMajor: number;
  decimals: number;
}

const CURRENCIES: Record<string, CurrencyInfo> = {
  RUB: { code: 'RUB', symbol: '₽', minorInMajor: 100, decimals: 2 },
  USD: { code: 'USD', symbol: '$', minorInMajor: 100, decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', minorInMajor: 100, decimals: 2 },
  KZT: { code: 'KZT', symbol: '₸', minorInMajor: 100, decimals: 2 }
};

export const CURRENCY_CODES = Object.keys(CURRENCIES);

export const ROUNDING_RULE = 'half-up, один раз на интервал';

export function currency(code: string): CurrencyInfo {
  return CURRENCIES[code] ?? CURRENCIES['RUB']!;
}

/** «1500,50», «1 500.5», 1500 → 150050. Пустая строка → null. */
export function parseMinor(input: string | number | null | undefined, code = 'RUB'): number | null {
  if (input === null || input === undefined || input === '') return null;
  const cur = currency(code);
  // \s в JavaScript покрывает и обычный, и неразрывный пробел
  const raw = String(input).trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d*(\.\d*)?$/.test(raw)) throw new Error(`Не похоже на сумму: ${String(input)}`);
  const negative = raw.startsWith('-');
  const body = negative ? raw.slice(1) : raw;
  const [whole = '0', frac = ''] = body.split('.');
  const fracPadded = (frac + '00000000').slice(0, cur.decimals);
  const minor = Number(whole || '0') * cur.minorInMajor + Number(fracPadded || '0');
  if (!Number.isSafeInteger(minor)) throw new Error('Слишком большая сумма');
  return negative ? -minor : minor;
}

/** 150050 → «1 500,50 ₽». */
export function formatMinor(minor: number | null | undefined, code = 'RUB'): string {
  const cur = currency(code);
  const value = Math.trunc(minor ?? 0);
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const whole = Math.floor(abs / cur.minorInMajor);
  const frac = String(abs % cur.minorInMajor).padStart(cur.decimals, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${sign}${grouped},${frac}${NBSP}${cur.symbol}`;
}

/** 150050 → «1500.50», для поля ввода. */
export function toInputValue(minor: number | null | undefined, code = 'RUB'): string {
  if (minor === null || minor === undefined) return '';
  const cur = currency(code);
  const abs = Math.abs(Math.trunc(minor));
  const whole = Math.floor(abs / cur.minorInMajor);
  const frac = String(abs % cur.minorInMajor).padStart(cur.decimals, '0');
  return `${minor < 0 ? '-' : ''}${whole}.${frac}`;
}

/**
 * Стоимость работы: минуты × ставка за час ÷ 60, целочисленно, half-up.
 * Остаток сравнивается с половиной делителя, без деления в плавающей точке.
 */
export function amountMinor(minutes: number, ratePerHourMinor: number): number {
  const m = Math.trunc(minutes);
  const rate = Math.trunc(ratePerHourMinor);
  const total = m * rate;
  const quotient = Math.trunc(total / 60);
  const remainder = total - quotient * 60;
  if (remainder === 0) return quotient;
  if (total >= 0) return remainder * 2 >= 60 ? quotient + 1 : quotient;
  return -remainder * 2 >= 60 ? quotient - 1 : quotient;
}

/** Суммы в разных валютах нельзя складывать без курса пересчёта. */
type Money = { amountMinor: number; currency: string };
export function sumByCurrency(rows: Money[]): Money[] {
  const sums = new Map<string, number>();
  for (const row of rows) {
    sums.set(row.currency, (sums.get(row.currency) ?? 0) + row.amountMinor);
  }
  return [...sums].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}
export function formatTotals(rows: Money[]): string {
  return (
    sumByCurrency(rows)
      .map((row) => formatMinor(row.amountMinor, row.currency))
      .join(' · ') || '—'
  );
}

export function groupMoney(value: string, focused = false): string {
  const [whole = '', fraction] = value.replace(/\s/g, '').replace('.', ',').split(',');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  if (fraction === undefined || (!focused && !Number(fraction))) return grouped;
  return grouped + ',' + (focused ? fraction : fraction.padEnd(2, '0'));
}
