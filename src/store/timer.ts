import { create } from 'zustand';
import { api } from '@/api';
import { playBreakEnd, playBreakStart } from '@/sound';
import { dayKey, endOfDay, startOfDay } from '@shared/dates';
import type {
  AppSettings,
  SessionInput,
  SessionView,
  StartTimerInput,
  TimerState
} from '@shared/ipc-api';

/**
 * Состояние таймера в интерфейсе.
 *
 * Интерфейс ничего не досчитывает сам, кроме бегущих секунд на счётчике:
 * каждая операция возвращает полное состояние из главного процесса, и оно
 * просто складывается сюда. Иначе после автопаузы по простою картинка
 * разошлась бы с базой.
 */
interface TimerStoreState {
  timer: TimerState | null;
  sessions: SessionView[];
  settings: AppSettings | null;
  /** Какой день показан в списке отрезков. */
  day: string;
  busy: boolean;
  error: string | null;
  /** Сообщение о перерыве или автопаузе — показывается полосой над списком. */
  notice: string | null;

  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  setDay: (day: string) => Promise<void>;

  start: (input: StartTimerInput) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  discard: () => Promise<void>;
  resolveRecovery: (action: 'continue' | 'close' | 'discard', endedAt: number | null) => Promise<void>;

  saveSession: (id: string | null, input: SessionInput) => Promise<void>;
  removeSession: (id: string) => Promise<void>;
  confirmSessions: (ids: string[], confirmed: boolean) => Promise<void>;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;

  dismissError: () => void;
  dismissNotice: () => void;
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    // Electron добавляет префикс «Error invoking remote method '...': Error: ».
    // Человеку нужна только последняя часть.
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}

let unsubscribe: (() => void) | null = null;

export const useTimer = create<TimerStoreState>((set, get) => {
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
    const day = get().day;
    const [timer, sessions] = await Promise.all([
      api().timer.state(),
      api().sessions.list(startOfDay(day), endOfDay(day))
    ]);
    set({ timer, sessions });
  }

  return {
    timer: null,
    sessions: [],
    settings: null,
    day: dayKey(Date.now()),
    busy: false,
    error: null,
    notice: null,

    bootstrap: () =>
      guard(async () => {
        const settings = await api().settings.get();
        set({ settings });
        await reload();

        // Подписка одна на всё время жизни окна: главный процесс сам сообщает
        // о начале перерыва, его конце и автопаузе по простою.
        unsubscribe?.();
        unsubscribe = api().onTimerEvent((event) => {
          if (event.type === 'changed') {
            void get().refresh();
            return;
          }
          if (event.type === 'break-start') {
            if (get().settings?.breakSound !== false) playBreakStart();
            set({ notice: `Перерыв на ${event.durationMinutes} мин. Таймер поставлен на паузу.` });
            void get().refresh();
            return;
          }
          if (event.type === 'break-end') {
            if (get().settings?.breakSound !== false) playBreakEnd();
            set({ notice: 'Перерыв закончился, таймер снова идёт.' });
            void get().refresh();
            return;
          }
          set({
            notice:
              `Похоже, вас не было ${event.idleMinutes} мин — таймер на паузе, ` +
              'и это время не учтено.'
          });
          void get().refresh();
        });
      }),

    refresh: () => guard(reload),

    setDay: (day) =>
      guard(async () => {
        set({ day });
        await reload();
      }),

    start: (input) =>
      guard(async () => {
        const timer = await api().timer.start(input);
        set({ timer, notice: null });
        await reload();
      }),

    pause: () =>
      guard(async () => {
        set({ timer: await api().timer.pause() });
      }),

    resume: () =>
      guard(async () => {
        set({ timer: await api().timer.resume(), notice: null });
      }),

    stop: () =>
      guard(async () => {
        set({ timer: await api().timer.stop() });
        await reload();
      }),

    discard: () =>
      guard(async () => {
        set({ timer: await api().timer.discard() });
        await reload();
      }),

    resolveRecovery: (action, endedAt) =>
      guard(async () => {
        set({ timer: await api().timer.resolveRecovery(action, endedAt) });
        await reload();
      }),

    saveSession: (id, input) =>
      guard(async () => {
        if (id === null) await api().sessions.createManual(input);
        else await api().sessions.update(id, input);
        await reload();
      }),

    removeSession: (id) =>
      guard(async () => {
        await api().sessions.remove(id);
        await reload();
      }),

    confirmSessions: (ids, confirmed) =>
      guard(async () => {
        await api().sessions.confirm(ids, confirmed);
        await reload();
      }),

    saveSettings: (patch) =>
      guard(async () => {
        set({ settings: await api().settings.save(patch) });
      }),

    dismissError: () => set({ error: null }),
    dismissNotice: () => set({ notice: null })
  };
});
