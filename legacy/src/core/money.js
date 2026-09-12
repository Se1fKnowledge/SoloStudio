'use strict';
// БП-7. Деньги хранятся и вычисляются ТОЛЬКО в целых минимальных единицах валюты
// (копейки/центы). Чисел с плавающей точкой в денежных расчётах нет.
// Правило округления единое: half-up (0.5 -> вверх), применяется один раз на интервал.

// Неразрывный пробел: разряды и знак валюты не разрываются при переносе строки.
// Задан явно, чтобы невидимый символ не появлялся в коде случайно.
const NBSP = ' ';

const CURRENCIES = {
  RUB: { code: 'RUB', symbol: '₽', minorInMajor: 100, decimals: 2 },
  USD: { code: 'USD', symbol: '$', minorInMajor: 100, decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', minorInMajor: 100, decimals: 2 },
  KZT: { code: 'KZT', symbol: '₸', minorInMajor: 100, decimals: 2 }
};

const ROUNDING_RULE = 'half-up, один раз на интервал';

function currency(code) {
  return CURRENCIES[code] || CURRENCIES.RUB;
}

/** "1500,50" | "1 500.5" | 1500 -> 150050 (минорные единицы) */
function parseMinor(input, code = 'RUB') {
  const cur = currency(code);
  if (input === null || input === undefined || input === '') return 0;
  // \s в JS покрывает и обычный, и неразрывный пробел
  const raw = String(input).trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d*(\.\d*)?$/.test(raw)) throw new Error('Не похоже на сумму: ' + input);
  const negative = raw.startsWith('-');
  const body = negative ? raw.slice(1) : raw;
  const [whole = '0', frac = ''] = body.split('.');
  const fracPadded = (frac + '00000000').slice(0, cur.decimals);
  const minor = Number(whole || '0') * cur.minorInMajor + Number(fracPadded || '0');
  if (!Number.isSafeInteger(minor)) throw new Error('Слишком большая сумма');
  return negative ? -minor : minor;
}

/** 150050 -> "1 500,50 ₽" (пробелы неразрывные) */
function formatMinor(minor, code = 'RUB') {
  const cur = currency(code);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  const whole = Math.floor(abs / cur.minorInMajor);
  const frac = String(abs % cur.minorInMajor).padStart(cur.decimals, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return sign + grouped + ',' + frac + NBSP + cur.symbol;
}

/** 150050 -> "1500.50" (для полей ввода) */
function toInputValue(minor, code = 'RUB') {
  const cur = currency(code);
  const abs = Math.abs(Math.trunc(minor));
  const whole = Math.floor(abs / cur.minorInMajor);
  const frac = String(abs % cur.minorInMajor).padStart(cur.decimals, '0');
  return `${minor < 0 ? '-' : ''}${whole}.${frac}`;
}

/**
 * Стоимость интервала: minutes * ставка_за_час / 60, целочисленно, half-up.
 * Никакой плавающей точки: остаток сравнивается с половиной делителя.
 */
function amountMinor(minutes, ratePerHourMinor) {
  const m = Math.trunc(minutes);
  const rate = Math.trunc(ratePerHourMinor);
  const total = m * rate;
  const q = Math.trunc(total / 60);
  const rem = total - q * 60;
  if (rem === 0) return q;
  // half-up для положительных, симметрично для отрицательных
  if (total >= 0) return rem * 2 >= 60 ? q + 1 : q;
  return -rem * 2 >= 60 ? q - 1 : q;
}

module.exports = { NBSP, CURRENCIES, ROUNDING_RULE, currency, parseMinor, formatMinor, toInputValue, amountMinor };
