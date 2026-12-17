import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { formatMinor, formatTotals } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { humanDay, dayKey } from '@shared/dates';
import { Avatar } from '@shared/ui/Avatar';
import { SearchField } from '@shared/ui/Filters';
import { createScreenState } from '../../store/screenState';
import { Donut, Bars } from '@shared/ui/Charts';
import { plainButton, smallButton, primaryButton } from '@shared/ui/Field';
import {
  PERIODS,
  PERIOD_RU,
  type ActivityRow,
  type ClientCard,
  type ClientDetail,
  type EarningSlice,
  type Period
} from '@shared/ipc-api';
import { ClientForm, ProjectForm } from '../catalog/forms';
import { TagDots } from '../tags/TagPicker';
import { FinancePage } from '../finance/FinancePage';

const useClientSearch = createScreenState('');
const usePeriod = createScreenState<Period>('month');

/**
 * Клиенты: список, сводка по заработку и карточка конкретного клиента.
 *
 * Деньги здесь всегда за выбранный срок и всегда из рабочих сессий: у сессии
 * хранится снимок ставки и стоимости, поэтому сумма за прошлый месяц не
 * меняется от того, что сегодня поменялся тариф.
 */
export function ClientsPage(): ReactElement {
  const [period, setPeriod] = usePeriod();
  const [query, setQuery] = useClientSearch();
  const [cards, setCards] = useState<ClientCard[]>([]);
  const [slices, setSlices] = useState<EarningSlice[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ card: ClientCard | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function reload(): void {
    void Promise.all([
      api().overview.clients(period),
      api().overview.earningsByClient(period),
      api().overview.activity(period, null)
    ])
      .then(([clientRows, earnings, days]) => {
        setCards(clientRows);
        setSlices(earnings);
        setActivity(days);
        setError(null);
      })
      .catch((cause: unknown) => setError(String(cause)));
  }

  useEffect(reload, [period]);

  if (openId !== null) {
    return (
      <ClientCardView
        id={openId}
        period={period}
        onPeriod={setPeriod}
        onBack={() => {
          setOpenId(null);
          reload();
        }}
      />
    );
  }

  const totalAmount = formatTotals(cards.flatMap((card) => card.totals));
  const totalMinutes = cards.reduce((sum, card) => sum + card.minutes, 0);
  const currencies = [...new Set(slices.map((s) => s.currency))];
  const search = query.trim().toLocaleLowerCase();
  const visible = cards.filter((card) =>
    [card.name, card.contact].some((text) => text.toLocaleLowerCase().includes(search))
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      {error !== null && <p className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <PeriodPicker period={period} onChange={setPeriod} />
        <button className={primaryButton} onClick={() => setForm({ card: null })}>
          + Новый клиент
        </button>
        <span className="ml-auto text-sm text-ink-2">
          Клиентов: {cards.length} · {formatMinutes(totalMinutes)} · {totalAmount}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-app border border-line bg-surface p-4">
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
                slices={rows.map((row) => ({
                  id: row.id,
                  label: row.label,
                  value: row.amountMinor,
                  hint: formatMinor(row.amountMinor, code)
                }))}
                total={formatTotals(rows)}
                caption={PERIOD_RU[period]}
              />
            );
          })}
        </section>

        <section className="rounded-app border border-line bg-surface p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Время по клиентам
          </h2>
          <Bars
            slices={cards
              .filter((card) => card.minutes > 0)
              .map((card) => ({
                id: card.id,
                label: card.name,
                value: card.minutes,
                hint: formatMinutes(card.minutes)
              }))}
          />
        </section>
      </div>

      <section className="rounded-app border border-line bg-surface">
        <div className="task-filters border-b border-line px-4 py-3">
          <SearchField label="Имя или контакт" value={query} onChange={setQuery} />
          {search && (
            <button className="text-accent" onClick={() => setQuery('')}>
              Сбросить
            </button>
          )}
          <span className="ml-auto" aria-live="polite">
            Показано {visible.length} из {cards.length}
          </span>
        </div>
        <header className="grid grid-cols-[2.5fr_1fr_1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-xs text-ink-3">
          <span>клиент</span>
          <span className="text-right">проектов</span>
          <span className="text-right">времени</span>
          <span className="text-right">заработано</span>
          <span className="text-right">последняя работа</span>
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
          <button
            key={card.id}
            onClick={() => setOpenId(card.id)}
            className="grid w-full grid-cols-[2.5fr_1fr_1fr_1fr_1fr] items-center gap-3 border-b border-line px-4 py-2.5 text-left last:border-b-0 hover:bg-surface-2"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Avatar name={card.name} avatar={card.avatar} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{card.name}</span>
                  <TagDots tags={card.tags} />
                </span>
                {card.contact !== '' && (
                  <span className="block truncate text-[11px] text-ink-3">{card.contact}</span>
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
              {card.lastActivityAt === null ? '—' : humanDay(dayKey(card.lastActivityAt))}
            </span>
          </button>
        ))}
      </section>

      <ActivityTable rows={activity} />

      {form !== null && (
        <ClientForm
          initial={
            form.card === null
              ? null
              : {
                  id: form.card.id,
                  name: form.card.name,
                  contact: form.card.contact,
                  note: form.card.note,
                  avatar: form.card.avatar,
                  links: form.card.links,
                  createdAt: 0,
                  archivedAt: null
                }
          }
          initialTagIds={form.card?.tags.map((tag) => tag.id) ?? []}
          onClose={() => {
            setForm(null);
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
  period,
  onPeriod,
  onBack
}: {
  id: string;
  period: Period;
  onPeriod: (period: Period) => void;
  onBack: () => void;
}): ReactElement {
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
        <button className={plainButton} onClick={onBack}>
          К списку
        </button>
      </p>
    );
  if (detail === null) return <p className="text-sm text-ink-3">Загружаю карточку…</p>;

  const links = detail.links
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const totalAmount = formatTotals(detail.projects.flatMap((project) => project.totals));
  const totalMinutes = detail.projects.reduce((sum, project) => sum + project.minutes, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-3">
        <button className={smallButton} onClick={onBack}>
          ← к списку
        </button>
        <span className="text-sm font-medium">{detail.name}</span>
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
        {view === 'card' && <PeriodPicker period={period} onChange={onPeriod} />}
        <button className={`${plainButton} ml-auto`} onClick={() => setEditing(true)}>
          править
        </button>
      </div>

      {view === 'money' && <FinancePage scope={{ clientId: id, projectId: null }} />}
      {view === 'card' && (
        <>
          <section className="flex flex-wrap items-start gap-4 rounded-app border border-line bg-surface p-5">
            <Avatar name={detail.name} avatar={detail.avatar} size={72} />

            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold">{detail.name}</h1>
              {detail.tags.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {detail.tags.map((tag) => (
                    <span
                      key={tag.id}
                      className="rounded-full px-2 py-0.5 text-[11px] text-white"
                      style={{ backgroundColor: tag.colour }}
                    >
                      {tag.name}
                    </span>
                  ))}
                </div>
              )}
              {detail.contact !== '' && <p className="mt-2 text-sm text-ink-2">{detail.contact}</p>}
              {detail.note !== '' && (
                <p className="mt-2 whitespace-pre-line text-sm text-ink-2">{detail.note}</p>
              )}
              {links.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-sm">
                  {links.map((link) => (
                    // Ссылки открываются в системном браузере: обработчик окна
                    // в главном процессе уводит чужие адреса наружу.
                    <li key={link}>
                      <a className="text-accent hover:underline" href={link}>
                        {link}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="text-right">
              <div className="font-mono text-lg">{totalAmount}</div>
              <div className="text-xs text-ink-3">
                {formatMinutes(totalMinutes)} за {PERIOD_RU[period]}
              </div>
            </div>
          </section>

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
              <div
                key={project.id}
                className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  {project.name}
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
              </div>
            ))}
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
          initial={{
            id: detail.id,
            name: detail.name,
            contact: detail.contact,
            note: detail.note,
            avatar: detail.avatar,
            links: detail.links,
            createdAt: detail.createdAt,
            archivedAt: null
          }}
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

function PeriodPicker({
  period,
  onChange
}: {
  period: Period;
  onChange: (period: Period) => void;
}): ReactElement {
  return (
    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
      {PERIODS.map((value) => (
        <button
          key={value}
          onClick={() => onChange(value)}
          className={`rounded px-2.5 py-1 text-xs ${
            period === value
              ? 'bg-accent/15 font-medium text-accent'
              : 'text-ink-2 hover:bg-surface-2'
          }`}
        >
          {PERIOD_RU[value]}
        </button>
      ))}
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
