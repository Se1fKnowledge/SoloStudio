'use strict';
const crypto = require('node:crypto');

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function id(prefix) {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return prefix ? `${prefix}_${out}` : out;
}

/**
 * Код клиента для нумерации отчётов. Латиница из названия, иначе транслитерация.
 * БП-6: нумерация отчётов ведётся отдельно по каждому клиенту, поэтому номер
 * не раскрывает существование других клиентов.
 */
const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya'
};

function clientCode(name, taken = []) {
  const translit = String(name || '')
    .toLowerCase()
    .split('')
    .map((ch) => (TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : ch))
    .join('');
  const letters = translit.replace(/[^a-z0-9]+/g, '').toUpperCase();
  let base = letters.slice(0, 4) || 'CLNT';
  let candidate = base;
  let n = 2;
  const used = new Set(taken);
  while (used.has(candidate)) candidate = `${base}${n++}`;
  return candidate;
}

module.exports = { id, clientCode };
