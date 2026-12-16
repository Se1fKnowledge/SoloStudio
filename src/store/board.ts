import { createStore, useStore } from 'zustand';
import { useMemo } from 'react';
import { api } from '@/api';
import type { BoardCard, BoardFilter, TaskStatus } from '@shared/ipc-api';

/**
 * Состояние канбан-доски.
 *
 * Тот же порядок, что и у таймера: после каждой операции список
 * перечитывается из главного процесса. Доска не пересобирает у себя порядок
 * карточек — его считает служба, и расхождение здесь означало бы, что после
 * перезапуска карточки встанут иначе, чем их оставили.
 */
interface BoardStoreState {
  cards: BoardCard[];
  filter: BoardFilter;
  busy: boolean;
  error: string | null;

  load: () => Promise<void>;
  setFilter: (patch: Partial<BoardFilter>) => Promise<void>;
  move: (id: string, status: TaskStatus, index: number) => Promise<void>;
  setBillable: (id: string, isBillable: boolean) => Promise<void>;
  setTags: (id: string, tagIds: string[]) => Promise<void>;
  dismissError: () => void;
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}

// Проектная вкладка не меняет фильтры и результаты общей страницы.
function createBoard(projectId: string | null) {
  return createStore<BoardStoreState>((set, get) => {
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
      const cards = await api().board.list({
        projectId: get().filter.projectId,
        tagId: null,
        billableOnly: false
      });
      if (version === request) set({ cards });
    }

    return {
      cards: [],
      filter: { projectId, tagId: null, billableOnly: false },
      busy: false,
      error: null,

      load: () => guard(reload),

      setFilter: (patch) =>
        guard(async () => {
          set({ filter: { ...get().filter, ...patch } });
          if ('projectId' in patch) await reload();
        }),

      move: (id, status, index) =>
        guard(async () => {
          await api().board.move(id, status, index);
          await reload();
        }),

      setBillable: (id, isBillable) =>
        guard(async () => {
          await api().board.setBillable(id, isBillable);
          await reload();
        }),

      setTags: (id, tagIds) =>
        guard(async () => {
          await api().board.setTags(id, tagIds);
          await reload();
        }),

      dismissError: () => set({ error: null })
    };
  });
}
const globalBoard = createBoard(null);
export function useBoard(lockedProjectId?: string) {
  const store = useMemo(
    () => (lockedProjectId === undefined ? globalBoard : createBoard(lockedProjectId)),
    [lockedProjectId]
  );
  return useStore(store);
}
