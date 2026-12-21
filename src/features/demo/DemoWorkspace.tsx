import { useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { api } from '@/api';
import { useToday } from '@/clock';
import { PeriodDefaults } from '@/store/periodFilter';
import { addDays } from '@shared/dates';
import { CONTACT_TYPES, contactUrl } from '@shared/client-profile';
import {
  demoContacts,
  demoMaterials,
  studioAvatar,
  studios,
  type Studio
} from '@shared/demo-clients';
import { ghostButton, primaryButton } from '@shared/ui/Field';
import { Icon } from '@shared/ui/Icon';
import { Modal } from '@shared/ui/Modal';

export function OpenDemo({ compact = false }: { compact?: boolean }): ReactElement {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function open() {
    setBusy(true);
    try {
      await api().demo.open();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="demo-open"
        type="button"
        aria-label="Деморежим"
        title="Открыть деморежим в отдельном окне"
        disabled={busy}
        onClick={open}
      >
        <Icon name="demo" size={19} />
        <span>{busy ? 'Открываем…' : compact ? 'Деморежим' : 'Открыть деморежим'}</span>
      </button>
      {failed && (
        <Modal title="Не удалось открыть деморежим" onClose={() => setFailed(false)}>
          <p>Попробуйте ещё раз. Ваши рабочие данные не изменились.</p>
        </Modal>
      )}
    </>
  );
}

type Preview = { title: string; studio?: Studio; body: ReactNode };

function material(studio: Studio, file: string): ReactElement {
  switch (file) {
    case 'agreement':
      return (
        <>
          <p>{studio.contract}</p>
          <p>
            Валюта договора — {studio.currency}. Базовая ставка —{' '}
            {studio.rate.toLocaleString('ru-RU')} {studio.currency} в час. Фиксированные работы
            оцениваем отдельно.
          </p>
          <p>
            Ответственный за согласование — {studio.person}, {studio.role}.
          </p>
        </>
      );
    case 'brief':
      return (
        <>
          <p>{studio.brief}</p>
          <h3 className="font-semibold">Критерии приёмки</h3>
          <p>{studio.delivery}</p>
        </>
      );
    case 'delivery':
      return (
        <ol className="list-decimal space-y-3 pl-5">
          <li>{studio.delivery}</li>
          <li>Собрать исходники, экспорт и список изменений. Назвать папку по дате передачи.</li>
          <li>Получить подтверждение от заказчика ({studio.person}) и приложить отчёт.</li>
        </ol>
      );
    case 'brand.svg':
      return (
        <>
          <div
            className="flex items-center justify-center gap-5 rounded-xl py-6 text-2xl font-semibold"
            style={{ background: studio.paper, color: studio.colour }}
          >
            <img src={studioAvatar(studio)} alt="" width="80" />
            {studio.name}
          </div>
          <div className="flex gap-5">
            {[studio.colour, studio.paper].map((colour, i) => (
              <div className="flex items-center gap-2" key={colour}>
                <div
                  className="size-6 rounded-md border border-line"
                  style={{ background: colour }}
                />
                {i === 0 ? 'Акцент' : 'Фон'} <code>{colour}</code>
              </div>
            ))}
          </div>
        </>
      );
    case 'files':
      return (
        <div className="divide-y divide-line">
          {[
            ['identity/sign.svg', 'brand.svg'],
            ['documents/brief.md', 'brief'],
            ['documents/terms.md', 'agreement'],
            ['handoff/checklist.md', 'delivery'],
            ['handoff/team.md', 'people']
          ].map(([path, page]) => (
            <details key={path} className="group">
              <summary className="flex cursor-pointer items-center gap-2 py-3 text-accent">
                <Icon name="reports" />
                <code>
                  {studio.key}/{path}
                </code>
                <span className="ml-auto group-open:rotate-90">
                  <Icon name="right" />
                </span>
              </summary>
              <div className="space-y-3 pb-4">{material(studio, page!)}</div>
            </details>
          ))}
        </div>
      );
    default:
      return (
        <>
          <p>
            {studio.person} · {studio.role}
          </p>
          <p>{studio.note}</p>
        </>
      );
  }
}

function lookup(href: string): Preview {
  for (const studio of studios) {
    const file = demoMaterials(studio).find((row) => row.url === href);
    if (file)
      return {
        studio,
        title: file.label,
        body: material(studio, new URL(file.url).pathname.slice(1))
      };
    const contact = demoContacts(studio).find((row) => contactUrl(row) === href);
    if (contact)
      return {
        studio,
        title: CONTACT_TYPES[contact.type],
        body: (
          <>
            <p>
              {studio.person} · {studio.role}
            </p>
            <p className="text-lg font-medium text-accent">{contact.value}</p>
            <p>{studio.note}</p>
            <p className="text-xs text-ink-3">
              Контакт вымышленный. Звонки и отправка сообщений отключены.
            </p>
          </>
        )
      };
  }
  return {
    title: 'Ссылка в деморежиме',
    body: (
      <>
        <p>Переход во внешние приложения отключён.</p>
        <p className="break-all">{href}</p>
      </>
    )
  };
}

const examples = [
  ['clients', 'Клиенты', 'Откройте «Берег». Посмотрите бриф, контакты и файлы с логотипом.'],
  ['projects', 'Проекты', 'Сравните действующие и завершённые проекты за два года.'],
  [
    'tasks',
    'Задачи',
    'Перенесите «Адаптировать корзину» в «Готово». В сводке магазина появятся 5 000 ₽.'
  ],
  ['plan', 'План', 'Выберите задачи без дат и протяните полосу по свободным дням.'],
  ['timer', 'Время', 'Откройте запись в сетке за прошлую неделю или найдите работу вне проектов.'],
  ['finance', 'Деньги', 'Сравните начисления, поступления и расходы. Попробуйте разные периоды.'],
  ['reports', 'Отчёты', 'Сравните черновик по интернет-магазину с выданной и отозванной версиями.']
] as const;

export function DemoWorkspace({
  children,
  onNavigate
}: {
  children: ReactNode;
  onNavigate: (tab: (typeof examples)[number][0]) => void;
}): ReactElement {
  const today = useToday();
  // Даже первого числа в отчётах будет черновик. Дальше на каждом экране свой выбор.
  const [periods] = useState(() => ({
    projects: { preset: 'all' as const, fixed: null },
    default: { preset: 'custom' as const, fixed: { from: addDays(today, -29), to: today } }
  }));
  const [guide, setGuide] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [failed, setFailed] = useState(false);
  function openLink(event: MouseEvent) {
    const link =
      event.target instanceof Element ? event.target.closest('a[target="_blank"]') : null;
    const href = link?.getAttribute('href');
    if (!href) return;
    event.preventDefault();
    setPreview(lookup(href));
  }
  async function reset() {
    setResetting(true);
    try {
      await api().demo.reset();
    } catch {
      setFailed(true);
      setResetting(false);
    }
  }
  return (
    <div className="demo-shell" onClickCapture={openLink}>
      <div className="demo-bar">
        <strong>
          <Icon name="demo" size={18} />
          Деморежим
        </strong>
        <span>Изменения хранятся до закрытия окна</span>
        <button type="button" onClick={() => setGuide(true)}>
          <Icon name="compass" size={16} />
          Что посмотреть
        </button>
        <button
          type="button"
          aria-label="Сбросить деморежим"
          onClick={() => {
            setFailed(false);
            setConfirm(true);
          }}
        >
          <Icon name="reset" size={15} />
          Сбросить
        </button>
        <button type="button" onClick={() => void api().demo.exit()}>
          <Icon name="exit" size={15} />
          Выйти из демо
        </button>
      </div>
      <PeriodDefaults.Provider value={periods}>{children}</PeriodDefaults.Provider>
      {guide && (
        <Modal title="Два года работы студии" onClose={() => setGuide(false)}>
          <p className="mb-3 text-sm text-ink-2">
            Здесь можно всё пробовать. Кнопка «Сбросить» вернёт исходные примеры.
          </p>
          <div className="grid gap-1">
            {examples.map(([tab, title, hint]) => (
              <button
                type="button"
                key={tab}
                className="flex items-center gap-4 rounded-lg p-2 text-left hover:bg-surface-2"
                onClick={() => {
                  setGuide(false);
                  onNavigate(tab);
                }}
              >
                <span className="shrink-0 text-accent">
                  <Icon name={tab} size={19} />
                </span>
                <span className="flex-1">
                  <strong>{title}</strong>
                  <span className="block text-xs text-ink-2">{hint}</span>
                </span>
                <Icon name="right" size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {preview && (
        <Modal title={preview.title} onClose={() => setPreview(null)}>
          <article className="select-text space-y-4 text-sm leading-relaxed">
            {preview.studio && (
              <header className="flex items-center gap-3 border-b border-line pb-3">
                <img alt="" className="size-10 rounded-xl" src={studioAvatar(preview.studio)} />
                <div>
                  <strong>{preview.studio.name}</strong>
                  <p className="text-xs text-ink-3">
                    {preview.studio.sector} · {preview.studio.place}
                  </p>
                </div>
              </header>
            )}
            {preview.body}
          </article>
        </Modal>
      )}
      {confirm && (
        <Modal
          title="Вернуть исходные примеры?"
          onClose={resetting ? undefined : () => setConfirm(false)}
        >
          <p className="text-sm text-ink-2">
            Все изменения в этом окне исчезнут. Рабочие данные останутся без изменений.
          </p>
          {failed && (
            <p role="alert" className="mt-2 text-sm text-danger">
              Не удалось обновить примеры. Попробуйте ещё раз.
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button className={ghostButton} disabled={resetting} onClick={() => setConfirm(false)}>
              Отмена
            </button>
            <button className={primaryButton} disabled={resetting} onClick={reset}>
              {resetting ? 'Обновляем…' : 'Вернуть примеры'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
