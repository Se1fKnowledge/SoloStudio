import { useEffect, useState, type ReactElement } from 'react';
import { usePeriodFilter, type PeriodFilter } from '../../store/periodFilter';
import { PeriodToolbar } from '@shared/ui/PeriodToolbar';
import { PERIOD_PRESET_RU } from '@shared/periods';
import { AddRow, BackButton, EditButton } from '@shared/ui/Navigation';
import { api } from '@/api';
import {
  budgetLevel,
  projectDeadline,
  taskPayment,
  taskPaymentNames
} from '@shared/project-billing';
import { formatMinor, formatTotals } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { humanDay } from '@shared/dates';
import { Donut, Bars } from '@shared/ui/Charts';
import { boardLane, laneKey } from '@shared/boards';
import { plainButton, smallButton, primaryButton } from '@shared/ui/Field';
import {
  BILLING_MODE_RU,
  type ClientRow,
  type EarningSlice,
  type ProjectCard,
  type ProjectDetail,
  type ProjectRateRow
} from '@shared/ipc-api';
import { TagBadge, TagDots } from '../tags/TagPicker';
import { BoardPage } from '../board/BoardPage';
import { PlanPage } from '../plan/PlanPage';
import { FinancePage } from '../finance/FinancePage';
import { ProjectForm, TaskForm } from '../catalog/forms';
import { RateChangeDialog } from './RateChangeDialog';
import { useToday } from '@/clock';

import { projectStatus as statusOf } from '@shared/project-directory';
import { ProjectDirectory, useProjectFilters } from './ProjectDirectory';
import { ProjectLogo } from './ProjectLogo';
/**
 * Проекты: список со сводкой и карточка проекта.
 *
 * Внутри карточки — те же экраны, что и в приложении целиком, но суженные
 * до одного проекта: список задач, доска, таймлайн и сводка. Это не копии, а
 * те же компоненты: расходиться в поведении им нельзя.
 */
