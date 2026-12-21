import { BrowserWindow, powerMonitor } from 'electron';
import { IPC, type TimerEvent } from '../../src/shared/ipc-api';
import { timerStep } from '../../src/shared/timer-plan';
import { getSettings } from './settings';
import * as timer from './timer';

// Сроки считаются по часам, а не по числу вызовов. Проверяем их и при
// свёрнутом окне, отметку для восстановления пишем не чаще раза в 15 секунд.
const HEARTBEAT_MS = 15_000;
let ticker: NodeJS.Timeout | null = null;

function broadcast(event: TimerEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(IPC.timerEvent, event);
  }
}

/** Один переход за тик. Опоздавший тик не запускает пропущенные фазы задним числом. */
export function advanceTimer(idleSeconds?: number): TimerEvent | null {
  if (timer.isRecoveryPending()) return null;
  const active = timer.getActiveSession();
  if (!active) return null;
  const now = Date.now();
  const run = timer.getTimerRun(active);
  const settings = getSettings();
  const idle =
    active.pausedAt === null && settings.idlePauseMinutes > 0
      ? (idleSeconds ?? powerMonitor.getSystemIdleTime())
      : 0;
  const step = timerStep(active, run, settings, now, idle);
  if (!step) {
    if (now - (active.lastHeartbeatAt ?? active.startedAt) >= HEARTBEAT_MS) timer.heartbeat();
    return null;
  }
  switch (step.kind) {
    case 'finish': {
      const row = timer.stopTimer(step.at);
      return { type: 'timer-finished', minutes: row?.minutes ?? 0 };
    }
    case 'break':
      timer.pauseTimer('break', step.at, step.durationMinutes);
      return { type: 'break-start', durationMinutes: step.durationMinutes };
    case 'resume':
      timer.resumeTimer();
      return { type: 'break-end', resumed: true };
    case 'wait':
      timer.waitForResume(active.id);
      return { type: 'break-end', resumed: false };
    case 'idle':
      timer.pauseTimer('idle', step.at);
      return { type: 'idle-pause', idleMinutes: Math.round((now - step.at) / 60_000) };
  }
}

export function tick(idleSeconds?: number): void {
  const event = advanceTimer(idleSeconds);
  if (event) broadcast(event);
}

/** Ручная пауза — явное действие. Сроки фаз соблюдаем, системный простой здесь не применяем. */
export function pauseFromUser(): void {
  tick(0);
  if (timer.getActiveSession()) timer.pauseTimer('manual');
}

export function startScheduler(): void {
  if (ticker !== null) return;
  ticker = setInterval(tick, 1000);
  ticker.unref();
}

export function stopScheduler(): void {
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
}
