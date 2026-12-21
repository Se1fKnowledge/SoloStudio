import { useState, type ReactElement } from 'react';
import { Field, inputClass, primaryButton } from '@shared/ui/Field';
import { CURRENCY_CODES, parseMinor, toInputValue } from '@shared/money';
import type { AppSettings } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import { OpenDemo } from '../demo/DemoWorkspace';
import { AppearanceSection, BackupSection } from './AppearanceSection';

/**
 * Настройки таймера и денег.
 *
 * Простой и перерывы настраиваются здесь (БТ2.5, БТ2.6). Ноль в поле
 * означает «не следить»: навязывать слежку за простоем нельзя, у кого-то
 * работа состоит из чтения и обдумывания без касания клавиатуры.
 */
export function SettingsPanel({ demo = false }: { demo?: boolean }): ReactElement {
  const { settings } = useTimer();

  if (settings === null) {
    return <p className="text-sm text-ink-3">Загружаю настройки…</p>;
  }
  // Форма заводится из уже загруженных настроек и передаётся внутрь: иначе
  // пришлось бы переписывать поля из эффекта, а это лишняя перерисовка и
  // риск затереть то, что человек уже начал править.
  return <SettingsForm settings={settings} demo={demo} />;
}

function SettingsForm({ settings, demo }: { settings: AppSettings; demo: boolean }): ReactElement {
  const { saveSettings, busy, error } = useTimer();

  const [idle, setIdle] = useState(() => String(settings.idlePauseMinutes));
  const [breakEvery, setBreakEvery] = useState(() => String(settings.breakEveryMinutes));
  const [breakDuration, setBreakDuration] = useState(() => String(settings.breakDurationMinutes));
  const [breakSound, setBreakSound] = useState(settings.breakSound);
  const [rate, setRate] = useState(() =>
    toInputValue(settings.defaultRateMinorPerHour, settings.defaultCurrency)
  );
  const [currency, setCurrency] = useState(settings.defaultCurrency);
  const [timeZone, setZone] = useState(settings.timeZone);
  const [wipLimit, setWip] = useState(String(settings.wipLimit));
  const [invalid, setInvalid] = useState('');
  const [saved, setSaved] = useState(false);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="settings-layout pb-6">
        <form
          className="rounded-app border border-line bg-surface p-5"
          onChange={() => {
            setSaved(false);
            setInvalid('');
          }}
          onSubmit={(event) => {
            event.preventDefault();
            let minor: number;
            try {
              if (rate.trim() && !/^(?:\d+|\d*[.,]\d{1,2})$/.test(rate.trim().replace(/\s/g, '')))
                throw new Error();
              minor = parseMinor(rate, currency) ?? 0;
            } catch {
              setInvalid('Введите неотрицательную ставку, например 1500,50');
              return;
            }
            void (async () => {
              await saveSettings({
                timeZone,
                wipLimit: Number(wipLimit),
                idlePauseMinutes: Number(idle) || 0,
                breakEveryMinutes: Number(breakEvery) || 0,
                breakDurationMinutes: Number(breakDuration) || 10,
                breakSound,
                defaultRateMinorPerHour: minor,
                defaultCurrency: currency
              });
              setSaved(useTimer.getState().error === null);
            })();
          }}
        >
          <h2 className="mb-4 font-semibold">Рабочее пространство</h2>
          <Field
            label="Рабочий часовой пояс"
            hint="Определяет границы дней в таймере, финансах и новых отчётах. Длительность работы, суммы и даты плана сохраняются."
          >
            <select
              className={inputClass}
              aria-label="Рабочий часовой пояс"
              value={timeZone}
              onChange={(e) => setZone(e.target.value)}
            >
              <option value="system">
                Как в системе ({Intl.DateTimeFormat().resolvedOptions().timeZone})
              </option>
              {zones(timeZone).map((id) => (
                <option key={id} value={id}>
                  {cities[id] ? cities[id] + ' · ' : ''}
                  {id}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Лимит задач в работе"
            hint="0 — без лимита. Доска предупредит о превышении и позволит продолжить."
          >
            <input
              aria-label="Лимит задач в работе"
              className={inputClass}
              type="number"
              min={0}
              required
              value={wipLimit}
              onChange={(e) => setWip(e.target.value)}
            />
          </Field>
          <h2 className="mb-4 mt-6 font-semibold">Таймер</h2>

          <Field
            label="Ставить на паузу после простоя, минут"
            hint="0 — не следить за простоем. Время простоя в счёт не попадает."
          >
            <input
              type="number"
              min={0}
              className={inputClass}
              value={idle}
              onChange={(event) => setIdle(event.target.value)}
            />
          </Field>

          <p className="mb-3 text-xs text-ink-2">
            Обычные перерывы действуют в режиме без ограничения и при обратном отсчёте. Для Pomodoro
            задайте ритм перед запуском.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Перерыв каждые, минут" hint="0 — не напоминать">
              <input
                type="number"
                min={0}
                className={inputClass}
                value={breakEvery}
                onChange={(event) => setBreakEvery(event.target.value)}
              />
            </Field>
            <Field label="Длительность перерыва, минут">
              <input
                type="number"
                min={1}
                className={inputClass}
                value={breakDuration}
                onChange={(event) => setBreakDuration(event.target.value)}
              />
            </Field>
          </div>

          <label className="mb-4 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={breakSound}
              onChange={(event) => setBreakSound(event.target.checked)}
            />
            Звук в начале и в конце перерыва, при завершении таймера
          </label>

          <h2 className="mb-4 mt-6 text-xs font-semibold uppercase tracking-wider text-ink-3">
            Деньги
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Ставка по умолчанию за час" hint="применяется, если у проекта не задана">
              <input
                className={inputClass}
                value={rate}
                onChange={(event) => setRate(event.target.value)}
              />
            </Field>
            <Field label="Валюта по умолчанию">
              <select
                className={inputClass}
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {invalid && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {invalid}
            </p>
          )}
          {error !== null && <p className="mb-3 text-sm text-danger">{error}</p>}

          <div className="form-actions flex items-center gap-3">
            <button type="submit" className={primaryButton} disabled={busy}>
              Сохранить
            </button>
            {saved && error === null && <span className="text-sm text-ok">сохранено</span>}
          </div>
        </form>

        <div className="settings-side">
          <AppearanceSection />
          <BackupSection />
          {!demo && (
            <section className="mt-4 rounded-app border border-line bg-surface p-5">
              <h2 className="font-semibold">Знакомство с SoloStudio</h2>
              <p className="my-3 text-sm text-ink-2">
                Посмотрите, как устроена работа студии с шестью клиентами. В отдельном окне можно
                менять примеры и пробовать функции. Ваши данные останутся в этом окне.
              </p>
              <OpenDemo />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const cities: Record<string, string> = {
  UTC: 'Всемирное время',
  'Europe/Kaliningrad': 'Калининград',
  'Europe/Moscow': 'Москва',
  'Europe/Samara': 'Самара',
  'Asia/Yekaterinburg': 'Екатеринбург',
  'Asia/Omsk': 'Омск',
  'Asia/Novosibirsk': 'Новосибирск',
  'Asia/Krasnoyarsk': 'Красноярск',
  'Asia/Irkutsk': 'Иркутск',
  'Asia/Yakutsk': 'Якутск',
  'Asia/Vladivostok': 'Владивосток',
  'Asia/Magadan': 'Магадан',
  'Asia/Kamchatka': 'Петропавловск-Камчатский'
};
function zones(selected: string): string[] {
  return [
    ...new Set([...Object.keys(cities), ...Intl.supportedValuesOf('timeZone'), selected])
  ].filter((zone) => zone !== 'system');
}
