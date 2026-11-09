import { useState, type ReactElement } from 'react';
import { Field, inputClass, primaryButton } from '@shared/ui/Field';
import { CURRENCY_CODES, toInputValue } from '@shared/money';
import type { AppSettings } from '@shared/ipc-api';
import { useTimer } from '../../store/timer';
import { AppearanceSection, BackupSection } from './AppearanceSection';

/**
 * Настройки таймера и денег.
 *
 * Простой и перерывы настраиваются здесь (БТ2.5, БТ2.6). Ноль в поле
 * означает «не следить»: навязывать слежку за простоем нельзя, у кого-то
 * работа состоит из чтения и обдумывания без касания клавиатуры.
 */
export function SettingsPanel(): ReactElement {
  const { settings } = useTimer();

  if (settings === null) {
    return <p className="text-sm text-ink-3">Загружаю настройки…</p>;
  }
  // Форма заводится из уже загруженных настроек и передаётся внутрь: иначе
  // пришлось бы переписывать поля из эффекта, а это лишняя перерисовка и
  // риск затереть то, что человек уже начал править.
  return <SettingsForm settings={settings} />;
}

function SettingsForm({ settings }: { settings: AppSettings }): ReactElement {
  const { saveSettings, busy, error } = useTimer();

  const [idle, setIdle] = useState(() => String(settings.idlePauseMinutes));
  const [breakEvery, setBreakEvery] = useState(() => String(settings.breakEveryMinutes));
  const [breakDuration, setBreakDuration] = useState(() => String(settings.breakDurationMinutes));
  const [breakSound, setBreakSound] = useState(settings.breakSound);
  const [rate, setRate] = useState(() =>
    toInputValue(settings.defaultRateMinorPerHour, settings.defaultCurrency)
  );
  const [currency, setCurrency] = useState(settings.defaultCurrency);
  const [saved, setSaved] = useState(false);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="max-w-xl pb-6">
        <form
          className="rounded-app border border-line bg-surface p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void (async () => {
              await saveSettings({
                idlePauseMinutes: Number(idle) || 0,
                breakEveryMinutes: Number(breakEvery) || 0,
                breakDurationMinutes: Number(breakDuration) || 10,
                breakSound,
                // Ставка по умолчанию разбирается в главном процессе: перевод
                // строки в копейки живёт там же, где денежные расчёты.
                defaultRateMinorPerHour: Math.round(Number(rate.replace(',', '.') || 0) * 100),
                defaultCurrency: currency
              });
              setSaved(useTimer.getState().error === null);
            })();
          }}
        >
          <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-ink-3">Таймер</h2>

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
            Звук в начале и в конце перерыва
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

          {error !== null && <p className="mb-3 text-sm text-danger">{error}</p>}

          <div className="flex items-center gap-3">
            <button type="submit" className={primaryButton} disabled={busy}>
              Сохранить
            </button>
            {saved && error === null && <span className="text-sm text-ok">сохранено</span>}
          </div>
        </form>

        <p className="mt-4 text-xs text-ink-3">
          Перерыв ставит таймер на паузу и снимает её сам, когда время вышло. Автопауза по простою
          отодвигает момент паузы назад на всю длительность простоя, поэтому время, проведённое вне
          компьютера, в счёт не попадает.
        </p>

        <AppearanceSection />
        <BackupSection />
      </div>
    </div>
  );
}
