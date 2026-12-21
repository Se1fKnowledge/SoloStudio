import { useToday } from '@/clock';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { usePeriodFilter, type PeriodFilter } from '../../store/periodFilter';
import { PeriodToolbar } from '@shared/ui/PeriodToolbar';
import { PERIOD_PRESET_RU } from '@shared/periods';
import { AddRow, BackButton, EditButton } from '@shared/ui/Navigation';
import { api } from '@/api';
import { formatMinor, formatTotals } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { humanDay, dayKey } from '@shared/dates';
import { Avatar } from '@shared/ui/Avatar';
import { clientEarnings, contactRows } from '@shared/client-profile';
import { ContactChips, ProfileDetails } from './ProfileDetails';
import { SearchField } from '@shared/ui/Filters';
import { createScreenState } from '../../store/screenState';
import { Donut, sliceColour } from '@shared/ui/Charts';
import { plainButton, primaryButton } from '@shared/ui/Field';
import { type ActivityRow, type ClientCard, type ClientDetail } from '@shared/ipc-api';
import { ProjectCardView } from '../projects/ProjectsPage';
import { ClientForm, ProjectForm } from '../catalog/forms';
import { assignedTags, TagBadge, TagDots } from '../tags/TagPicker';
import { FinancePage } from '../finance/FinancePage';

const defaults = { query: '', status: '', tagId: '', order: 'name', currency: '' };
const useClientFilters = createScreenState(defaults);

function filterClients(
  cards: ClientCard[],
  filter: typeof defaults,
  tagId: string,
  currency: string | undefined
) {
  const search = filter.query.trim().toLocaleLowerCase();
  return cards
    .map((card) => ({
      ...card,
      state: card.activeProjectsCount ? 'active' : card.projectsCount ? 'complete' : 'empty',
      preview: contactRows(card.contacts ?? card.contact)
        .map((row) => row.value)
        .join(' · '),
      rate: card.hourly.find((row) => row.currency === currency)?.amountMinor
    }))
    .filter(
      (card) =>
        (!filter.status || card.state === filter.status) &&
        (!tagId || card.tags.some((tag) => tag.id === tagId)) &&
        [card.name, card.preview].some((text) => text.toLocaleLowerCase().includes(search))
    )
    .toSorted((a, b) => {
      switch (filter.order) {
        case 'task':
          return (b.lastTaskAt ?? 0) - (a.lastTaskAt ?? 0);
        case 'work':
          return (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0);
        case 'rate':
          return (b.rate ?? -1) - (a.rate ?? -1);
        default:
          return a.name.localeCompare(b.name, 'ru');
      }
    });
}

/**
 * Клиенты: список, сводка по заработку и карточка конкретного клиента.
 *
 * Деньги берём из сводки за выбранный срок. В ней уже учтены суммы
 * рабочих сессий и завершённых задач с фиксированной ценой.
 */
