import { useEffect, useState } from 'react';
import { api } from '@/api';
import { SearchField } from '@shared/ui/Filters';
import { ghostButton, plainButton, primaryButton } from '@shared/ui/Field';
import { Icon } from '@shared/ui/Icon';
import { OpenDemo } from './demo/DemoWorkspace';

type Section =
  | 'clients'
  | 'projects'
  | 'tasks'
  | 'plan'
  | 'timer'
  | 'finance'
  | 'reports'
  | 'archive'
  | 'settings'
  | 'help';
type Go = (to: Section) => void;

const steps = [
  [
    'clients',
    'Добавьте клиента',
    'Укажите контакты и ссылки. В карточке клиента нажмите «Новый проект».'
  ],
  [
    'projects',
    'Выберите способ расчёта',
    'Укажите валюту, условия и сроки. Создайте первую задачу проекта.'
  ],
  [
    'tasks',
    'Разложите задачи по этапам',
    'Ведите задачи на доске или в списке. Даты работы можно задать на плане.'
  ],
  [
    'timer',
    'Запишите время',
    'Выберите задачу и режим таймера. Прошедший отрезок можно внести вручную.'
  ],
  [
    'finance',
    'Сверьте начисления и оплаты',
    'Сравните суммы в карточке проекта. Внесите полученный аванс или оплату.'
  ],
  [
    'reports',
    'Подготовьте отчёт',
    'Выберите проект и период. Проверьте черновик перед выдачей клиенту.'
  ]
] as const;

const topics: [Section, string, string][] = [
  [
    'clients',
    'Как найти клиента и его проекты?',
    'Контакты, файлы и ссылки добавьте через «Изменить». Для поиска используйте имя, контакт или тег. Из карточки клиента нажмите на строку проекта. Кнопка «К клиенту» вернёт вас обратно.'
  ],
  [
    'projects',
    'Как выбрать способ расчёта?',
    'По времени — деньги начисляются по завершённым оплачиваемым отрезкам. Если ставка пуста, используется ставка из настроек. Фиксированная сумма — часы входят в договор. Она начисляется при выборе статуса «Завершён». Выбирайте валюту и способ расчёта до добавления задач и операций.'
  ],
  [
    'projects',
    'Как посчитать дополнительные работы?',
    'В смешанном проекте укажите базовую стоимость. В каждой задаче выберите, входит ли она в эту сумму, оплачивается по часам, имеет фиксированную цену или выполняется бесплатно. Время без задачи идёт по ставке. Например, к 100 000 ₽ за проект добавятся 15 000 ₽ за готовую задачу и 10 000 ₽ за пять часов по 2 000 ₽.'
  ],
  [
    'projects',
    'Что показывает предел бюджета?',
    'Сумма начислений за всё время сравнивается с бюджетом даже при просмотре за один месяц. Пороги 80, 90 и 100% помогают вовремя обсудить перерасход. Работа не останавливается. У проекта с фиксированной суммой укажите план часов, чтобы сравнить плановую и фактическую стоимость часа.'
  ],
  [
    'tasks',
    'Как настроить доску и список?',
    'В «Задачах» выберите проект. Пространства проекта показаны вкладками над задачами. Переключайте их мышью или стрелками влево и вправо. Кнопка «Новое пространство» создаёт ещё одну доску, а «Настроить» меняет название, этапы и их порядок в выбранной. Если вкладки или колонки не помещаются, прокручивайте нужную область вбок: они прокручиваются отдельно. Доску и колонку задачи можно сменить в её карточке. В общем обзоре этапы группируются по основным статусам. Для каждого проекта список и канбан показывают одну выбранную доску.'
  ],
  [
    'tasks',
    'Когда начисляется цена задачи?',
    'Переведите фиксированную задачу в «Готово». Цена учитывается один раз, независимо от количества отрезков. При возврате в работу начисление снимается. Это не меняет уже выданные отчёты и фактические поступления. Часы в почасовых задачах оплачиваются независимо от статуса.'
  ],
  [
    'plan',
    'Как изменить план и даты?',
    'Перетащите строку за маркер слева, чтобы поменять порядок без изменения дат. Перенос полосы меняет дни работы. Для новой полосы протяните мышью от первого дня до последнего. Выход за границы проекта отмечается предупреждением.'
  ],
  [
    'timer',
    'Как работает таймер и Pomodoro?',
    'Перед запуском проверьте задачу и выберите непрерывный отсчёт, ограничение времени или Pomodoro. В Pomodoro задайте интервалы работы и отдыха. Перерыв не оплачивается. После него нажмите «Продолжить» или заранее включите автоматический запуск.'
  ],
  [
    'finance',
    'Почему заработок и поступления различаются?',
    'В «Деньгах» добавляйте поступление только при фактической оплате. Если получено больше начисленного, разница показывается как аванс. Ведите расходы отдельно. Валюты не суммируются.'
  ],
  [
    'reports',
    'Как исправить выданный отчёт?',
    'Выданный отчёт сохраняет снимок работ. Его отрезки и фиксированные суммы исключаются из следующих выдач. Отзовите ошибочный документ, исправьте данные и выдайте новый отчёт. Отзыв не отменяет оплату.'
  ],
  [
    'archive',
    'Когда архивировать, а когда удалить?',
    'Откройте редактирование и нажмите «В архив». Запись скроется вместе с вложенными данными. Для возврата откройте «Архив» и восстановите сначала клиента, затем проект и задачу. Удаление клиента включает его проекты, их задачи и отрезки времени; удаление проекта не затрагивает другие проекты. Перед удалением проверьте счетчики и введите точное название. Незавершенный таймер надо остановить. Отчеты, оплаты, расходы и защищенные начисления блокируют удаление: вместо него используйте архив. Отдельную задачу с отрезками времени удалить нельзя.'
  ],
  [
    'settings',
    'Как сменить часовой пояс или сохранить копию?',
    'В настройках проверьте часовой пояс, валюту и ставку по умолчанию. В разделе резервного копирования сохраните копию перед переносом данных. Восстановление заменяет содержимое текущего профиля. Учебные данные открываются отдельно в деморежиме.'
  ]
];

