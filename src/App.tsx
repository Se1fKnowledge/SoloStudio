import { useEffect, useState, type ReactElement } from 'react';
import type { AppInfo } from './shared/ipc-api';

/**
 * Каркас M0: окно, React, Tailwind и проверка того, что мост из preload
 * работает. Функциональности из БТ1–БТ5 здесь пока нет — она приходит
 * начиная с M1.
 */
export function App(): ReactElement {
  const api = window.solostudio;
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Отсутствие моста — не событие, а свойство окружения, поэтому оно
  // вычисляется при отрисовке. Записывать это в состояние прямо в теле
  // эффекта нельзя: лишний проход отрисовки, и правило
  // react-hooks/set-state-in-effect справедливо на это ругается.
  const bridgeMissing = api === undefined;

  useEffect(() => {
    if (!api) return;
    api
      .getAppInfo()
      .then(setInfo)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      });
  }, [api]);

  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-6 p-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">SoloStudio</h1>
        <p className="mt-1 text-sm text-ink-2">
          Локальное рабочее пространство фрилансера. Каркас Milestone M0: окно, сборка и мост
          между интерфейсом и главным процессом.
        </p>
      </header>

      <section className="rounded-app border border-line bg-surface p-5">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
          Среда выполнения
        </h2>

        {bridgeMissing && (
          <p className="text-sm text-danger">
            Мост preload не загрузился — <code>window.solostudio</code> отсутствует. Проверьте,
            что preload собран в out/preload/index.js и путь к нему в electron/main.ts верный.
            В обычном браузере это сообщение ожидаемо: мост существует только внутри Electron.
          </p>
        )}

        {!bridgeMissing && error !== null && (
          <p className="text-sm text-danger">Главный процесс ответил ошибкой: {error}</p>
        )}

        {!bridgeMissing && error === null && info === null && (
          <p className="text-sm text-ink-3">Запрашиваю…</p>
        )}

        {info !== null && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <Row label="Версия приложения" value={info.appVersion} />
            <Row label="Electron" value={info.electron} />
            <Row label="Chromium" value={info.chrome} />
            <Row label="Node" value={info.node} />
            <Row label="Система" value={`${info.platform} · ${info.arch}`} />
            <Row label="Режим" value={info.packaged ? 'собранное приложение' : 'разработка'} />
            <Row label="Папка данных" value={info.userDataPath} />
          </dl>
        )}
      </section>

      <p className="text-xs text-ink-3">
        Данные хранятся локально и никуда не отправляются (БП6). База появится на M1.
      </p>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="break-all font-medium">{value}</dd>
    </>
  );
}
