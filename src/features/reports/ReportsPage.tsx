import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { useToday } from '@/clock';
import { formatMinor } from '@shared/money';
import { formatMinutes } from '@shared/timer-math';
import { humanDay } from '@shared/dates';
import { PERIOD_PRESETS, PERIOD_PRESET_RU, type PeriodPreset } from '@shared/periods';
import { usePeriodFilter } from '../../store/periodFilter';
import { plainButton, primaryButton, smallButton } from '@shared/ui/Field';
import { createScreenState } from '../../store/screenState';
import type {
  ProjectPickerRow,
  ReportDocument,
  ReportFormat,
  ReportListRow,
  ReportSource,
  ReportTotal
} from '@shared/ipc-api';

const FORMAT_RU: Record<ReportFormat, string> = { pdf: 'PDF', csv: 'CSV', xlsx: 'Excel' };
const useHideRevoked = createScreenState(false);
const useReportProject = createScreenState<string | null>(null);
const useNonBillable = createScreenState(false);

/**
 * Отчёты клиенту (БТ4).
 *
 * Слева — документ ровно в том виде, в каком он уйдёт клиенту: это тот же
 * HTML, из которого печатается PDF. Справа — итоги, выдача и выгрузка, ниже
 * — выданные отчёты проекта.
 *
 * Черновик ничего не меняет в базе и пересобирается при любой смене
 * проекта или периода. Выдача замораживает вошедшую в документ работу:
 * её нельзя править, удалять и пересчитывать, пока отчёт не отозван.
 */
