import { useEffect, useState, type ReactElement } from 'react';
import { Icon } from '@shared/ui/Icon';
import { addDays, currentZone, dayKey, humanDay, startOfWeek, weekdayShort } from '@shared/dates';
import { timerDisplay } from '@shared/timer-plan';
import { useNow, useToday } from '@/clock';
import { useTimer } from './store/timer';
import { RecoveryDialog } from './features/timer/RecoveryDialog';
import { api, hasBridge } from '@/api';
import type { AppInfo } from '@shared/ipc-api';
import { applyTheme } from '@shared/themes';
import { HelpPage, GettingStarted } from './features/Help';
import { ArchivePage } from './features/catalog/Archive';
import { ClientsPage } from './features/clients/ClientsPage';
import { ProjectsPage } from './features/projects/ProjectsPage';
import { FinancePage } from './features/finance/FinancePage';
import { ReportsPage } from './features/reports/ReportsPage';
import { TasksPage } from './features/tasks/TasksPage';
import { TimerPage } from './features/timer/TimerPage';
import { PlanPage } from './features/plan/PlanPage';
import { DemoWorkspace, OpenDemo } from './features/demo/DemoWorkspace';
import { SettingsPanel } from './features/settings/SettingsPanel';

/**
 * SoloStudio 1.0 (M9): темы оформления и резервная копия поверх всего, что
 * было сделано раньше.
 *
 * Экраны: учёт времени, задачи (доской или списком), таймлайн планирования,
 * клиенты и проекты со своими сводками, деньги, отчёты клиенту, настройки.
 */
type Tab =
  | 'timer'
  | 'tasks'
  | 'plan'
  | 'clients'
  | 'projects'
  | 'finance'
  | 'reports'
  | 'archive'
  | 'help'
  | 'settings';

const TABS: { id: Tab; label: string }[] = [
  { id: 'timer', label: 'Время' },
  { id: 'tasks', label: 'Задачи' },
  { id: 'plan', label: 'План' },
  { id: 'clients', label: 'Клиенты' },
  { id: 'projects', label: 'Проекты' },
  { id: 'finance', label: 'Деньги' },
  { id: 'reports', label: 'Отчёты' },
  { id: 'archive', label: 'Архив' },
  { id: 'help', label: 'Помощь' },
  { id: 'settings', label: 'Настройки' }
];

export function App(): ReactElement {
  const bridgeMissing = !hasBridge();
  const [tab, setTab] = useState<Tab>('timer');
  const bootstrap = useTimer((store) => store.bootstrap);
  const zone = useTimer((store) => store.settings?.timeZone);
  const today = useToday();
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    if (bridgeMissing) return;
    const ready = bootstrap();
    // Выбранная тема (БП7). До ответа окно показывает системную — её задают
    // значения по умолчанию в theme.css, так что пустого кадра не бывает.
    api()
      .themes.current()
      .then((theme) => applyTheme(document.documentElement, theme))
      .catch(() => {
        // Без темы приложение работает в системной.
      });
    api()
      .getAppInfo()
      .then(async (data) => {
        setInfo(data);
        if (data.demo) {
          document.title = 'SoloStudio · Деморежим';
          setTab('tasks');
          // В начале недели текущая сетка ещё почти пуста.
          await ready;
          await useTimer.getState().setWeek(addDays(startOfWeek(dayKey(Date.now())), -7));
        }
      })
      .catch(() => {
        // Сведения о среде справочные: без них приложение работает.
      });
  }, [bridgeMissing, bootstrap]);

  if (bridgeMissing) {
    return (
      <main className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-4 p-10">
        <h1 className="text-2xl font-semibold tracking-tight">SoloStudio</h1>
        <p className="text-sm text-danger">
          Мост preload не загрузился — <code>window.solostudio</code> отсутствует, поэтому
          обращаться к базе данных неоткуда.
        </p>
        <p className="text-sm text-ink-2">
          Внутри Electron мост появляется сам. Если вы открыли эту страницу в обычном браузере, так
          и должно быть: запускайте приложение командой <code>npm run dev</code>.
        </p>
      </main>
    );
  }

  const workspace = (
    <div className="workspace">
      <aside className="sidebar">
        <div className="brand">
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="10" fill="var(--ss-accent)" />
            <path
              d="M22 9H13a4 4 0 0 0 0 8h6a3 3 0 0 1 0 6H10"
              stroke="var(--ss-accent-ink)"
              strokeWidth="3.3"
              strokeLinecap="round"
            />
            <circle cx="22" cy="13" r="1.5" fill="var(--ss-accent-ink)" />
          </svg>
          <span>SoloStudio</span>
        </div>
        <nav aria-label="Разделы">
          {TABS.map((item) => (
            <button
              key={item.id}
              title={item.label}
              aria-label={item.label}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              <Icon name={item.id} size={19} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        {info && !info.demo && <OpenDemo compact />}
        {info && <span className="version">SoloStudio · {info.appVersion}</span>}
      </aside>
      <main className="workspace-main">
        <header className="page-title">
          <h1>{TABS.find((item) => item.id === tab)?.label}</h1>
          {tab !== 'timer' && <ActiveClock onOpen={() => setTab('timer')} />}
          <div className="today">
            <Icon name="calendar" />
            {weekdayShort(today)}, {humanDay(today)}
          </div>
          <button
            className="zone-link"
            title="Настроить часовой пояс"
            onClick={() => setTab('settings')}
          >
            <Icon name="globe" />
            {zone === 'system' || !zone ? currentZone() : zone}
          </button>
        </header>
        {tab === 'timer' && info && !info.demo && <GettingStarted go={setTab} />}
        {tab === 'help' && <HelpPage go={setTab} demo={!!info?.demo} />}
        {tab === 'timer' && <TimerPage />}
        {tab === 'tasks' && <TasksPage />}
        {tab === 'plan' && <PlanPage />}
        {tab === 'clients' && <ClientsPage />}
        {tab === 'projects' && <ProjectsPage />}
        {tab === 'finance' && <FinancePage />}
        {tab === 'reports' && <ReportsPage />}
        {tab === 'archive' && <ArchivePage />}
        {tab === 'settings' && <SettingsPanel demo={info?.demo} />}
        <RecoveryDialog />
      </main>
    </div>
  );
  return info?.demo ? <DemoWorkspace onNavigate={setTab}>{workspace}</DemoWorkspace> : workspace;
}

function ActiveClock({ onOpen }: { onOpen: () => void }): ReactElement | null {
  const timer = useTimer((s) => s.timer);
  const notice = useTimer((s) => s.notice);
  const now = useNow();
  if (!timer?.active || !timer.run)
    return notice ? (
      <button className="active-clock" onClick={onOpen} title={notice}>
        <Icon name="timer" /> Таймер завершён
      </button>
    ) : null;
  const { active, run } = timer;
  const { label, clock } = timerDisplay(active, run, now);
  const paused = active.pausedAt !== null && run.breakEndsAt === null;
  return (
    <button
      className="active-clock"
      onClick={onOpen}
      data-paused={active.pausedAt !== null}
      title={active.taskTitle ?? active.projectName ?? 'Перейти к таймеру'}
    >
      <Icon name="timer" />
      {paused ? 'Пауза · ' : run.plan.mode === 'unlimited' && !run.breakEndsAt ? '' : label + ' · '}
      {clock}
    </button>
  );
}