export function ClientsPage(): ReactElement {
  const control = usePeriodFilter('clients', useToday());
  const { period } = control;
  const [filter, select] = useClientFilters();
  const [cards, setCards] = useState<ClientCard[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<ClientCard | null>();
  const [error, setError] = useState<string | null>(null);

  function reload(): void {
    void api()
      .overview.clients(period)
      .then((clientRows) => {
        setCards(clientRows);
        setError(null);
      })
      .catch((cause: unknown) => setError(String(cause)));
  }

  useEffect(reload, [period]);

  const tags = useMemo(() => assignedTags(cards), [cards]);
  const codes = useMemo(
    () =>
      Array.from(
        new Set(cards.flatMap((card) => card.hourly.map((rate) => rate.currency)))
      ).toSorted(),
    [cards]
  );
  const currency = codes.includes(filter.currency) ? filter.currency : codes[0];
  const tagId = tags.some((tag) => tag.id === filter.tagId) ? filter.tagId : '';
  const visible = useMemo(
    () => filterClients(cards, filter, tagId, currency),
    [cards, filter, tagId, currency]
  );

  useEffect(() => {
    let current = true;
    void api()
      .overview.activity(
        period,
        visible.map((card) => card.id)
      )
      .then((rows) => {
        if (current) setActivity(rows);
      })
      .catch((cause: unknown) => {
        if (current) setError(String(cause));
      });
    return () => {
      current = false;
    };
  }, [period, visible]);

  if (openId !== null) {
    return (
      <ClientCardView
        id={openId}
        control={control}
        onBack={() => {
          setOpenId(null);
          reload();
        }}
      />
    );
  }

  const totalAmount = formatTotals(visible.flatMap((card) => card.totals));
  const totalMinutes = visible.reduce((sum, card) => sum + card.minutes, 0);
  const slices = clientEarnings(visible);
  const currencies = [...new Set(slices.map((s) => s.currency))];
  const colours = new Map(cards.map((card, i) => [card.id, sliceColour(i, true)]));
  const byTask = filter.order === 'task';
  const byRate = filter.order === 'rate';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      {error !== null && <p className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <PeriodToolbar control={control} allowAll />
        <button className={primaryButton} onClick={() => setForm(null)}>
          + Новый клиент
        </button>
      </div>

      <div className="task-filters">
        <SearchField
          label="Имя или контакт"
          value={filter.query}
          onChange={(query) => select({ ...filter, query })}
        />
        <select
          aria-label="Состояние клиента"
          data-active={!!filter.status}
          value={filter.status}
          onChange={(e) => select({ ...filter, status: e.target.value })}
        >
          <option value="">Все клиенты</option>
          <option value="active">В работе</option>
          <option value="complete">Работа завершена</option>
          <option value="empty">Без проектов</option>
        </select>
        {!!tags.length && (
          <select
            aria-label="Тег клиента"
            data-active={!!tagId}
            value={tagId}
            onChange={(e) => select({ ...filter, tagId: e.target.value })}
          >
            <option value="">Все теги</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Сортировка клиентов"
          data-active={filter.order !== 'name'}
          value={filter.order}
          onChange={(e) => select({ ...filter, order: e.target.value })}
        >
          <option value="name">По имени</option>
          <option value="task">Сначала новые задачи</option>
          <option value="work">Сначала недавняя работа</option>
          <option value="rate">Выше заработок за час</option>
        </select>
        {byRate && codes.length > 1 && (
          <select
            aria-label="Валюта сравнения"
            data-active="true"
            value={currency}
            onChange={(e) => select({ ...filter, currency: e.target.value })}
          >
            {codes.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        )}
        {(filter.query || filter.status || tagId || filter.order !== 'name') && (
          <button className="text-accent" onClick={() => select(defaults)}>
            Сбросить
          </button>
        )}
        <span className="ml-auto" aria-live="polite">
          Показано {visible.length} из {cards.length} · {formatMinutes(totalMinutes)} ·{' '}
          {totalAmount}
        </span>
      </div>
      {byRate && (
        <p className="text-xs text-ink-2">
          Заработок за час учитывает всё записанное время в выбранной валюте, включая неоплачиваемые
          часы. Прочерк означает, что время не записано.
        </p>
      )}
      <div className="client-comparison grid gap-4">
        <section
          aria-label="Заработок по клиентам"
          className="min-w-0 space-y-3 rounded-app border border-line bg-surface p-4"
        >
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Заработок по клиентам
          </h2>
          {currencies.length === 0 && (
            <p className="my-6 text-sm text-ink-3">За этот период нет заработка.</p>
          )}
          {currencies.map((code) => {
            const rows = slices.filter((s) => s.currency === code);
            return (
              <Donut
                key={code}
                showShares
                size={168}
                slices={rows.map((row) => ({
                  id: row.id,
                  label: row.label,
                  colour: colours.get(row.id),
                  value: row.amountMinor,
                  hint: formatMinor(row.amountMinor, code)
                }))}
                total={formatTotals(rows)}
                caption={PERIOD_PRESET_RU[control.preset]}
              />
            );
          })}
        </section>

        <section
          aria-label="Время по клиентам"
          className="min-w-0 rounded-app border border-line bg-surface p-4"
        >
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Время по клиентам
          </h2>
          {totalMinutes === 0 ? (
            <p className="my-6 text-sm text-ink-3">За этот период нет записей времени.</p>
          ) : (
            <Donut
              showShares
              size={168}
              total={formatMinutes(totalMinutes)}
              caption={PERIOD_PRESET_RU[control.preset]}
              slices={visible
                .filter((card) => card.minutes > 0)
                .sort((a, b) => b.minutes - a.minutes)
                .map((card) => ({
                  id: card.id,
                  label: card.name,
                  colour: colours.get(card.id),
                  value: card.minutes,
                  hint: formatMinutes(card.minutes)
                }))}
            />
          )}
        </section>
      </div>

      <section className="rounded-app border border-line bg-surface">
        <header className="catalog-head grid grid-cols-[2.5fr_1fr_1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-xs text-ink-3">
          <span>клиент</span>
          <span className="text-right">проектов</span>
          <span className="text-right">времени</span>
          <span className="text-right">заработано</span>
          <span className="text-right">
            {byRate ? 'за час' : byTask ? 'последняя задача' : 'последняя работа'}
          </span>
        </header>

        {cards.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-ink-3">
            Клиентов пока нет. Заведите первого — проекты и задачи крепятся к нему.
          </p>
        )}

        {cards.length > 0 && !visible.length && (
          <p className="px-4 py-8 text-center text-sm text-ink-3">
            По вашему запросу клиентов нет.
          </p>
        )}
        {visible.map((card) => (
          <div className="catalog-entry" key={card.id}>
            <button
              onClick={() => setOpenId(card.id)}
              className="grid w-full grid-cols-[2.5fr_1fr_1fr_1fr_1fr] items-center gap-3 px-4 py-2.5 text-left"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Avatar name={card.name} avatar={card.avatar} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{card.name}</span>
                    <TagDots tags={card.tags} />
                  </span>
                  {card.preview !== '' && (
                    <span className="block truncate text-[11px] text-ink-3">{card.preview}</span>
                  )}
                </span>
              </span>
              <span className="text-right text-sm">
                {card.projectsCount}
                {card.activeProjectsCount !== card.projectsCount && (
                  <span className="text-ink-3"> · {card.activeProjectsCount} в работе</span>
                )}
              </span>
              <span className="text-right font-mono text-sm">{formatMinutes(card.minutes)}</span>
              <span className="text-right font-mono text-sm">{formatTotals(card.totals)}</span>
              <span className="text-right text-xs text-ink-3">
                {byRate
                  ? card.rate === undefined || !currency
                    ? '—'
                    : formatMinor(card.rate, currency)
                  : byTask
                    ? card.lastTaskAt === null
                      ? '—'
                      : humanDay(dayKey(card.lastTaskAt))
                    : card.lastActivityAt === null
                      ? '—'
                      : humanDay(dayKey(card.lastActivityAt))}
              </span>
            </button>
            <EditButton
              compact
              label={'Изменить клиента ' + card.name}
              onClick={() => setForm(card)}
            />
          </div>
        ))}
        <AddRow label="Новый клиент" onClick={() => setForm(null)} />
      </section>

      <ActivityTable rows={activity} />

      {form !== undefined && (
        <ClientForm
          initial={form}
          onCreated={(name, ids) =>
            select({
              ...filter,
              query: name.toLocaleLowerCase().includes(filter.query.trim().toLocaleLowerCase())
                ? filter.query
                : '',
              tagId: ids.includes(tagId) ? tagId : '',
              status: filter.status === 'empty' ? 'empty' : ''
            })
          }
          initialTagIds={form?.tags.map((tag) => tag.id)}
          onClose={() => {
            setForm(undefined);
            reload();
          }}
        />
      )}
    </div>
  );
}

/** Карточка клиента: кто он, чем занимались и на чём заработали. */
function ClientCardView({
  id,
  control,
  onBack
}: {
  id: string;
  control: PeriodFilter;
  onBack: () => void;
}): ReactElement {
  const { period } = control;
  const [projectId, openProject] = useState<string | null>(null);
  const projectPeriod = usePeriodFilter('projects', useToday());
  const [detail, setDetail] = useState<ClientDetail | null>(null);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [newProject, setNewProject] = useState(false);
  const [problem, setProblem] = useState(false);
  const [editing, setEditing] = useState(false);
  /** Карточка клиента или его деньги — тот же экран, что «Деньги», по клиенту. */
  const [view, setView] = useState<'card' | 'money'>('card');

  function reload(): void {
    void Promise.all([api().overview.client(id, period), api().overview.activity(period, id)])
      .then(([row, days]) => {
        setDetail(row);
        setProblem(false);
        setActivity(days);
      })
      .catch(() => setProblem(true));
  }

  useEffect(reload, [id, period]);

  if (problem)
    return (
      <p role="alert">
        Не удалось загрузить клиента.{' '}
        <button className={plainButton} onClick={reload}>
          Повторить
        </button>{' '}
        <BackButton label="К списку" onClick={onBack} />
      </p>
    );
  if (detail === null) return <p className="text-sm text-ink-3">Загружаю карточку…</p>;

  if (projectId)
    return (
      <ProjectCardView
        id={projectId}
        backLabel="К клиенту"
        control={projectPeriod}
        onBack={() => {
          openProject(null);
          reload();
        }}
      />
    );
  const totalAmount = formatTotals(detail.projects.flatMap((project) => project.totals));
  const totalMinutes = detail.projects.reduce((sum, project) => sum + project.minutes, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-3">
        <BackButton label="К списку" onClick={onBack} />
        <span className="max-w-56 truncate text-sm font-medium">{detail.name}</span>
        <EditButton label="Изменить клиента" onClick={() => setEditing(true)} />
        <nav className="flex gap-1 rounded-lg border border-line bg-surface p-1">
          {(
            [
              ['card', 'Карточка'],
              ['money', 'Деньги']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`rounded px-3 py-1 text-xs ${
                view === id
                  ? 'bg-accent/15 font-medium text-accent'
                  : 'text-ink-2 hover:bg-surface-2'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
        {view === 'card' && <PeriodToolbar control={control} compact allowAll />}
      </div>

      {view === 'money' && <FinancePage scope={{ clientId: id, projectId: null }} />}
      {view === 'card' && (
        <>
          <section className="flex flex-wrap items-start gap-4 rounded-app border border-line bg-surface p-5">
            <Avatar name={detail.name} avatar={detail.avatar} size={72} />

            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold [overflow-wrap:anywhere]">{detail.name}</h1>
              {detail.tags.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {detail.tags.map((tag) => (
                    <TagBadge key={tag.id} tag={tag} />
                  ))}
                </div>
              )}
              <ContactChips client={detail} />
            </div>

            <div className="text-right">
              <div className="font-mono text-lg">{totalAmount}</div>
              <div className="text-xs text-ink-3">
                {formatMinutes(totalMinutes)} за {PERIOD_PRESET_RU[control.preset]}
              </div>
            </div>
          </section>

          <ProfileDetails
            client={detail}
            onSaved={(note) => setDetail((current) => current && { ...current, note })}
          />

          <section className="rounded-app border border-line bg-surface">
            <header className="flex items-center justify-between border-b border-line px-4 py-2 font-semibold">
              Проекты клиента
              <button className={primaryButton} onClick={() => setNewProject(true)}>
                + Новый проект
              </button>
            </header>
            {detail.projects.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-ink-3">Проектов пока нет.</p>
            )}
            {detail.projects.map((project) => (
              <button
                onClick={() => openProject(project.id)}
                key={project.id}
                className="flex w-full items-center gap-3 border-b border-line px-4 py-2.5 text-left hover:bg-surface-2 hover:text-accent last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  {project.name}{' '}
                  {project.pausedAt !== null && <span className="text-xs text-ink-3">отложен</span>}
                  {project.completedAt !== null && (
                    <span className="ml-2 text-xs text-ok">завершён</span>
                  )}
                </span>
                <span className="w-24 text-right font-mono text-sm">
                  {formatMinutes(project.minutes)}
                </span>
                <span className="w-28 text-right font-mono text-sm">
                  {formatTotals(project.totals)}
                </span>
                <span aria-hidden>→</span>
              </button>
            ))}
            <AddRow label="Новый проект" onClick={() => setNewProject(true)} />
          </section>

          <ActivityTable rows={activity} />
        </>
      )}

      {newProject && (
        <ProjectForm
          initial={null}
          clientId={id}
          onClose={() => {
            setNewProject(false);
            reload();
          }}
        />
      )}
      {editing && (
        <ClientForm
          initial={detail}
          onRemoved={onBack}
          initialTagIds={detail.tags.map((tag) => tag.id)}
          onClose={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

/** Таблица активности по дням: когда работали, сколько и на сколько. */
function ActivityTable({ rows }: { rows: ActivityRow[] }): ReactElement {
  const shown = rows.slice(0, 14);

  return (
    <section className="rounded-app border border-line bg-surface">
      <header className="grid grid-cols-[2fr_1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-xs text-ink-3">
        <span>день</span>
        <span className="text-right">отрезков</span>
        <span className="text-right">времени</span>
        <span className="text-right">заработано</span>
      </header>

      {shown.length === 0 && (
        <p className="px-4 py-6 text-center text-sm text-ink-3">За этот срок работы не было.</p>
      )}

      {shown.map((row) => (
        <div
          key={row.day}
          className="grid grid-cols-[2fr_1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-sm last:border-b-0"
        >
          <span>{humanDay(row.day)}</span>
          <span className="text-right text-ink-2">{row.sessions}</span>
          <span className="text-right font-mono">{formatMinutes(row.minutes)}</span>
          <span className="text-right font-mono">{formatTotals(row.totals)}</span>
        </div>
      ))}

      {rows.length > shown.length && (
        <p className="px-4 py-2 text-xs text-ink-3">
          показаны последние {shown.length} дней из {rows.length}
        </p>
      )}
    </section>
  );
}
