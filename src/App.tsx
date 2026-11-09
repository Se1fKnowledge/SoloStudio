import { useEffect, useState, type ReactElement } from 'react';
import { api, hasBridge } from '@/api';
import type { AppInfo } from '@shared/ipc-api';
import { applyTheme } from '@shared/themes';
import { ClientsPage } from './features/clients/ClientsPage';
import { ProjectsPage } from './features/projects/ProjectsPage';
import { FinancePage } from './features/finance/FinancePage';
import { ReportsPage } from './features/reports/ReportsPage';
import { TasksPage } from './features/tasks/TasksPage';
import { TimerPage } from './features/timer/TimerPage';
import { PlanPage } from './features/plan/PlanPage';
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
  | 'settings';

const TABS: { id: Tab; label: string }[] = [
  { id: 'timer', label: 'Время' },
  { id: 'tasks', label: 'Задачи' },
  { id: 'plan', label: 'План' },
  { id: 'clients', label: 'Клиенты' },
  { id: 'projects', label: 'Проекты' },
  { id: 'finance', label: 'Деньги' },
  { id: 'reports', label: 'Отчёты' },
  { id: 'settings', label: 'Настройки' }
];

export function App(): ReactElement {
  const bridgeMissing = !hasBridge();
  const [tab, setTab] = useState<Tab>('timer');
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    if (bridgeMissing) return;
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
      .then(setInfo)
      .catch(() => {
        // Сведения о среде справочные: без них приложение работает.
      });
  }, [bridgeMissing]);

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

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center gap-4">
        <h1 className="text-xl font-semibold tracking-tight">SoloStudio</h1>

        <nav className="flex gap-1 rounded-lg border border-line bg-surface p-1">
          {TABS.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`rounded px-3 py-1.5 text-sm ${
                tab === item.id ? 'bg-accent/15 font-medium text-accent' : 'text-ink-2 hover:bg-surface-2'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <span className="ml-auto text-xs text-ink-3">
          {info === null ? '' : `версия ${info.appVersion}`}
        </span>
      </header>

      {tab === 'timer' && <TimerPage />}
      {tab === 'tasks' && <TasksPage />}
      {tab === 'plan' && <PlanPage />}
      {tab === 'clients' && <ClientsPage />}
      {tab === 'projects' && <ProjectsPage />}
      {tab === 'finance' && <FinancePage />}
      {tab === 'reports' && <ReportsPage />}
      {tab === 'settings' && <SettingsPanel />}
    </div>
  );
}
