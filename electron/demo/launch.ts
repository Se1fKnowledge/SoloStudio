import { app } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const flag = '--solostudio-demo';
const directory = 'demo-profile';
// Решение принимается до открытия базы и не меняется в течение жизни процесса.
export const demoMode = process.argv.includes(flag);

export function isolateDemoProfile(): void {
  if (!demoMode) return;
  const root = app.getPath('userData');
  const profile = basename(root) === directory ? root : join(root, directory);
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}

let child: ChildProcess | undefined;
let opening: Promise<void> | undefined;

/** Новый главный процесс со своим профилем, календарём и состоянием экранов. */
export function openDemo(testReport?: string): Promise<void> {
  if (demoMode) throw new Error('Деморежим уже открыт');
  if (opening) return opening;
  if (child?.connected) {
    child.send('show-demo');
    return Promise.resolve();
  }
  const args = app.isPackaged ? [] : [app.getAppPath()];
  args.push(flag, '--user-data-dir=' + join(app.getPath('userData'), directory));
  if (app.commandLine.hasSwitch('no-sandbox')) args.push('--no-sandbox');
  if (app.commandLine.hasSwitch('disable-gpu')) args.push('--disable-gpu');
  if (testReport) args.push('--smoke-demo=' + testReport);
  const instance = spawn(process.execPath, args, {
    stdio: ['ignore', 'ignore', testReport ? 'inherit' : 'ignore', 'ipc']
  });
  child = instance;
  instance.unref();
  opening = new Promise<void>((resolve, reject) => {
    const failed = () => {
      clearTimeout(timeout);
      reject(new Error('Не удалось открыть деморежим. Попробуйте ещё раз.'));
    };
    const timeout = setTimeout(failed, 25000);
    instance.once('error', failed);
    instance.once('exit', () => {
      if (child === instance) child = undefined;
      failed();
    });
    instance.on('message', (message) => {
      if (message === 'demo-ready') {
        clearTimeout(timeout);
        resolve();
      }
    });
    instance.channel?.unref();
  }).finally(() => {
    opening = undefined;
  });
  return opening;
}
