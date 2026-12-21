import type { AppSettings, PomodoroPlan, TimerPlan, TimerRun } from './ipc-api';
import {
  elapsedMs,
  formatElapsed,
  isBreakDue,
  shouldAutoPauseOnIdle,
  type TimerSpan
} from './timer-math';

const minute = 60_000;
type Schedule = Pick<
  AppSettings,
  'idlePauseMinutes' | 'breakEveryMinutes' | 'breakDurationMinutes'
>;

export const defaultPomodoro: PomodoroPlan = {
  mode: 'pomodoro',
  focusMinutes: 25,
  shortMinutes: 5,
  longMinutes: 15,
  longEvery: 4,
  cycles: 4,
  autoResume: false
};

export function timerPlanError(plan: TimerPlan): string | null {
  const valid = (value: number) => Number.isSafeInteger(value) && value > 0;
  if (plan?.mode === 'unlimited') return null;
  if (plan?.mode === 'countdown') {
    return valid(plan.minutes) && Number.isSafeInteger(plan.minutes * minute)
      ? null
      : 'Укажите длительность в целых минутах, минимум одну.';
  }
  if (plan?.mode !== 'pomodoro') return 'Выберите режим таймера.';
  if (
    ![plan.focusMinutes, plan.shortMinutes, plan.longMinutes, plan.longEvery, plan.cycles].every(
      valid
    )
  )
    return 'Длительности и число интервалов должны быть целыми числами от 1.';
  if (plan.shortMinutes > plan.longMinutes) return 'Длинный перерыв не может быть короче обычного.';
  if (typeof plan.autoResume !== 'boolean') return 'Укажите, как продолжать работу после перерыва.';
  const { work, rest } = pomodoroTotals(plan);
  if (
    !Number.isSafeInteger((work + rest) * minute) ||
    !Number.isSafeInteger(plan.longMinutes * minute)
  )
    return 'Слишком большая длительность таймера.';
  return null;
}

export function pomodoroTotals(plan: PomodoroPlan) {
  // После последнего интервала таймер завершается сразу.
  const breaks = plan.cycles - 1;
  const long = Math.floor(breaks / plan.longEvery);
  return {
    work: plan.cycles * plan.focusMinutes,
    rest: (breaks - long) * plan.shortMinutes + long * plan.longMinutes
  };
}

export function newTimerRun(plan: TimerPlan): TimerRun {
  return { plan, completed: 0, lastBreakMs: 0, breakEndsAt: null, resumedAt: null };
}

/** Сколько работы разрешено учесть до следующей границы этого запуска. */
export function workLimit(run: TimerRun): number | null {
  const { plan } = run;
  if (plan.mode === 'countdown') return plan.minutes * minute;
  if (plan.mode === 'pomodoro') return (run.completed + 1) * plan.focusMinutes * minute;
  return null;
}

export function restMinutes(plan: PomodoroPlan, completed: number): number {
  return completed % plan.longEvery === 0 ? plan.longMinutes : plan.shortMinutes;
}

export type TimerStep =
  | { kind: 'finish'; at: number }
  | { kind: 'break'; at: number; durationMinutes: number }
  | { kind: 'resume' | 'wait' }
  | { kind: 'idle'; at: number };

/** Решения по абсолютному времени. Задержка фонового тика не добавляет оплаченных секунд. */
export function timerStep(
  span: TimerSpan,
  run: TimerRun,
  settings: Schedule,
  now: number,
  idleSeconds: number
): TimerStep | null {
  if (span.endedAt !== null) return null;
  const { plan } = run;
  if (span.pausedAt !== null) {
    if (run.breakEndsAt === null || now < run.breakEndsAt) return null;
    return { kind: plan.mode === 'pomodoro' && !plan.autoResume ? 'wait' : 'resume' };
  }

  const running = { running: true, paused: false };
  const worked = elapsedMs(span, now);
  const limit = workLimit(run);
  let next: TimerStep | null = null;
  if (limit !== null && worked >= limit) {
    const at = span.startedAt + span.pausedMs + limit;
    next =
      plan.mode === 'pomodoro' && run.completed + 1 < plan.cycles
        ? { kind: 'break', at, durationMinutes: restMinutes(plan, run.completed + 1) }
        : { kind: 'finish', at };
  }
  // Обычное расписание приложения не вклинивается между фазами Pomodoro.
  if (
    plan.mode !== 'pomodoro' &&
    settings.breakDurationMinutes > 0 &&
    isBreakDue(worked - run.lastBreakMs, settings.breakEveryMinutes, running)
  ) {
    const due = run.lastBreakMs + settings.breakEveryMinutes * minute;
    if (limit === null || due < limit) {
      next = {
        kind: 'break',
        at: span.startedAt + span.pausedMs + due,
        durationMinutes: settings.breakDurationMinutes
      };
    }
  }
  if (shouldAutoPauseOnIdle(idleSeconds, settings.idlePauseMinutes, running)) {
    // Бездействие до последнего продолжения уже исключено из работы.
    const at = Math.max(run.resumedAt ?? span.startedAt, now - idleSeconds * 1000);
    if (!next || at < next.at) return { kind: 'idle', at };
  }
  return next;
}

/** Счётчик в окне и в заголовке остальных вкладок использует одни и те же границы. */
export function timerDisplay(span: TimerSpan, run: TimerRun, now: number) {
  const { plan } = run;
  const worked = elapsedMs(span, now);
  const limit = workLimit(run);
  if (run.breakEndsAt !== null && span.pausedAt !== null) {
    const long = plan.mode === 'pomodoro' && run.completed % plan.longEvery === 0;
    return {
      label: long ? 'Длинный перерыв' : 'Перерыв',
      clock: formatElapsed(Math.ceil((run.breakEndsAt - now) / 1000) * 1000),
      progress: Math.max(
        0,
        Math.min(1, (now - span.pausedAt) / Math.max(1, run.breakEndsAt - span.pausedAt))
      )
    };
  }
  const start = plan.mode === 'pomodoro' ? run.lastBreakMs : 0;
  return {
    label:
      plan.mode === 'pomodoro'
        ? 'Фокус ' + (run.completed + 1) + ' из ' + plan.cycles
        : plan.mode === 'countdown'
          ? 'Осталось'
          : 'Без ограничения',
    clock: formatElapsed(limit === null ? worked : Math.ceil((limit - worked) / 1000) * 1000),
    progress: limit === null ? null : Math.max(0, Math.min(1, (worked - start) / (limit - start)))
  };
}
