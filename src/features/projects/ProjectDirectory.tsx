import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dayKey, humanDay } from '@shared/dates';
import { formatTotals } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { Avatar } from '@shared/ui/Avatar';
import { SearchField } from '@shared/ui/Filters';
import { EditButton, AddRow } from '@shared/ui/Navigation';
import { BILLING_MODE_RU, type ClientRow, type ProjectCard } from '@shared/ipc-api';
import {
  groupProjects,
  projectDefaults,
  projectRanges,
  projectStatus,
  visibleProjects,
  type ProjectFilters,
  type ProjectOrder
} from '@shared/project-directory';
import { createScreenState } from '../../store/screenState';
import { assignedTags, TagBadge } from '../tags/TagPicker';
import { ProjectLogo } from './ProjectLogo';

export const useProjectFilters = createScreenState(projectDefaults);
const useListMode = createScreenState<'flat' | 'grouped'>('flat');
const useExpandedGroups = createScreenState<Record<string, boolean>>({});
const statusLabels = { active: 'В работе', paused: 'Отложен', complete: 'Завершён' };
const columnLabels = {
  name: 'Проект',
  client: 'Клиент',
  status: 'Статус',
  currency: 'Валюта',
  time: 'Учтено времени',
  amount: 'Начислено',
  deadline: 'Срок'
};
const descriptions: Record<ProjectOrder, string> = {
  name: 'По названию',
  client: 'По имени клиента',
  status: 'По статусу',
  currency: 'По коду валюты',
  time: 'По учтённым часам',
  amount: 'По начисленной сумме',
  deadline: 'По сроку проекта'
};
const flatColumns: ProjectOrder[] = [
  'name',
  'client',
  'status',
  'currency',
  'time',
  'amount',
  'deadline'
];
type Popup = ProjectOrder | 'filters';
type Anchor = {
  id: Popup;
  element: HTMLButtonElement;
  left: number;
  top: number;
  maxHeight: number;
};
const locale = new Intl.DisplayNames('ru', { type: 'currency', fallback: 'code' });
const toggle = (x: string, values: string[]) =>
  values.includes(x) ? values.filter((v) => v !== x) : [...values, x];
const formatRange = (from: string, to: string, unit: string) =>
  [from && 'от ' + from, to && 'до ' + to].filter(Boolean).join(' ') + (unit ? ' ' + unit : '');

function Chevron({ dir = 'down' }: { dir?: 'down' | 'right' | 'up' }) {
  return (
    <svg
      aria-hidden="true"
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      style={{
        transform: dir === 'right' ? 'rotate(-90deg)' : dir === 'up' ? 'rotate(180deg)' : undefined
      }}
    >
      <path d="m3 6 5 5 5-5" />
    </svg>
  );
}
function FilterGlyph() {
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
    >
      <path d="M2 3h12L9 8v4l-2 1V8Z" />
    </svg>
  );
}
const emptyRange = { hoursFrom: '', hoursTo: '' };
const emptyAmount = { amountFrom: '', amountTo: '', amountCurrency: '' };
const emptyDeadline = { deadlineFrom: '', deadlineTo: '', withoutDeadline: false };

