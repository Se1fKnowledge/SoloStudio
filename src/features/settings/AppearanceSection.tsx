import { currentZone } from '@shared/dates';
import { useEffect, useState, type ReactElement } from 'react';
import { api } from '@/api';
import { plainButton, smallButton } from '@shared/ui/Field';
import { applyTheme } from '@shared/themes';
import type { AppInfo, BackupSummary, ResolvedTheme, ThemeInfo } from '@shared/ipc-api';

/** Подписи таблиц в сводке копии. Служебные таблицы связей не показываются. */
const TABLE_RU: Record<string, string> = {
  clients: 'клиентов',
  projects: 'проектов',
  tasks: 'задач',
  work_sessions: 'отрезков времени',
  expenses: 'расходов',
  payments: 'поступлений',
  reports: 'выданных отчётов',
  tags: 'тегов'
};

/**
 * Оформление (БП7).
 *
 * Список тем — встроенные плюс файлы из папки тем. Выбор применяется сразу,
 * без перезапуска: тема — это значения CSS-переменных. Файл темы
 * перечитывается при каждом выборе, поэтому правка в редакторе применяется
 * повторным нажатием на ту же тему.
 */
export function AppearanceSection(): ReactElement {
  const [list, setList] = useState<ThemeInfo[]>([]);
  const [current, setCurrent] = useState<ResolvedTheme | null>(null);
  const [error, setError] = useState<string | null>(null);

  function reload(): void {
    void Promise.all([api().themes.list(), api().themes.current()])
      .then(([themes, theme]) => {
        setList(themes);
        setCurrent(theme);
      })
      .catch((cause: unknown) => setError(message(cause)));
  }

  useEffect(reload, []);

  function choose(id: string): void {
    void api()
      .themes.choose(id)
      .then((theme) => {
        applyTheme(document.documentElement, theme);
        setCurrent(theme);
        setError(null);
        return api().themes.list();
      })
      .then(setList)
      .catch((cause: unknown) => setError(message(cause)));
  }

  return (
    <section className="mt-4 rounded-app border border-line bg-surface p-5">
      <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-3">Оформление</h2>
      <p className="mb-4 text-xs text-ink-3">
        Свою тему можно сделать файлом: создайте заготовку, поменяйте в ней цвета и выберите её
        здесь. Пересобирать приложение не нужно.
      </p>

      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        {list.map((theme) => (
          <button
            key={theme.id}
            onClick={() => choose(theme.id)}
            className={`rounded-lg border px-3 py-2 text-left text-sm ${
              current?.id === theme.id
                ? 'border-accent bg-accent/10 text-accent'
                : 'border-line hover:bg-surface-2'
            }`}
          >
            <div className="truncate">{theme.name}</div>
            <div className="truncate text-[11px] text-ink-3">
              {theme.kind === 'builtin' ? 'встроенная' : theme.id.slice('file:'.length)}
            </div>
            {theme.error !== null && (
              <div className="mt-0.5 text-[11px] text-warn">{theme.error}</div>
            )}
          </button>
        ))}
      </div>

      {current?.error != null && <p className="mb-3 text-xs text-warn">{current.error}</p>}
      {error !== null && <p className="mb-3 text-xs text-danger">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button
          className={plainButton}
          onClick={() =>
            void api()
              .themes.createTemplate(
                window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
              )
              .then(() => api().themes.openFolder())
              .then(reload)
              .catch((cause: unknown) => setError(message(cause)))
          }
        >
          Создать заготовку темы
        </button>
        <button className={plainButton} onClick={() => void api().themes.openFolder()}>
          Открыть папку тем
        </button>
        <button className={smallButton} onClick={reload}>
          обновить список
        </button>
      </div>
    </section>
  );
}

/**
 * Резервная копия и перенос данных (БТ5).
 *
 * Импорт — в два шага: сначала файл выбирается и проверяется, и человек
 * видит, что в нём (сколько клиентов, отрезков, отчётов и от какой даты), и
 * только потом подтверждает замену. Текущие данные перед заменой сами
 * копируются в папку backups — ошибку можно откатить.
 */
export function BackupSection(): ReactElement {
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, setPending] = useState<BackupSummary | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    api()
      .getAppInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function run(action: () => Promise<unknown>): void {
    setBusy(true);
    void action()
      .then(() => setError(null))
      .catch((cause: unknown) => setError(message(cause)))
      .finally(() => setBusy(false));
  }

  return (
    <section className="mt-4 rounded-app border border-line bg-surface p-5">
      <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-3">
        Резервная копия и перенос
      </h2>
      <p className="mb-4 text-xs text-ink-3">
        {info?.demo ? (
          'Здесь можно сохранить учебные данные и открыть их в другом сеансе деморежима. Рабочие копии доступны только в основном окне.'
        ) : (
          <>
            Копия — один JSON-файл со всеми данными: клиентами, задачами, учтённым временем,
            деньгами, отчётами и настройками. Положите его куда удобно — на флешку, в своё облако, в
            репозиторий — и загрузите на другом компьютере. Своих тем в копии нет: это файлы в папке
            тем.
          </>
        )}
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          className={plainButton}
          disabled={busy}
          onClick={() =>
            run(async () => {
              const path = await api().backup.export();
              if (path !== null) setSaved(path);
            })
          }
        >
          Сохранить копию
        </button>
        <button
          className={plainButton}
          disabled={busy}
          onClick={() =>
            run(async () => {
              setPending(await api().backup.pickImport());
            })
          }
        >
          Загрузить копию…
        </button>
      </div>

      {saved !== null && (
        <p className="mt-3 rounded-lg bg-ok/10 px-3 py-2 text-xs text-ok">
          Сохранено: <span className="break-all">{saved}</span>
          <button className="ml-1 underline" onClick={() => void api().reports.reveal(saved)}>
            показать в папке
          </button>
        </p>
      )}

      {pending !== null && (
        <div className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
          <p className="font-medium">
            Копия от{' '}
            {new Date(pending.exportedAt).toLocaleString('ru-RU', { timeZone: currentZone() })},
            версия {pending.appVersion}
          </p>
          <p className="mt-1 text-xs text-ink-2">
            {Object.entries(TABLE_RU)
              .map(([table, label]) => `${pending.counts[table] ?? 0} ${label}`)
              .join(', ')}
          </p>
          <p className="mt-2 text-xs text-ink-2">
            {info?.demo ? (
              'Загрузка заменит учебные данные в этом окне.'
            ) : (
              <>
                Загрузка <b>заменит все текущие данные</b> содержимым копии — не добавит к ним.
                Текущие данные перед этим сохранятся в папку backups рядом с базой. Приложение
                перезапустится.
              </>
            )}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              className="rounded-lg bg-warn px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                if (
                  !window.confirm(
                    info?.demo
                      ? 'Заменить учебные данные?'
                      : 'Заменить все данные содержимым копии?'
                  )
                )
                  return;
                run(() => api().backup.confirmImport());
              }}
            >
              Заменить данные
            </button>
            <button className={smallButton} onClick={() => setPending(null)}>
              отмена
            </button>
          </div>
        </div>
      )}

      {info !== null && !info.demo && (
        <p className="mt-4 text-[11px] text-ink-3">
          База данных: <span className="break-all font-mono">{info.databaseFile}</span>
        </p>
      )}

      {error !== null && <p className="mt-3 text-xs text-danger">{error}</p>}
    </section>
  );
}

function message(cause: unknown): string {
  if (cause instanceof Error) {
    const parts = cause.message.split('Error: ');
    return parts[parts.length - 1] ?? cause.message;
  }
  return String(cause);
}
