import { create } from 'zustand';
import { api } from '@/api';
import { playBreakEnd, playBreakStart } from '@/sound';
import {
  setTimeZone,
  addDays,
  dayKey,
  endOfDay,
  startOfDay,
  startOfWeek,
  weekDays
} from '@shared/dates';
import { formatMinutes } from '@shared/timer-math';
import { isStepMinutes, type StepMinutes } from '@shared/grid';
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
  /**
   * Отрезки показанной недели. Загружаются с запасом в сутки назад: отрезок,
   * начатый в воскресенье в 23:00, виден и в понедельничном столбце сетки.
   */
  sessions: SessionView[];
  settings: AppSettings | null;
  /** Какой день выбран: он же день по умолчанию в формах. */
  day: string;
  /** Первый день показанной недели, всегда понедельник. */
  weekStart: string;
  busy: boolean;
  error: string | null;
  /** Сообщение о перерыве или автопаузе — показывается полосой над сеткой. */
  notice: string | null;

  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  setDay: (day: string) => Promise<void>;
  setWeek: (weekStart: string) => Promise<void>;
  setStep: (step: StepMinutes) => Promise<void>;

  start: (input: StartTimerInput) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  discard: () => Promise<void>;
  resolveRecovery: (
    action: 'continue' | 'close' | 'discard',
    endedAt: number | null
  ) => Promise<void>;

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

/** Шаг сетки хранится в настройках: выбор должен пережить перезапуск. */
export function stepOf(settings: AppSettings | null): StepMinutes {
  const value = settings?.gridStepMinutes ?? 30;
  return isStepMinutes(value) ? value : 30;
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
    const week = weekDays(get().weekStart);
    const from = startOfDay(addDays(get().weekStart, -1));
    const to = endOfDay(week[6] ?? get().weekStart);

    const [timer, sessions] = await Promise.all([
      api().timer.state(),
      api().sessions.list(from, to)
    ]);
    set({ timer, sessions });
  }

  const today = dayKey(Date.now());

  return {
    timer: null,
    sessions: [],
    settings: null,
    day: today,
    weekStart: startOfWeek(today),
    busy: false,
    error: null,
    notice: null,

    bootstrap: () =>
      guard(async () => {
        const settings = await api().settings.get();
        const changed = get().settings?.timeZone !== settings.timeZone;
        setTimeZone(settings.timeZone);
        const day = dayKey(Date.now());
        set(changed ? { settings, day, weekStart: startOfWeek(day) } : { settings });
        await reload();

        // Подписка одна на всё время жизни окна: главный процесс сам сообщает
        // о начале перерыва, его конце и автопаузе по простою.
        unsubscribe?.();
        unsubscribe = api().onTimerEvent((event) => {
          if (event.type === 'timer-finished') {
            if (get().settings?.breakSound !== false) playBreakEnd();
            set({
              notice: 'Таймер завершён. В журнал добавлено ' + formatMinutes(event.minutes) + '.'
            });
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
            set({
              notice: event.resumed
                ? 'Перерыв закончился, таймер снова идёт.'
                : 'Перерыв завершён. Нажмите «Продолжить», когда вернётесь к работе.'
            });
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
        const weekStart = startOfWeek(day);
        // Перезагружаем, только если день увёл на другую неделю: внутри одной
        // недели все отрезки уже загружены.
        if (weekStart === get().weekStart) {
          set({ day });
          return;
        }
        set({ day, weekStart });
        await reload();
      }),

    setWeek: (weekStart) =>
      guard(async () => {
        const current = dayKey(Date.now());
        set({ weekStart, day: startOfWeek(current) === weekStart ? current : weekStart });
        await reload();
      }),

    setStep: (step) =>
      guard(async () => {
        set({ settings: await api().settings.save({ gridStepMinutes: step }) });
      }),

    start: (input) =>
      guard(async () => {
        const timer = await api().timer.start(input);
        set({ timer, notice: null });
        await reload();
      }),

    pause: () =>
      guard(async () => {
        const timer = await api().timer.pause();
        set(timer.active && !timer.active.autoPauseReason ? { timer, notice: null } : { timer });
      }),

    resume: () =>
      guard(async () => {
        set({ timer: await api().timer.resume(), notice: null });
      }),

    stop: () =>
      guard(async () => {
        set({ timer: await api().timer.stop(), notice: null });
        await reload();
      }),

    discard: () =>
      guard(async () => {
        set({ timer: await api().timer.discard(), notice: null });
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
        const settings = await api().settings.save(patch);
        if (settings.timeZone === get().settings?.timeZone) return set({ settings });
        setTimeZone(settings.timeZone);
        const day = dayKey(Date.now());
        set({ settings, day, weekStart: startOfWeek(day) });
        await reload();
      }),

    dismissError: () => set({ error: null }),
    dismissNotice: () => set({ notice: null })
  };
});