export function ProjectDirectory({
  cards,
  clients,
  open,
  edit,
  add,
  renderAlerts
}: {
  cards: ProjectCard[];
  clients: ClientRow[];
  open: (id: string) => void;
  edit: (card: ProjectCard) => void;
  add: () => void;
  renderAlerts: (card: ProjectCard) => React.ReactNode;
}) {
  const [filter, select] = useProjectFilters();
  const [mode, modeSet] = useListMode();
  const [expanded, setExpanded] = useExpandedGroups();
  const [popup, setPopup] = useState<Anchor | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const popupId = useId();
  const navigationId = useId();
  const grouped = mode === 'grouped';
  const clientOptions = Array.from(
    new Map(cards.map((c) => [c.clientId, { id: c.clientId, name: c.clientName }])).values()
  ).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const tagOptions = assignedTags(cards);
  const currencyCodes = [...new Set(cards.map((c) => c.currency))].sort();
  const amountCodes = [
    ...new Set(cards.flatMap((c) => [c.currency, ...c.totals.map((t) => t.currency)]))
  ].sort();
  const tags = tagOptions.some((t) => t.id === filter.tagId) ? filter.tagId : '';
  const f = { ...filter, tagId: tags };
  const rows = visibleProjects(cards, f);
  const groups = groupProjects(rows);
  const allCounts = Object.fromEntries(groupProjects(cards).map((g) => [g.id, g.rows.length]));
  const avatars = new Map(clients.map((c) => [c.id, c.avatar]));
  const ranges = projectRanges(f);
  const update = (patch: Partial<ProjectFilters>) => select({ ...f, ...patch });

  useEffect(() => {
    if (!popup) return;
    const documentClick = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !popup.element.contains(event.target)
      )
        setPopup(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        popup.element.focus();
        setPopup(null);
      }
    };
    const resize = () => setPopup(null);
    document.addEventListener('pointerdown', documentClick);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', resize);
    panel.current
      ?.querySelector<HTMLElement>('input:not([type=checkbox]),select,button')
      ?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', documentClick);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', resize);
    };
  }, [popup]);

  function show(id: Popup, element: HTMLButtonElement) {
    if (popup?.id === id) {
      setPopup(null);
      return;
    }
    const r = element.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const height = Math.min(420, Math.max(180, below - 12));
    setPopup({
      id,
      element,
      left: Math.max(8, Math.min(r.left, window.innerWidth - 320)),
      top: below < 190 ? Math.max(8, r.top - 318) : r.bottom + 5,
      maxHeight: below < 190 ? 310 : height
    });
  }
  function sort(order: ProjectOrder, down: boolean) {
    update({ order, descending: down });
  }
  function resetColumn(id: Popup) {
    const patches: Record<Popup, Partial<ProjectFilters>> = {
      filters: { clientId: '', tagId: '', statuses: [], currencies: [] },
      name: { query: '' },
      client: { clientId: '' },
      status: { statuses: [] },
      currency: { currencies: [] },
      time: emptyRange,
      amount: emptyAmount,
      deadline: emptyDeadline
    };
    update({
      ...patches[id],
      ...(f.order === id ? { order: 'name' as const, descending: false } : {})
    });
  }
  const chips: { key: string; text: string; clear: Partial<ProjectFilters> }[] = [];
  if (f.query.trim())
    chips.push({ key: 'query', text: 'Поиск: ' + f.query.trim(), clear: { query: '' } });
  if (f.clientId)
    chips.push({
      key: 'client',
      text: clientOptions.find((x) => x.id === f.clientId)?.name ?? 'Клиент',
      clear: { clientId: '' }
    });
  if (tags)
    chips.push({
      key: 'tag',
      text: tagOptions.find((x) => x.id === tags)!.name,
      clear: { tagId: '' }
    });
  f.statuses.forEach((id) =>
    chips.push({
      key: 'status-' + id,
      text: statusLabels[id as keyof typeof statusLabels] ?? id,
      clear: { statuses: f.statuses.filter((s) => s !== id) }
    })
  );
  f.currencies.forEach((code) =>
    chips.push({
      key: 'ccy-' + code,
      text: code,
      clear: { currencies: f.currencies.filter((x) => x !== code) }
    })
  );
  if (!ranges.badHours && (f.hoursFrom || f.hoursTo))
    chips.push({
      key: 'hours',
      text: 'Время: ' + formatRange(f.hoursFrom, f.hoursTo, 'ч'),
      clear: emptyRange
    });
  if (!ranges.badAmount && (f.amountFrom || f.amountTo))
    chips.push({
      key: 'amount',
      text: 'Начислено: ' + formatRange(f.amountFrom, f.amountTo, f.amountCurrency),
      clear: { amountFrom: '', amountTo: '' }
    });
  if (f.withoutDeadline || (!ranges.badDeadline && (f.deadlineFrom || f.deadlineTo)))
    chips.push({
      key: 'date',
      text: f.withoutDeadline
        ? 'Без срока'
        : 'Срок: ' + formatRange(f.deadlineFrom, f.deadlineTo, ''),
      clear: emptyDeadline
    });
  if (f.order !== 'name' || f.descending)
    chips.push({
      key: 'sort',
      text: descriptions[f.order] + ' ' + (f.descending ? '↓' : '↑'),
      clear: { order: 'name', descending: false }
    });

  const renderRow = (c: ProjectCard) => (
    <div className="catalog-entry project-directory-entry" key={c.id}>
      <button
        type="button"
        className="project-directory-grid project-directory-row"
        data-project-id={c.id}
        onClick={() => open(c.id)}
        aria-label={'Открыть проект ' + c.name}
      >
        <span className="project-directory-name">
          <ProjectLogo name={c.name} logo={c.logo} />
          <span className="min-w-0">
            <span className="block truncate font-semibold" title={c.name}>
              {c.name}
            </span>
            <small>
              Задач: {c.tasksCount} · {BILLING_MODE_RU[c.billingMode]}
            </small>
            {c.tags.length > 0 && (
              <span className="mt-1 flex flex-wrap gap-1">
                {c.tags.map((t) => (
                  <TagBadge key={t.id} tag={t} />
                ))}
              </span>
            )}
            {renderAlerts(c)}
          </span>
        </span>
        {!grouped && (
          <span className="truncate text-ink-2" title={c.clientName}>
            {c.clientName}
          </span>
        )}
        <span className="project-status" data-status={projectStatus(c)}>
          {statusLabels[projectStatus(c)]}
        </span>
        <span
          className="text-ink-2"
          title={c.isBillable ? 'Валюта проекта' : 'Ставка или стоимость не заданы'}
        >
          {c.currency}
          {!c.isBillable && <small>нет ставки</small>}
        </span>
        <span className="tabular-nums">
          <span className="sr-only">Учтено времени: </span>
          {formatMinutes(c.minutes)}
        </span>
        <span className="font-medium tabular-nums">
          <span className="sr-only">Начислено: </span>
          {formatTotals(c.totals)}
        </span>
        <span className="text-ink-2">
          <span className="sr-only">Срок: </span>
          {c.endsOn ? humanDay(c.endsOn) : '—'}
          {(c.firstAt !== null || c.startsOn) && (
            <small title="Фактический период работы">Работы: {workSpan(c)}</small>
          )}
        </span>
      </button>
      <EditButton compact label={'Изменить проект ' + c.name} onClick={() => edit(c)} />
    </div>
  );

  const headerColumns = grouped ? flatColumns.filter((x) => x !== 'client') : flatColumns;
  const clientControl = () => (
    <label>
      Клиент
      <select
        aria-label="Клиент проектов"
        value={f.clientId}
        onChange={(e) => update({ clientId: e.target.value })}
      >
        <option value="">Все клиенты</option>
        {clientOptions.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
  const tagControl = () =>
    tagOptions.length > 0 && (
      <label>
        Тег проекта
        <select
          aria-label="Тег проекта"
          value={tags}
          onChange={(e) => update({ tagId: e.target.value })}
        >
          <option value="">Все теги</option>
          {tagOptions.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
    );
  const statusControl = () => (
    <fieldset>
      <legend>Состояние проекта</legend>
      {Object.entries(statusLabels).map(([id, label]) => (
        <label className="project-filter-check" key={id}>
          <input
            type="checkbox"
            checked={f.statuses.includes(id)}
            onChange={() => update({ statuses: toggle(id, f.statuses) })}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
  const currencyControl = () => (
    <fieldset>
      <legend>Валюта проекта</legend>
      {currencyCodes.length === 0 && <p>Валют пока нет.</p>}
      {currencyCodes.map((code) => (
        <label className="project-filter-check" key={code}>
          <input
            type="checkbox"
            checked={f.currencies.includes(code)}
            onChange={() => {
              const codes = toggle(code, f.currencies);
              update({
                currencies: codes,
                ...(!f.amountCurrency && !f.amountFrom && !f.amountTo && codes.length === 1
                  ? { amountCurrency: codes[0] }
                  : {})
              });
            }}
          />
          {code} · {(/^[A-Z]{3}$/.test(code) ? locale.of(code) : code) ?? code}
        </label>
      ))}
    </fieldset>
  );
  const numberPair = (
    label: string,
    min: string,
    max: string,
    minKey: 'hoursFrom' | 'amountFrom',
    maxKey: 'hoursTo' | 'amountTo'
  ) => (
    <fieldset>
      <legend>{label}</legend>
      <div className="project-filter-pair">
        <label>
          От
          <input
            inputMode="decimal"
            aria-label={label + ', от'}
            value={min}
            onChange={(e) => update({ [minKey]: e.target.value })}
          />
        </label>
        <label>
          До
          <input
            inputMode="decimal"
            aria-label={label + ', до'}
            value={max}
            onChange={(e) => update({ [maxKey]: e.target.value })}
          />
        </label>
      </div>
    </fieldset>
  );
  function renderControls(id: Popup) {
    switch (id) {
      case 'filters':
        return (
          <>
            {clientControl()}
            {tagControl()}
            {statusControl()}
            {currencyControl()}
          </>
        );
      case 'name':
        return (
          <>
            <SearchField
              label="Название проекта или клиент"
              value={f.query}
              onChange={(query) => update({ query })}
            />
            {grouped && clientControl()}
          </>
        );
      case 'client':
        return clientControl();
      case 'status':
        return statusControl();
      case 'currency':
        return currencyControl();
      case 'time':
        return (
          <>
            {numberPair('Часы за выбранный период', f.hoursFrom, f.hoursTo, 'hoursFrom', 'hoursTo')}
            {ranges.badHours && (
              <p role="status" className="text-danger">
                Проверьте границы; фильтр не применён.
              </p>
            )}
          </>
        );
      case 'amount':
        return (
          <>
            <label>
              Валюта суммы
              <select
                aria-label="Валюта начислений"
                value={f.amountCurrency}
                onChange={(e) =>
                  update({
                    amountCurrency: e.target.value,
                    ...(!e.target.value && f.order === 'amount'
                      ? { order: 'name', descending: false }
                      : {})
                  })
                }
              >
                <option value="">Выберите валюту</option>
                {amountCodes.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </label>
            <p>Деньги сравниваются только в одной валюте.</p>
            {f.amountCurrency &&
              numberPair('Сумма начислений', f.amountFrom, f.amountTo, 'amountFrom', 'amountTo')}
            {ranges.badAmount && (
              <p role="status" className="text-danger">
                Проверьте границы; фильтр не применён.
              </p>
            )}
          </>
        );
      case 'deadline':
        return (
          <>
            <label className="project-filter-check">
              <input
                type="checkbox"
                checked={f.withoutDeadline}
                onChange={(e) => update({ ...emptyDeadline, withoutDeadline: e.target.checked })}
              />
              Без срока
            </label>
            <fieldset disabled={f.withoutDeadline}>
              <legend>Календарный срок проекта</legend>
              <div className="project-filter-pair">
                <label>
                  От
                  <input
                    type="date"
                    aria-label="Срок проекта, от"
                    value={f.deadlineFrom}
                    onChange={(e) => update({ deadlineFrom: e.target.value })}
                  />
                </label>
                <label>
                  До
                  <input
                    type="date"
                    aria-label="Срок проекта, до"
                    value={f.deadlineTo}
                    onChange={(e) => update({ deadlineTo: e.target.value })}
                  />
                </label>
              </div>
            </fieldset>
            {ranges.badDeadline && (
              <p role="status" className="text-danger">
                Проверьте даты; фильтр не применён.
              </p>
            )}
          </>
        );
    }
  }
  const activeColumn = (id: ProjectOrder) =>
    (f.order === id && (id !== 'name' || f.descending)) ||
    (id === 'name' && !!f.query) ||
    (id === 'client' && !!f.clientId) ||
    (id === 'status' && f.statuses.length > 0) ||
    (id === 'currency' && f.currencies.length > 0) ||
    (id === 'time' && !!(f.hoursFrom || f.hoursTo)) ||
    (id === 'amount' && !!(f.amountFrom || f.amountTo)) ||
    (id === 'deadline' && !!(f.deadlineFrom || f.deadlineTo || f.withoutDeadline));
  return (
    <section className="project-directory" data-grouped={grouped} aria-label="Список проектов">
      <div className="task-filters project-directory-tools">
        <SearchField
          label="Проект или клиент"
          value={f.query}
          onChange={(query) => update({ query })}
        />
        <button
          type="button"
          aria-expanded={popup?.id === 'filters'}
          aria-controls={popup?.id === 'filters' ? popupId : undefined}
          className="project-dir-filter-button"
          onClick={(e) => show('filters', e.currentTarget)}
        >
          <FilterGlyph />
          Фильтры
        </button>
        <div className="view-switch" role="group" aria-label="Вид проектов">
          <button type="button" aria-pressed={!grouped} onClick={() => modeSet('flat')}>
            Списком
          </button>
          <button type="button" aria-pressed={grouped} onClick={() => modeSet('grouped')}>
            По клиентам
          </button>
        </div>
        {chips.length > 0 && (
          <div className="project-filter-chips" aria-label="Активные фильтры">
            {chips.map((chip) => (
              <button
                type="button"
                key={chip.key}
                aria-label={'Снять: ' + chip.text}
                onClick={() => update(chip.clear)}
              >
                {chip.text} <span aria-hidden="true">×</span>
              </button>
            ))}
            <button type="button" onClick={() => select(projectDefaults)}>
              Сбросить
            </button>
          </div>
        )}
      </div>
      <div className="project-directory-summary" aria-live="polite">
        Показано {rows.length} из {cards.length} ·{' '}
        {formatMinutes(rows.reduce((sum, c) => sum + c.minutes, 0))} ·{' '}
        {formatTotals(rows.flatMap((c) => c.totals))}
      </div>
      <div className="project-directory-table">
        <header className="project-directory-grid project-directory-columns">
          {headerColumns.map((col) => (
            <button
              type="button"
              key={col}
              data-active={activeColumn(col)}
              aria-label={'Фильтр: ' + columnLabels[col]}
              aria-expanded={popup?.id === col}
              aria-controls={popup?.id === col ? popupId : undefined}
              onClick={(e) => show(col, e.currentTarget)}
            >
              <span>{columnLabels[col]}</span>
              <Chevron
                dir={f.order === col && activeColumn(col) && !f.descending ? 'up' : 'down'}
              />
            </button>
          ))}
        </header>
        {rows.length === 0 && (
          <p className="p-6 text-center text-sm text-ink-3">
            {cards.length
              ? 'По выбранным условиям проектов нет.'
              : 'Проектов пока нет. Добавьте первый проект.'}
          </p>
        )}
        {!grouped
          ? rows.map(renderRow)
          : groups.map((group, i) => {
              const isOpen = expanded[group.id] ?? i === 0;
              const target = navigationId + '-' + encodeURIComponent(group.id);
              return (
                <div className="project-client-group" key={group.id}>
                  <button
                    type="button"
                    className="project-client-heading"
                    aria-expanded={isOpen}
                    aria-controls={target}
                    onClick={() => setExpanded({ ...expanded, [group.id]: !isOpen })}
                  >
                    <Chevron dir={isOpen ? 'down' : 'right'} />
                    <Avatar name={group.name} avatar={avatars.get(group.id) ?? null} size={25} />
                    <span>{group.name}</span>
                    <small>
                      {group.rows.length === allCounts[group.id]
                        ? 'Проектов: ' + group.rows.length
                        : group.rows.length + ' из ' + allCounts[group.id] + ' проектов'}
                    </small>
                  </button>
                  <div id={target} hidden={!isOpen}>
                    {isOpen && group.rows.map(renderRow)}
                  </div>
                </div>
              );
            })}
        <AddRow label="Новый проект" onClick={add} />
      </div>
      {popup &&
        createPortal(
          <div
            ref={panel}
            className="project-filter-popover"
            id={popupId}
            role="group"
            aria-label={
              'Настройки: ' + (popup.id === 'filters' ? 'Фильтры' : columnLabels[popup.id])
            }
            style={{ left: popup.left, top: popup.top, maxHeight: popup.maxHeight }}
          >
            <header>
              <strong>{popup.id === 'filters' ? 'Фильтры' : columnLabels[popup.id]}</strong>
              <span>
                <button
                  type="button"
                  aria-label="Сбросить этот фильтр"
                  onClick={() => resetColumn(popup.id)}
                >
                  Сбросить
                </button>
                <button
                  type="button"
                  onClick={() => {
                    popup.element.focus();
                    setPopup(null);
                  }}
                >
                  Закрыть
                </button>
              </span>
            </header>
            {renderControls(popup.id)}
            {popup.id !== 'filters' && (
              <div className="project-filter-order" role="group" aria-label="Сортировка">
                <button
                  type="button"
                  disabled={popup.id === 'amount' && !f.amountCurrency}
                  aria-pressed={f.order === popup.id && !f.descending}
                  onClick={() => sort(popup.id as ProjectOrder, false)}
                >
                  По возрастанию
                </button>
                <button
                  type="button"
                  disabled={popup.id === 'amount' && !f.amountCurrency}
                  aria-pressed={f.order === popup.id && f.descending}
                  onClick={() => sort(popup.id as ProjectOrder, true)}
                >
                  По убыванию
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </section>
  );
}
function workSpan(c: ProjectCard): string {
  if (c.firstAt === null) return c.startsOn ? humanDay(c.startsOn) : '—';
  const first = humanDay(dayKey(c.firstAt)),
    last = humanDay(dayKey(c.lastAt ?? c.firstAt));
  return first === last ? first : first + ' — ' + last;
}
