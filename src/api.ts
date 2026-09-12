import type { SoloStudioApi } from '@shared/ipc-api';

/** Есть ли мост из preload. В обычном браузере его не будет. */
export function hasBridge(): boolean {
  return window.solostudio !== undefined;
}

/**
 * Доступ к главному процессу.
 *
 * Обращение к мосту собрано в одном месте, чтобы не проверять его наличие в
 * каждом компоненте: если preload не загрузился, интерфейс всё равно должен
 * показать внятное объяснение, а не упасть с «cannot read property of
 * undefined».
 */
export function api(): SoloStudioApi {
  const bridge = window.solostudio;
  if (!bridge) {
    throw new Error(
      'Мост preload не загрузился: window.solostudio отсутствует. ' +
        'Внутри Electron он появляется сам; в обычном браузере интерфейс работать не будет.'
    );
  }
  return bridge;
}