export function ProjectsPage(): ReactElement {
  const control = usePeriodFilter('projects', useToday());
  const { period } = control;
  const [filter, select] = useProjectFilters();
  const [cards, setCards] = useState<ProjectCard[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<ProjectCard | null>();
  const [error, setError] = useState<string | null>(null);

  function reload(): void {
    void Promise.all([api().overview.projects(period, null), api().clients.list()])
      .then(([rows, people]) => {
        setCards(rows);
        setClients(people);
        setError(null);
      })
      .catch((cause: unknown) => setError(String(cause)));
  }

  useEffect(reload, [period]);

  if (openId !== null) {
    return (
      <ProjectCardView
        id={openId}
        control={control}
        onBack={() => {
          setOpenId(null);
          reload();
        }}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      {error !== null && <p className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <PeriodToolbar control={control} allowAll />
        <button className={primaryButton} onClick={() => setForm(null)}>
          + Новый проект
        </button>
      </div>

      <ProjectDirectory
        cards={cards}
        clients={clients}
        open={setOpenId}
        edit={setForm}
        add={() => setForm(null)}
        renderAlerts={(card) => <ProjectAlerts project={card} />}
      />

      {form !== undefined && (
        <ProjectForm
          clientId={form?.clientId ?? null}
          initial={form}
          onCreated={(name, ids) =>
            select({
              ...filter,
              query: name.toLocaleLowerCase().includes(filter.query.trim().toLocaleLowerCase())
                ? filter.query
                : '',
              tagId: ids.includes(filter.tagId) ? filter.tagId : '',
              statuses: filter.statuses.includes('active') ? ['active'] : []
            })
          }
          onClose={() => {
            setForm(undefined);
            reload();
          }}
        />
      )}
    </div>
  );
}

type Inner = 'overview' | 'tasks' | 'board' | 'plan' | 'dashboard' | 'money';

const INNER_TABS: { id: Inner; label: string }[] = [
  { id: 'overview', label: 'Обзор' },
  { id: 'tasks', label: 'Задачи' },
  { id: 'board', label: 'Доска' },
  { id: 'plan', label: 'Таймлайн' },
  { id: 'dashboard', label: 'Сводка' },
  { id: 'money', label: 'Деньги' }
];

export function ProjectCardView({
  backLabel = 'К списку',
  id,
  control,
  onBack
}: {
  id: string;
  backLabel?: string;
  control: PeriodFilter;
  onBack: () => void;
}): ReactElement {
  const { period } = control;
  const [tab, setTab] = useState<Inner>('overview');
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [slices, setSlices] = useState<EarningSlice[]>([]);
  const [problem, setProblem] = useState(false);
  const [editing, setEditing] = useState(false);
  const [taskForm, setTaskForm] = useState<ProjectDetail['tasks'][number] | null | undefined>(
    undefined
  );
  const [rateForm, setRateForm] = useState(false);
  const [history, setHistory] = useState<ProjectRateRow[]>([]);
  const today = useToday();

  function reload(): void {
    void Promise.all([
      api().overview.project(id, period),
      api().overview.earningsByTask(id, period),
      api().billing.rateHistory(id)
    ])
      .then(([row, earnings, rates]) => {
        setDetail(row);
        setProblem(false);
        setSlices(earnings);
        setHistory(rates);
      })
      .catch(() => setProblem(true));
  }

  useEffect(reload, [id, period]);

  if (problem)
    return (
      <p role="alert">
        Не удалось загрузить проект.{' '}
        <button className={plainButton} onClick={reload}>
          Повторить
        </button>{' '}
        <BackButton label={backLabel} onClick={onBack} />
      </p>
    );
  if (detail === null) return <p className="text-sm text-ink-3">Загружаю проект…</p>;

  return (
    <div className="project-workspace flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <header className="project-heading">
        <div className="project-identity">
          <BackButton label={backLabel} onClick={onBack} />
          <div className="project-identity-line">
            <ProjectLogo name={detail.name} logo={detail.logo} size={51} />
            <div>
              <h1>{detail.name}</h1>
              <p>{detail.clientName}</p>
            </div>
          </div>
        </div>
        <div className="project-edit">
          <EditButton label="Изменить проект" onClick={() => setEditing(true)} />
        </div>
      </header>
      <nav className="project-nav" aria-label="Разделы проекта">
        {INNER_TABS.map((item) => (
          <button
            key={item.id}
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => {
              setTab(item.id);
              reload();
            }}
            className={`rounded px-3 py-1 text-xs ${
              tab === item.id
                ? 'bg-accent/15 font-medium text-accent'
                : 'text-ink-2 hover:bg-surface-2'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {(tab === 'overview' || tab === 'dashboard') && (
        <div className="project-period">
          <span>Период обзора</span>
          <PeriodToolbar control={control} compact allowAll />
        </div>
      )}
      {tab === 'overview' && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-auto">
          <section className="project-brief" aria-label="Условия проекта">
            <header>
              <h2>Условия проекта</h2>{' '}
              <label className="flex items-center gap-2 text-xs text-ink-2">
                Статус
                <select
                  aria-label="Статус проекта"
                  className="rounded-lg border border-line bg-surface px-2 py-2 text-sm text-ink"
                  value={statusOf(detail)}
                  onChange={(event) => {
                    const status = event.target.value as import('@shared/ipc-api').ProjectStatus;
                    if (
                      detail.fixedFeeMinor &&
                      (status === 'complete' || detail.completedAt !== null) &&
                      !window.confirm(
                        (status === 'complete' ? 'Начислить ' : 'Снять начисление ') +
                          formatMinor(detail.fixedFeeMinor, detail.currency) +
                          ' за проект? Платежи и выданные отчёты сохранятся.'
                      )
                    )
                      return;
                    void api()
                      .setProjectStatus(id, status)
                      .then(reload)
                      .catch(() => setProblem(true));
                  }}
                >
                  <option value="active">В работе</option>
                  <option value="paused">Отложен</option>
                  <option value="complete">Завершён</option>
                </select>
              </label>
            </header>
            <dl>
              <div>
                <dt>Сроки</dt>
                <dd>
                  {detail.startsOn ? humanDay(detail.startsOn) : 'Не задано'} ·{' '}
                  {detail.endsOn ? humanDay(detail.endsOn) : 'Без срока'}
                </dd>
                <ProjectAlerts project={detail} deadlineOnly />
              </div>
              <div>
                <dt>Способ расчета</dt>
                <dd>{BILLING_MODE_RU[detail.billingMode]}</dd>
              </div>
              {detail.billingMode !== 'fixed' && (
                <div>
                  <dt>
                    {detail.billingMode === 'mixed' ? 'Дополнительный час' : 'Часовая ставка'}
                  </dt>
                  <dd>
                    {detail.hourlyMinor === null
                      ? 'Не задана'
                      : formatMinor(detail.hourlyMinor, detail.currency) + '/ч'}{' '}
                    <button className={smallButton} onClick={() => setRateForm(true)}>
                      Сменить тариф
                    </button>
                  </dd>
                </div>
              )}
            </dl>
            {!!detail.tags.length && (
              <div className="mt-2 flex flex-wrap gap-1">
                {detail.tags.map((tag) => (
                  <TagBadge key={tag.id} tag={tag} />
                ))}
              </div>
            )}
            {detail.note && (
              <p className="mt-3 whitespace-pre-line text-sm text-ink-2">{detail.note}</p>
            )}
          </section>
          <section className="period-result" aria-label="Итог выбранного периода">
            <h2>За выбранный период</h2>
            <dl>
              <div>
                <dt>Учтено времени</dt>
                <dd>{formatMinutes(detail.minutes)}</dd>
              </div>
              <div>
                <dt>Начислено</dt>
                <dd>{formatTotals(detail.totals)}</dd>
              </div>
            </dl>
          </section>
          <Contract detail={detail} />
          <TaskTable detail={detail} onOpen={setTaskForm} />
          {detail.billingMode !== 'fixed' && (
            <RateHistory rows={history} currency={detail.currency} />
          )}
        </div>
      )}

      {tab === 'tasks' && <BoardPage lockedProjectId={id} lockedView="list" />}
      {tab === 'board' && <BoardPage lockedProjectId={id} />}
      {tab === 'plan' && <PlanPage lockedProjectId={id} />}
      {tab === 'money' && <FinancePage scope={{ clientId: null, projectId: id }} />}

      {tab === 'dashboard' && (
        <div className="grid min-h-0 flex-1 gap-4 overflow-auto lg:grid-cols-2">
          <section className="rounded-app border border-line bg-surface p-4">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
              Заработок по задачам
            </h2>
            {detail.totals.length === 0 && (
              <p className="text-sm text-ink-3">За этот период нет заработка.</p>
            )}
            {detail.totals.map((total) => (
              <Donut
                key={total.currency}
                slices={slices
                  .filter((s) => s.currency === total.currency)
                  .map((s) => ({
                    id: s.id,
                    label: s.label,
                    value: s.amountMinor,
                    hint: formatMinor(s.amountMinor, s.currency)
                  }))}
                total={formatMinor(total.amountMinor, total.currency)}
                caption={PERIOD_PRESET_RU[control.preset]}
              />
            ))}
          </section>

          <section className="rounded-app border border-line bg-surface p-4">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
              Время по задачам
            </h2>
            <Bars
              slices={detail.tasks
                .filter((t) => t.minutes > 0)
                .map((slice) => ({
                  id: slice.id,
                  label: slice.title,
                  value: slice.minutes,
                  hint: formatMinutes(slice.minutes)
                }))}
            />
          </section>

          <div className="lg:col-span-2">
            <Contract detail={detail} />
          </div>
        </div>
      )}

      {editing && (
        <ProjectForm
          clientId={detail.clientId}
          initial={detail}
          onRemoved={onBack}
          onClose={() => {
            setEditing(false);
            reload();
          }}
        />
      )}

      {rateForm && (
        <RateChangeDialog
          project={detail}
          today={today}
          onClose={() => {
            setRateForm(false);
            reload();
          }}
        />
      )}

      {taskForm !== undefined && (
        <TaskForm
          projectId={detail.id}
          initial={taskForm}
          onClose={() => {
            setTaskForm(undefined);
            reload();
          }}
        />
      )}
    </div>
  );
}

/**
 * История ставок проекта (БП1).
 *
 * Нужна ровно затем, чтобы через полгода было видно, почему сентябрьские
 * часы стоят иначе, чем октябрьские.
 */
function RateHistory({
  rows,
  currency
}: {
  rows: ProjectRateRow[];
  currency: string;
}): ReactElement | null {
  if (rows.length === 0) return null;

  return (
    <section className="rounded-app border border-line bg-surface">
      <header className="border-b border-line px-4 py-2 text-xs text-ink-3">история ставок</header>
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex items-baseline gap-3 border-b border-line px-4 py-2 text-sm last:border-b-0"
        >
          <span className="w-28 text-ink-2">с {row.effectiveFrom}</span>
          <span className="font-mono">{formatMinor(row.rateMinorPerHour, currency)}/ч</span>
          {row.note !== '' && <span className="text-xs text-ink-3">{row.note}</span>}
        </div>
      ))}
    </section>
  );
}

function TaskTable({
  detail,
  onOpen
}: {
  detail: ProjectDetail;
  onOpen: (task: ProjectDetail['tasks'][number] | null) => void;
}): ReactElement {
  const tasks = detail.tasks;
  return (
    <section className="rounded-app border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">Задачи проекта · {tasks.length}</h2>
        <button className="task-primary ml-auto" onClick={() => onOpen(null)}>
          Новая задача
        </button>
      </div>
      <header className="grid grid-cols-[2.5fr_1fr_1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-xs text-ink-3">
        <span>задача</span>
        <span>статус</span>
        <span className="text-right">оценка</span>
        <span className="text-right">факт</span>
        <span className="text-right">заработано</span>
      </header>

      {detail.tasks.length === 0 && (
        <p className="px-4 py-6 text-center text-sm text-ink-3">Задач пока нет.</p>
      )}

      {tasks.map((task) => {
        const over =
          task.estimateMinutes !== null &&
          task.estimateMinutes > 0 &&
          task.minutes > task.estimateMinutes;

        return (
          <button
            key={task.id}
            onClick={() => onOpen(task)}
            className="grid w-full grid-cols-[2.5fr_1fr_1fr_1fr_1fr] items-center gap-3 border-b border-line px-4 py-2 text-left last:border-b-0 hover:bg-surface-2"
          >
            <span className="min-w-0 text-sm">
              <span className="block truncate">
                <TagDots tags={task.tags} /> {task.title}
                <span className="block text-xs text-ink-3">
                  {taskPaymentNames[taskPayment(detail.billingMode, task)]}
                </span>
              </span>
              {task.fixedPriceMinor !== null && task.hasTimeCharges && (
                <span className="block text-xs text-warn">
                  Сохранены начисления за время. Цена задачи отдельно не добавляется.
                </span>
              )}
              {task.fixedPriceMinor !== null &&
                !task.hasTimeCharges &&
                task.status === 'done' &&
                task.completedAt === null && (
                  <span className="block text-xs text-warn">
                    Дата завершения неизвестна. Цена не включена в итог.
                  </span>
                )}
            </span>
            <span className="text-xs text-ink-2">
              {boardLane(detail.boards, task.boardId, laneKey(task)).name}
            </span>
            <span className="text-right font-mono text-sm text-ink-3">
              {task.estimateMinutes === null ? '—' : formatMinutes(task.estimateMinutes)}
            </span>
            <span className={`text-right font-mono text-sm ${over ? 'text-warn' : ''}`}>
              {task.minutes === 0 ? '—' : formatMinutes(task.minutes)}
            </span>
            <span className="text-right font-mono text-sm">{formatTotals(task.totals)}</span>
          </button>
        );
      })}
      <AddRow label="Новая задача" onClick={() => onOpen(null)} />
    </section>
  );
}

function BudgetBar({
  spent,
  budget,
  currency
}: {
  spent: number;
  budget: number;
  currency: string;
}): ReactElement {
  const share = budget === 0 ? 0 : spent / budget;
  const over = share >= 1;
  const level = budgetLevel(spent, budget);

  return (
    <div>
      <div className="mb-1 flex items-baseline gap-2 text-sm">
        <span className="font-mono">{formatMinor(spent, currency)}</span>
        <span className="text-ink-3">из {formatMinor(budget, currency)}</span>
        <span className={`ml-auto ${over ? 'text-danger' : 'text-ink-3'}`}>
          {Math.floor(share * 100)}%
          {level === 100
            ? share > 1
              ? ' · превышен'
              : ' · исчерпан'
            : level
              ? ` · достигнуто ${level}%`
              : ''}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded bg-surface-2">
        <div
          className={`h-full rounded ${over ? 'bg-danger' : level ? 'bg-amber-500' : 'bg-accent'}`}
          style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }}
        />
      </div>
    </div>
  );
}

function ProjectAlerts({
  project,
  deadlineOnly = false
}: {
  project: ProjectCard | ProjectDetail;
  deadlineOnly?: boolean;
}) {
  const today = useToday();
  const level = budgetLevel(project.earnedMinor, project.budgetMinor ?? 0);
  const deadline = projectDeadline(project.endsOn, today);
  return (
    <>
      {project.completedAt === null && deadline && (
        <span className={`block text-xs ${project.endsOn! < today ? 'text-danger' : 'text-ink-2'}`}>
          {deadline}
        </span>
      )}
      {!deadlineOnly && level > 0 && (
        <span className="block text-xs text-danger">
          {level === 100 ? 'Бюджет исчерпан' : `Достигнуто ${level}% бюджета`}
        </span>
      )}
    </>
  );
}

function Contract({ detail: p }: { detail: ProjectDetail }) {
  const money = (n: number) => formatMinor(n, p.currency);
  const balance = p.earnedMinor - p.paidMinor;
  const fee = p.fixedFeeMinor ?? 0;
  const metrics = [
    ...(p.billingMode === 'hourly'
      ? []
      : [[p.billingMode === 'fixed' ? 'По договору' : 'Базовая цена', money(fee)]]),
    ['Начислено', money(p.earnedMinor)],
    ['Получено', money(p.paidMinor)],
    [balance < 0 ? 'Аванс' : 'К получению', money(Math.abs(balance))]
  ];
  const efficiency = (minutes: number) => money(Math.round((fee * 60) / minutes)) + '/ч';
  return (
    <section className="contract-summary" aria-label="Расчёты за весь проект">
      <header>
        <h2>Расчеты с клиентом</h2>
        <span>За весь проект</span>
      </header>
      <dl className="contract-ledger">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-ink-2">{label}</dt>
            <dd className="mt-1 font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {fee > 0 && (
        <p className="mt-3 text-xs text-ink-2">
          {p.completedAt === null
            ? 'Стоимость проекта начислится при завершении.'
            : 'Стоимость проекта начислена при завершении.'}
          {p.billingMode === 'mixed' && ' Дополнительные работы учитываются отдельно.'}
        </p>
      )}
      {p.billingMode === 'fixed' && (
        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          {p.plannedMinutes !== null && (
            <span>
              По плану {formatMinutes(p.plannedMinutes)} · {efficiency(p.plannedMinutes)}
            </span>
          )}
          <span>
            Затрачено {formatMinutes(p.totalMinutes)}
            {p.totalMinutes > 0 && ' · ' + efficiency(p.totalMinutes) + ' по договору'}
          </span>
        </div>
      )}
      {p.budgetMinor !== null && p.billingMode !== 'fixed' && (
        <div className="project-budget">
          <h3>Бюджет проекта</h3>
          <BudgetBar spent={p.earnedMinor} budget={p.budgetMinor} currency={p.currency} />
          <p className="mt-2 text-xs text-ink-2">
            {balanceLabel(p.budgetMinor - p.earnedMinor)}
            {p.hourlyMinor && p.budgetMinor > p.earnedMinor
              ? ' · ' +
                formatMinutes(Math.floor(((p.budgetMinor - p.earnedMinor) * 60) / p.hourlyMinor)) +
                ' по текущей ставке'
              : ''}
          </p>
        </div>
      )}
    </section>
  );
  function balanceLabel(rest: number) {
    return rest < 0 ? 'Сверх бюджета ' + money(-rest) : 'Остаток бюджета ' + money(rest);
  }
}
