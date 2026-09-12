/**
 * Единственный контракт между главным процессом и интерфейсом.
 *
 * Файл лежит в src/shared и импортируется обеими сторонами, поэтому здесь
 * не должно быть ни импортов Electron, ни типов Node: renderer собирается
 * с другим набором типов и споткнётся на них.
 */

/** Сведения о запущенном приложении — нужны для диагностики и раздела «О программе». */
export interface AppInfo {
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  /** false в режиме разработки, true в установленном приложении. */
  packaged: boolean;
  /** Папка, где приложение хранит базу данных пользователя. */
  userDataPath: string;
}

/** То, что доступно в renderer как window.solostudio. */
export interface SoloStudioApi {
  getAppInfo(): Promise<AppInfo>;
}

/** Имена каналов IPC. Строки задаются здесь один раз, чтобы не расходились. */
export const IPC = {
  appInfo: 'app:info'
} as const;
