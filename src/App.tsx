import { useEffect, useState, type ReactElement } from 'react';
import { api, hasBridge } from '@/api';
import type { AppInfo } from '@shared/ipc-api';
import { CatalogPage } from './features/catalog/CatalogPage';

/**
 * Milestone M1: модель данных и CRUD.
 *
 * На экране — каталог клиентов, проектов и задач. Таймер, канбан, календарь
 * и финансовый дашборд приходят на M2–M7; сейчас проверяется, что данные
 * доходят до SQLite и возвращаются оттуда после перезапуска приложения.
 */
export function App(): ReactElement {
  const bridgeMissing = !hasBridge();
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    if (bridgeMissing) return;
    api()
      .getAppInfo()
      .then(setInfo)
      .catch(() => {
        // Сведения о среде — справочные: если они не пришли, каталог всё
        // равно должен работать, поэтому ошибку здесь не показываем.
      });
  }, [bridgeMissing]);

  if (bridgeMissing) {
    return (
      <main className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-4 p-10">
        <h1 className="text-2xl font-semibold tracking-tight">SoloStudio</h1>
        <p className="text-sm text-danger">
          Мост preload не загрузился — <code>window.solostudio</code> отсутствует, поэтому
          обращаться к базе данных неоткуда.
        </p>
        <p className="text-sm text-ink-2">
          Внутри Electron мост появляется сам. Если вы открыли эту страницу в обычном браузере,
          так и должно быть: запускайте приложение командой <code>npm run dev</code>.
        </p>
      </main>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex items-baseline gap-3">
        <h1 className="text-xl font-semibold tracking-tight">SoloStudio</h1>
        <span className="text-sm text-ink-3">клиенты, проекты и задачи</span>
        <span className="ml-auto text-xs text-ink-3">
          {info === null ? '' : `версия ${info.appVersion} · база: ${info.databaseFile}`}
        </span>
      </header>

      <CatalogPage />
    </div>
  );
}
