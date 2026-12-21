import { parseMinor } from './money.ts';
import type { ProjectCard } from './ipc-api';

export type ProjectOrder =
  'name' | 'client' | 'status' | 'currency' | 'time' | 'amount' | 'deadline';
export interface ProjectFilters {
  query: string;
  clientId: string;
  tagId: string;
  statuses: string[];
  currencies: string[];
  hoursFrom: string;
  hoursTo: string;
  amountCurrency: string;
  amountFrom: string;
  amountTo: string;
  deadlineFrom: string;
  deadlineTo: string;
  withoutDeadline: boolean;
  order: ProjectOrder;
  descending: boolean;
}
export const projectDefaults: ProjectFilters = {
  query: '',
  clientId: '',
  tagId: '',
  statuses: [],
  currencies: [],
  hoursFrom: '',
  hoursTo: '',
  amountCurrency: '',
  amountFrom: '',
  amountTo: '',
  deadlineFrom: '',
  deadlineTo: '',
  withoutDeadline: false,
  order: 'name',
  descending: false
};

export function projectStatus(row: Pick<ProjectCard, 'completedAt' | 'pausedAt'>) {
  return row.completedAt !== null ? 'complete' : row.pausedAt !== null ? 'paused' : 'active';
}
const casefold = (text: string) => text.trim().toLocaleLowerCase('ru');
const compare = (a: string, b: string) =>
  a.localeCompare(b, 'ru', { numeric: true, sensitivity: 'base' });
function hours(s: string): number | null {
  const text = s.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text) * 60;
  return Number.isFinite(value) ? value : null;
}
function money(s: string, code: string): number | null {
  if (!s.trim() || !code) return null;
  try {
    const n = parseMinor(s, code);
    return n !== null && n >= 0 ? n : null;
  } catch {
    return null;
  }
}
export function projectRanges(f: ProjectFilters) {
  const h0 = hours(f.hoursFrom),
    h1 = hours(f.hoursTo);
  const m0 = money(f.amountFrom, f.amountCurrency),
    m1 = money(f.amountTo, f.amountCurrency);
  return {
    h0,
    h1,
    m0,
    m1,
    badHours: Boolean(
      (f.hoursFrom && h0 === null) ||
      (f.hoursTo && h1 === null) ||
      (h0 !== null && h1 !== null && h0 > h1)
    ),
    badAmount: Boolean(
      (f.amountFrom && m0 === null) ||
      (f.amountTo && m1 === null) ||
      (m0 !== null && m1 !== null && m0 > m1)
    ),
    badDeadline: Boolean(f.deadlineFrom && f.deadlineTo && f.deadlineFrom > f.deadlineTo)
  };
}
function amountIn(row: ProjectCard, code: string): number | null {
  const values = row.totals.filter((x) => x.currency === code);
  if (values.length) return values.reduce((sum, x) => sum + x.amountMinor, 0);
  return row.currency === code ? 0 : null;
}
const inRange = (n: number, a: number | null, b: number | null) =>
  (a === null || n >= a) && (b === null || n <= b);
export function visibleProjects(cards: ProjectCard[], f: ProjectFilters): ProjectCard[] {
  const q = casefold(f.query);
  const ranges = projectRanges(f);
  const amountFilter = !ranges.badAmount && Boolean(f.amountFrom || f.amountTo);
  const dateFilter = !ranges.badDeadline && Boolean(f.deadlineFrom || f.deadlineTo);
  const direction = f.descending ? -1 : 1;
  const statusOrder = { active: 0, paused: 1, complete: 2 };
  return cards
    .filter((p) => {
      if (q && ![p.name, p.clientName].some((value) => casefold(value).includes(q))) return false;
      if (f.clientId && p.clientId !== f.clientId) return false;
      if (f.tagId && !p.tags.some((t) => t.id === f.tagId)) return false;
      if (f.statuses.length && !f.statuses.includes(projectStatus(p))) return false;
      if (f.currencies.length && !f.currencies.includes(p.currency)) return false;
      if (!ranges.badHours && !inRange(p.minutes, ranges.h0, ranges.h1)) return false;
      if (amountFilter) {
        const amount = amountIn(p, f.amountCurrency);
        if (amount === null || !inRange(amount, ranges.m0, ranges.m1)) return false;
      }
      if (f.withoutDeadline && p.endsOn) return false;
      if (
        dateFilter &&
        (!p.endsOn ||
          (f.deadlineFrom && p.endsOn < f.deadlineFrom) ||
          (f.deadlineTo && p.endsOn > f.deadlineTo))
      )
        return false;
      return true;
    })
    .toSorted((a, b) => {
      let result = 0;
      switch (f.order) {
        case 'name':
          result = compare(a.name, b.name);
          break;
        case 'client':
          result = compare(a.clientName, b.clientName);
          break;
        case 'status':
          result = statusOrder[projectStatus(a)] - statusOrder[projectStatus(b)];
          break;
        case 'currency':
          result = compare(a.currency, b.currency);
          break;
        case 'time':
          result = a.minutes - b.minutes;
          break;
        case 'amount': {
          if (!f.amountCurrency) break;
          const x = amountIn(a, f.amountCurrency),
            y = amountIn(b, f.amountCurrency);
          if (x === null || y === null) {
            if (x !== y) return x === null ? 1 : -1;
          } else result = x - y;
          break;
        }
        case 'deadline':
          if (!a.endsOn || !b.endsOn) {
            if (a.endsOn !== b.endsOn) return a.endsOn ? -1 : 1;
          } else result = compare(a.endsOn, b.endsOn);
          break;
      }
      return direction * result || compare(a.name, b.name) || compare(a.id, b.id);
    });
}
export function groupProjects(rows: ProjectCard[]) {
  const map = new Map<string, { id: string; name: string; rows: ProjectCard[] }>();
  for (const row of rows) {
    const item = map.get(row.clientId) ?? {
      id: row.clientId,
      name: row.clientName || 'Без клиента',
      rows: []
    };
    item.rows.push(row);
    map.set(item.id, item);
  }
  return [...map.values()].sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
}
