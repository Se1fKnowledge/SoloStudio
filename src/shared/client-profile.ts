import type { ClientCard, EarningSlice } from './ipc-api';

/** Максимальная длина уже закодированного фото вместе с заголовком data-URL. */
export const AVATAR_LIMIT = 512 * 1024;

export const CONTACT_TYPES = {
  phone: 'Телефон',
  email: 'Эл. почта',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  other: 'Другое'
};
export const LINK_CATEGORIES = {
  documents: 'Документы',
  projects: 'Проекты',
  files: 'Файлы',
  requirements: 'Требования',
  other: 'Другое'
};
export interface ClientContact {
  type: keyof typeof CONTACT_TYPES;
  value: string;
}
export interface ClientResource {
  category: keyof typeof LINK_CATEGORIES;
  label: string;
  url: string;
}

// Старые поля остаются строками до первой правки именно этого списка.
// В свободном тексте могут быть инструкции, несколько адресов и имена людей.
export function contactRows(input: string | ClientContact[]): ClientContact[] {
  if (typeof input !== 'string') return input;
  return input.trim() ? [{ type: 'other', value: input }] : [];
}

export function linkRows(input: string | ClientResource[]): ClientResource[] {
  if (typeof input !== 'string') return input;
  return input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((url) => ({ category: 'other', label: '', url }));
}

export function webUrl(value: string): string | null {
  if (!/^https?:\/\/[^\s/\\]/i.test(value) || /[\r\n\t\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const email = /^[a-z\d._+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i;
const phone = /^\+?\d{5,15}$/;

export function contactUrl(contact: ClientContact): string | null {
  const value = contact.value.trim();
  switch (contact.type) {
    case 'phone':
    case 'whatsapp': {
      const number = value.replace(/[\s().-]/g, '');
      if (!phone.test(number)) return null;
      return contact.type === 'phone'
        ? 'tel:' + number
        : 'https://wa.me/' + number.replace(/^\+/, '');
    }
    case 'email':
      return email.test(value) ? 'mailto:' + value : null;
    case 'telegram':
    case 'instagram': {
      const telegram = contact.type === 'telegram';
      const domain = telegram ? 't.me' : 'instagram.com';
      const link = webUrl(value);
      let handle = value.replace(/^@/, '');
      if (link) {
        const url = new URL(link);
        if (url.hostname.replace(/^www\./, '') !== domain) return null;
        handle = url.pathname.replace(/^\/|\/$/g, '');
      }
      const valid = telegram ? /^[a-z\d_]+$/i : /^[a-z\d_][a-z\d_.]*$/i;
      return valid.test(handle) ? 'https://' + domain + '/' + handle : null;
    }
    default:
      return null;
  }
}

/** Проверка в главном процессе даже для ссылок из импортированной копии. */
export function externalUrl(url: string): string | null {
  if (url.startsWith('tel:') && phone.test(url.slice(4))) return url;
  if (url.startsWith('mailto:') && email.test(url.slice(7))) return url;
  return webUrl(url);
}

export function contactError(row: ClientContact): string {
  if (!row.value.trim()) return 'Укажите контакт';
  if (!Object.hasOwn(CONTACT_TYPES, row.type)) return 'Неизвестный тип контакта';
  if (row.type === 'other' || contactUrl(row)) return '';
  return 'Проверьте контакт «' + CONTACT_TYPES[row.type] + '»';
}

export function resourceErrors(row: ClientResource, previous: ClientResource[]) {
  const url = row.url.trim();
  // Старую строку без названия можно оставить, даже если это просто текст.
  const original = !row.label.trim() && previous.some((item) => item.url === url && !item.label);
  return {
    label: original || row.label.trim() ? '' : 'Укажите название ссылки',
    url: original || webUrl(url) ? '' : 'Укажите адрес с http:// или https://'
  };
}

/** Диаграмма строится из тех же карточек, что и отфильтрованный список. */
export function clientEarnings(cards: ClientCard[]): EarningSlice[] {
  return cards
    .flatMap((card) =>
      card.totals
        .filter((row) => row.amountMinor > 0)
        .map((row) => ({
          id: card.id,
          label: card.name,
          ...row,
          minutes: card.minutes
        }))
    )
    .sort((a, b) => b.amountMinor - a.amountMinor);
}

/** Для других стран и коротких номеров оставляем исходную запись. */
export function formatPhone(value: string): string {
  const digits = value.replace(/[\s().-]/g, '');
  const match = /^(?:\+?7|8)(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(digits);
  return match ? `+7 (${match[1]}) ${match[2]}-${match[3]}-${match[4]}` : value;
}