export function ReportsPage(): ReactElement {
  const today = useToday();
  const [projects, setProjects] = useState<ProjectPickerRow[]>([]);
  const [selectedProject, setProjectId] = useReportProject();
  const projectId =
    projects.find((project) => project.id === selectedProject)?.id ?? projects[0]?.id ?? null;
  const { preset, range, choose: selectPeriod, setRange } = usePeriodFilter('reports', today);
  const [includeNonBillable, setIncludeNonBillable] = useNonBillable();
  /** null — черновик; иначе открыт выданный отчёт. */
  const [openReportId, setOpenReportId] = useState<string | null>(null);

  const [preview, setPreview] = useState<{
    source: ReportSource;
    revision: number;
    doc: ReportDocument;
    html: string;
  } | null>(null);
  const [issued, setIssued] = useState<ReportListRow[]>([]);
  const [hideRevoked, setHideRevoked] = useHideRevoked(projectId ?? 'global');
  const projectReports = issued.filter((row) => row.projectId === projectId);
  const visibleReports = projectReports.filter((row) => !hideRevoked || row.revokedAt === null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    api()
      .projects.listAll()
      .then(setProjects)
      .catch((cause: unknown) => setError(message(cause)));
  }, []);

  const source = useMemo<ReportSource | null>(() => {
    if (openReportId !== null) return { kind: 'issued', reportId: openReportId };
    if (projectId === null) return null;
    return { kind: 'draft', request: { projectId, range, includeNonBillable } };
  }, [openReportId, projectId, range, includeNonBillable]);

  useEffect(() => {
    if (source === null) return;
    let cancelled = false;
    const load =
      source.kind === 'draft'
        ? api().reports.build(source.request)
        : api().reports.get(source.reportId);
    void Promise.all([load, api().reports.html(source)])
      .then(([doc, markup]) => {
        if (cancelled) return;
        setPreview({ source, revision, doc, html: markup });
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(message(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  useEffect(() => {
    if (projectId === null) return;
    let active = true;
    api()
      .reports.list(projectId)
      .then((rows) => {
        if (active) setIssued(rows);
      })
      .catch((cause: unknown) => {
        if (active) setError(message(cause));
      });
    return () => {
      active = false;
    };
  }, [projectId, revision]);

  // Старый документ не должен оставаться доступным после смены проекта или периода.
  const current = preview?.source === source && preview.revision === revision ? preview : null;
  const document = current?.doc ?? null;

  function choose(value: PeriodPreset): void {
    selectPeriod(value);
    setOpenReportId(null);
  }

  function run(action: () => Promise<unknown>): void {
    setBusy(true);
    void action()
      .then(() => setError(null))
      .catch((cause: unknown) => setError(message(cause)))
      .finally(() => setBusy(false));
  }

  function issue(): void {
    if (source === null || source.kind !== 'draft' || document === null) return;
    const count = document.tasks.reduce((sum, task) => sum + task.works.length, 0);
    const confirmed = window.confirm(
      `Выдать отчёт клиенту?\n\n` +
        `Вошедшие в него ${count} ${plural(count, 'отрезок', 'отрезка', 'отрезков')} времени станут ` +
        'неизменяемыми: их нельзя будет править, удалять и пересчитывать по новому тарифу, ' +
        'пока отчёт не отозван.'
    );
    if (!confirmed) return;
    run(async () => {
      const result = await api().reports.issue(source.request);
      setOpenReportId(result.reportId);
      setSaved(null);
      setRevision((value) => value + 1);
    });
  }

  function revoke(row: ReportListRow): void {
    const confirmed = window.confirm(
      `Отозвать отчёт № ${row.number}?\n\n` +
        'Его работа вернётся в учёт: её снова можно будет править и выставить новым отчётом. ' +
        'Сам отчёт останется в списке с пометкой «отозван», номер повторно не используется.'
    );
    if (!confirmed) return;
    run(async () => {
      await api().reports.revoke(row.id);
      setRevision((value) => value + 1);
    });
  }

  function exportAs(format: ReportFormat): void {
    if (source === null) return;
    run(async () => {
      const path = await api().reports.export(source, format);
      if (path !== null) setSaved(path);
    });
  }

  const isDraft = openReportId === null;
  const workCount = document?.tasks.reduce((sum, task) => sum + task.works.length, 0) ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Проект"
          className="max-w-xs rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
          value={projectId ?? ''}
          onChange={(event) => {
            setProjectId(event.target.value === '' ? null : event.target.value);
            setOpenReportId(null);
            setSaved(null);
          }}
        >
          {projects.length === 0 && <option value="">проектов нет</option>}
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} · {project.clientName}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
          {PERIOD_PRESETS.map((value) => (
            <button
              key={value}
              onClick={() => choose(value)}
              className={`rounded px-2.5 py-1 text-xs ${
                preset === value && isDraft
                  ? 'bg-accent/15 font-medium text-accent'
                  : 'text-ink-2 hover:bg-surface-2'
              }`}
            >
              {PERIOD_PRESET_RU[value]}
            </button>
          ))}
        </div>

        {preset === 'custom' && isDraft && (
          <div className="flex items-center gap-2 text-sm">
            <input
              type="date"
              aria-label="Начало периода"
              className="rounded-lg border border-line bg-surface px-2 py-1.5"
              value={range.from}
              onChange={(event) => setRange({ ...range, from: event.target.value })}
            />
            <span className="text-ink-3">—</span>
            <input
              type="date"
              aria-label="Конец периода"
              className="rounded-lg border border-line bg-surface px-2 py-1.5"
              value={range.to}
              onChange={(event) => setRange({ ...range, to: event.target.value })}
            />
          </div>
        )}

        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input
            type="checkbox"
            checked={includeNonBillable}
            disabled={!isDraft}
            onChange={(event) => setIncludeNonBillable(event.target.checked)}
          />
          показывать неоплачиваемое
        </label>
      </div>

      {error !== null && <p className="text-sm text-danger">{error}</p>}

      <div className="report-layout grid min-h-0 flex-1 gap-4">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-app border border-line bg-white">
          {projects.length === 0 ? (
            <p className="m-auto max-w-sm p-6 text-center text-sm text-neutral-500">
              Отчёт строится по проекту. Заведите клиента и проект на вкладке «Проекты», учтите
              время — и здесь появится документ.
            </p>
          ) : current === null ? (
            <p className="m-auto p-5 text-sm text-neutral-500">
              {error ? 'Проверьте параметры отчёта' : 'Готовим отчёт…'}
            </p>
          ) : (
            <iframe
              title="Предпросмотр отчёта"
              // Пустой sandbox запрещает документу всё, включая скрипты: это
              // бумага для чтения, ей нечего исполнять.
              sandbox=""
              srcDoc={current.html}
              className="h-full min-h-0 w-full flex-1"
            />
          )}
        </section>

        <aside className="flex min-h-0 flex-col gap-4 overflow-auto">
          <section className="rounded-app border border-line bg-surface p-4">
            <div className="text-[11px] uppercase tracking-wider text-ink-3">
              {document === null
                ? 'отчёт'
                : document.number === null
                  ? 'черновик'
                  : document.revokedAt !== null
                    ? `отчёт № ${document.number} · отозван`
                    : `отчёт № ${document.number} · выдан`}
            </div>
            {document !== null && (
              <>
                <div className="mt-1 text-sm text-ink-2">
                  {humanDay(document.from)} — {humanDay(document.to)}
                </div>
                <div className="mt-3 font-mono text-xl">{totalsText(document.totals)}</div>
                <div className="mt-0.5 text-xs text-ink-3">
                  {formatMinutes(document.minutes)} · {workCount}{' '}
                  {plural(workCount, 'работа', 'работы', 'работ')} в {document.tasks.length}{' '}
                  {plural(document.tasks.length, 'задаче', 'задачах', 'задачах')}
                </div>

                {isDraft && document.excluded.count > 0 && (
                  <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">
                    {document.excluded.count}{' '}
                    {plural(document.excluded.count, 'отрезок', 'отрезка', 'отрезков')} (
                    {formatMinutes(document.excluded.minutes)}) уже{' '}
                    {document.excluded.reportNumbers.length > 0
                      ? `выставлены в отчёте № ${document.excluded.reportNumbers.join(', ')}`
                      : 'выставлены раньше'}{' '}
                    и в этот не входят.
                  </p>
                )}
                {isDraft && document.hasActiveSession && (
                  <p className="mt-3 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">
                    По проекту идёт таймер. Незакрытый отрезок в отчёт не попадает — остановите
                    таймер, если он должен войти.
                  </p>
                )}
              </>
            )}

            <div className="mt-4 flex flex-col gap-2">
              {isDraft ? (
                <button
                  className={primaryButton}
                  disabled={busy || workCount === 0}
                  onClick={issue}
                  title="Работа из отчёта будет заморожена"
                >
                  Выдать клиенту
                </button>
              ) : (
                <button className={plainButton} onClick={() => setOpenReportId(null)}>
                  ← к черновику
                </button>
              )}

              <div className="grid grid-cols-3 gap-2">
                {(['pdf', 'xlsx', 'csv'] as const).map((format) => (
                  <button
                    key={format}
                    className={plainButton}
                    disabled={busy || document === null}
                    onClick={() => exportAs(format)}
                  >
                    {FORMAT_RU[format]}
                  </button>
                ))}
              </div>

              {isDraft && (
                <p className="text-[11px] text-ink-3">
                  Черновик можно выгружать сколько угодно — база от этого не меняется.
                </p>
              )}

              {saved !== null && (
                <div className="rounded-lg bg-ok/10 px-3 py-2 text-xs text-ok">
                  Сохранено: <span className="break-all">{saved}</span>
                  <button
                    className="ml-1 underline"
                    onClick={() => void api().reports.reveal(saved)}
                  >
                    показать в папке
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="rounded-app border border-line bg-surface">
            <h2 className="border-b border-line px-4 py-2 text-xs font-semibold uppercase tracking-wider text-ink-3">
              Выданные отчёты
            </h2>
            {(hideRevoked || projectReports.some((row) => row.revokedAt !== null)) && (
              <div className="task-filters border-b border-line px-3 py-2">
                <label>
                  <input
                    type="checkbox"
                    checked={hideRevoked}
                    onChange={(event) => setHideRevoked(event.target.checked)}
                  />
                  скрыть отозванные
                </label>
                {hideRevoked && (
                  <button className="text-accent" onClick={() => setHideRevoked(false)}>
                    Сбросить
                  </button>
                )}
              </div>
            )}
            {projectReports.length === 0 && (
              <p className="px-4 py-5 text-center text-xs text-ink-3">
                По этому проекту отчётов ещё не выдавали.
              </p>
            )}
            {projectReports.length > 0 && !visibleReports.length && (
              <p className="px-4 py-5 text-center text-xs text-ink-3">
                Все отчёты проекта отозваны.
              </p>
            )}
            {visibleReports.map((row) => (
              <div
                key={row.id}
                className={`flex items-center gap-2 border-b border-line px-4 py-2 text-sm last:border-b-0 ${
                  openReportId === row.id ? 'bg-accent/10' : ''
                }`}
              >
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    setOpenReportId(row.id);
                    setSaved(null);
                  }}
                >
                  <div className={row.revokedAt !== null ? 'text-ink-3 line-through' : ''}>
                    № {row.number} · {humanDay(row.from)} — {humanDay(row.to)}
                  </div>
                  <div className="text-xs text-ink-3">
                    {totalsText(row.totals)} · {formatMinutes(row.minutes)}
                    {row.revokedAt !== null && ' · отозван'}
                  </div>
                </button>
                {row.revokedAt === null && (
                  <button className={smallButton} disabled={busy} onClick={() => revoke(row)}>
                    отозвать
                  </button>
                )}
              </div>
            ))}
          </section>
        </aside>
      </div>
    </div>
  );
}

function totalsText(totals: ReportTotal[]): string {
  if (totals.length === 0) return formatMinor(0);
  return totals.map((row) => formatMinor(row.amountMinor, row.currency)).join(' + ');
}

/** Русское множественное число: 1 отрезок, 2 отрезка, 5 отрезков. */
function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}
