import { BrowserWindow, powerMonitor } from 'electron';
import { IPC, type TimerEvent } from '../../src/shared/ipc-api';
import { isBreakDue, shouldAutoPauseOnIdle } from '../../src/shared/timer-math';
import { getSettings } from './settings';
import * as timer from './timer';

/**
 * Фоновая часть таймера: отметки «сессия жива», определение бездействия и
 * перерывы.
 *
 * Живёт в главном процессе, а не в интерфейсе, по трём причинам. Окно может
 * быть свёрнуто, и тогда браузерные таймеры замедляются. Простой системы
 * виден только из главного процесса, через powerMonitor. И самое важное:
 * отметка о том, что сессия жива, обязана ставиться независимо от состояния
 * интерфейса — от неё зависит восстановление после аварийного завершения
 * (БП5).
 */

/**
 * Шаг опроса. Пятнадцать секунд — компромисс: чаще нет смысла, потому что
 * время учитывается с точностью до минуты, а реже означало бы, что при
 * аварийном завершении теряется больше отработанного времени.
 */
const TICK_MS = 15_000;

let ticker: NodeJS.Timeout | null = null;
/** Сколько отработано с последнего перерыва. В памяти: сбрасывается при запуске. */
let workedSinceBreakMs = 0;
/** Когда закончится идущий перерыв. null — перерыва нет. */
let breakEndsAt: number | null = null;

export function getBreakEndsAt(): number | null {
  return breakEndsAt;
}

/** Счётчик до перерыва сбрасывается, когда человек сам управляет таймером. */
export function resetBreakCounter(): void {
  workedSinceBreakMs = 0;
  breakEndsAt = null;
}

function broadcast(event: TimerEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IPC.timerEvent, event);
  }
}

function tick(): void {
  // Пока пользователь не решил, что делать с найденной незакрытой сессией,
  // фон её не трогает: иначе решение принималось бы за него.
  if (timer.isRecoveryPending()) return;

  const active = timer.getActiveSession();
  const appSettings = getSettings();

  if (breakEndsAt !== null && Date.now() >= breakEndsAt) {
    breakEndsAt = null;
    workedSinceBreakMs = 0;
    if (active !== null && active.autoPauseReason === 'break') {
      timer.resumeTimer();
    }
    broadcast({ type: 'break-end' });
    broadcast({ type: 'changed' });
    return;
  }

  if (active === null) {
    workedSinceBreakMs = 0;
    return;
  }

  const state = { running: active.endedAt === null, paused: active.pausedAt !== null };

  timer.heartbeat();
  if (!state.paused) workedSinceBreakMs += TICK_MS;

  const idleSeconds = powerMonitor.getSystemIdleTime();
  if (shouldAutoPauseOnIdle(idleSeconds, appSettings.idlePauseMinutes, state)) {
    // Момент паузы отодвигается назад на всю длительность простоя: время,
    // проведённое вне компьютера, не должно попасть в счёт (БТ2.6).
    timer.pauseTimer('idle', Date.now() - idleSeconds * 1000);
    workedSinceBreakMs = Math.max(0, workedSinceBreakMs - idleSeconds * 1000);
    broadcast({ type: 'idle-pause', idleMinutes: Math.round(idleSeconds / 60) });
    broadcast({ type: 'changed' });
    return;
  }

  if (isBreakDue(workedSinceBreakMs, appSettings.breakEveryMinutes, state)) {
    timer.pauseTimer('break');
    breakEndsAt = Date.now() + appSettings.breakDurationMinutes * 60_000;
    broadcast({ type: 'break-start', durationMinutes: appSettings.breakDurationMinutes });
    broadcast({ type: 'changed' });
  }
}

export function startScheduler(): void {
  if (ticker !== null) return;
  ticker = setInterval(tick, TICK_MS);
  // unref, чтобы таймер не удерживал процесс при выходе.
  ticker.unref();
}

export function stopScheduler(): void {
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
}