const hidden = 'solostudio.intro.hidden';
export function GettingStarted({ go }: { go: Go }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!localStorage.getItem(hidden))
      void api()
        .clients.list()
        .then((rows) => {
          if (alive && !rows.length) setShow(true);
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!show) return null;
  return (
    <section className="mb-3 flex flex-wrap items-center gap-3 rounded-app border border-line bg-surface px-4 py-3">
      <div className="mr-auto">
        <h2 className="text-sm font-semibold">Начните с первого проекта</h2>
        <p className="text-xs text-ink-2">Пройдите шесть шагов или изучите заполненную студию.</p>
      </div>
      <button className={primaryButton} onClick={() => go('help')}>
        Первые шаги
      </button>
      <button
        className={ghostButton}
        title="Скрыть подсказку"
        aria-label="Скрыть подсказку"
        onClick={() => {
          localStorage.setItem(hidden, '1');
          setShow(false);
        }}
      >
        ×
      </button>
    </section>
  );
}

export function HelpPage({ go, demo }: { go: Go; demo: boolean }) {
  const [query, search] = useState('');
  const needle = query.trim().toLowerCase();
  const found = topics.filter(([, title, body]) =>
    (title + ' ' + body).toLowerCase().includes(needle)
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto pb-5 pr-2">
      <div className="task-filters">
        <SearchField label="Поиск по базе знаний" value={query} onChange={search} />
        {!demo && <OpenDemo />}
      </div>
      {!needle && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Первые шаги</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {steps.map(([tab, title, body], index) => (
              <button
                key={tab}
                onClick={() => go(tab)}
                className="flex gap-3 rounded-app border border-line bg-surface p-4 text-left hover:border-accent"
              >
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent/15 text-sm font-medium text-accent">
                  {index + 1}
                </span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-ink-2">{body}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="mb-3 text-lg font-semibold">База знаний</h2>
        {!found.length && (
          <p className="text-sm text-ink-2">
            Совпадений нет. Попробуйте «бюджет», «отчёт» или «архив».
          </p>
        )}
        {found.map(([tab, title, body]) => (
          <details open={!!needle} key={title + !!needle} className="border-b border-line py-3">
            <summary className="cursor-pointer text-sm font-medium hover:text-accent">
              {title}
            </summary>
            <p className="my-3 max-w-3xl text-sm leading-relaxed text-ink-2">{body}</p>
            <button className={plainButton + ' flex items-center gap-2'} onClick={() => go(tab)}>
              Открыть раздел
              <Icon name="right" size={14} />
            </button>
          </details>
        ))}
      </section>
    </div>
  );
}
