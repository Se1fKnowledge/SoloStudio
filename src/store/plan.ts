import { createStore, useStore } from 'zustand';
import { useMemo } from 'react';
import { api } from '@/api';
import { dayKey, startOfWeek } from '@shared/dates';
import type { AppSettings, PlanMove, PlanRow } from '@shared/ipc-api';

/**
 * Состояние таймлайна планирования.
 *
 * Как и на других экранах, после каждой операции список перечитывается из
 * главного процесса: интерфейс не пересобирает план у себя, иначе показанное
 * могло бы разойтись с тем, что лежит в базе.
 */
interface PlanStoreState {
  rows: PlanRow[];
  settings: AppSettings | null;
  /** Начало шкалы. В режиме полных недель это понедельник. */
  from: string;
  customLength: number | null;
  busy: boolean;
  error: string | null;

  load: () => Promise<void>;
  move: (input: PlanMove) => Promise<void>;
  setFrom: (from: string) => void;
  setCustomLength: (length: number | null) => void;
  setWeeks: (weeks: number) => Promise<void>;
  setPlan: (id: string, from: string | null, to: string | null) => Promise<void>;
  dismissError: () => void;
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}

/** Сколько недель показывать: настройка переживает перезапуск. */
export function weeksOf(settings: AppSettings | null): number {
  const value = settings?.planWeeks ?? 4;
  return [2, 4, 8].includes(value) ? value : 4;
}

// Проектная вкладка не меняет фильтры и результаты общей страницы.
function createPlan(projectId: string | null) {
  return createStore<PlanStoreState>((set, get) => {
    let request = 0;
    async function guard(action: () => Promise<void>): Promise<void> {
      set({ busy: true, error: null });
      try {
        await action();
      } catch (cause) {
        set({ error: message(cause) });
      } finally {
        set({ busy: false });
      }
    }

    async function reload(): Promise<void> {
      const version = ++request;
      const rows = await api().plan.list({ projectId, includeDone: true });
      if (version === request) set({ rows });
    }

    return {
      rows: [],
      settings: null,
      from: startOfWeek(dayKey(Date.now())),
      customLength: null,
      busy: false,
      error: null,

      load: () =>
        guard(async () => {
          const settings = await api().settings.get();
          if (get().settings?.timeZone !== settings.timeZone)
            set({ from: startOfWeek(dayKey(Date.now())), customLength: null });
          set({ settings });
          await reload();
        }),

      move: (input) =>
        guard(async () => {
          await api().plan.move(input);
          await reload();
        }),

      setFrom: (from) => set({ from }),
      setCustomLength: (customLength) => set({ customLength }),

      setWeeks: (weeks) =>
        guard(async () => {
          set({ settings: await api().settings.save({ planWeeks: weeks }) });
        }),

      setPlan: (id, from, to) =>
        guard(async () => {
          await api().plan.set(id, from, to);
          await reload();
        }),

      dismissError: () => set({ error: null })
    };
  });
}
const globalPlan = createPlan(null);
export function usePlan(lockedProjectId?: string) {
  const store = useMemo(
    () => (lockedProjectId === undefined ? globalPlan : createPlan(lockedProjectId)),
    [lockedProjectId]
  );
  return useStore(store);
}
