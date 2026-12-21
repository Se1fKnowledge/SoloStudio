import assert from 'node:assert/strict';
import type { BrowserWindow } from 'electron';
import type { PomodoroPlan, StartTimerInput } from '../../src/shared/ipc-api';
import { elapsedMs } from '../../src/shared/timer-math';
import { newTimerRun, pomodoroTotals, timerDisplay } from '../../src/shared/timer-plan';
import { buildBackup, importBackup } from '../services/backup';
import { listAllTasks, setTaskArchived } from '../services/catalog';
import { advanceTimer, pauseFromUser } from '../services/scheduler';
import { listSessions } from '../services/sessions';
import { getSettings, saveSettings } from '../services/settings';
import * as timer from '../services/timer';

const minute = 60_000;

/** Только временный профиль workflow. Часы подменяются на время синхронных переходов. */
function checkIntervals(hourlyId: string, fixedId: string): void {
  const before = buildBackup().tables;
  const settings = getSettings();
  const realNow = Date.now;
  let now = realNow() - 14 * 24 * 60 * minute;
  const count: StartTimerInput = {
    taskId: fixedId,
    confirmed: true,
    plan: { mode: 'countdown', minutes: 10 },
    isBillable: true,
    note: ''
  };
  const pomo: PomodoroPlan = {
    mode: 'pomodoro',
    focusMinutes: 2,
    shortMinutes: 1,
    longMinutes: 2,
    longEvery: 2,
    cycles: 3,
    autoResume: false
  };
  const focus: StartTimerInput = { ...count, taskId: hourlyId, plan: pomo };
  const active = () => {
    const row = timer.getActiveSession();
    assert.ok(row);
    return row;
  };
  const state = () => timer.getTimerRun(active());
  const after = (minutes: number, idle = 0) => {
    now += minutes * minute;
    return advanceTimer(idle);
  };
  const saved = (id: string) => {
    const rows = listSessions(0, now).filter((row) => row.id === id);
    assert.equal(rows.length, 1);
    return rows[0]!;
  };
  try {
    Date.now = () => now;
    assert.throws(
      () => timer.startTimer({ ...count, confirmed: false } as unknown as StartTimerInput),
      /Подтвердите/
    );
    assert.throws(() => timer.startTimer({ ...count, taskId: '' }), /Выберите задачу/);
    assert.throws(() => timer.startTimer({ ...count, taskId: 'missing' }), /недоступна/);
    assert.throws(
      () => timer.startTimer({ ...count, plan: { mode: 'countdown', minutes: 0 } }),
      /минут/
    );
    assert.throws(() => timer.startTimer({ ...focus, plan: { ...pomo, cycles: 1.5 } }), /целыми/);
    assert.throws(
      () => timer.startTimer({ ...focus, plan: { ...pomo, shortMinutes: 3 } }),
      /короче/
    );
    assert.deepEqual(buildBackup().tables, before);
    setTaskArchived(fixedId, true);
    assert.throws(() => timer.startTimer(count), /недоступна/);
    setTaskArchived(fixedId, false);
    saveSettings({ breakEveryMinutes: 0, idlePauseMinutes: 0, defaultRateMinorPerHour: 300000 });
    const fixed = timer.startTimer(count);
    now += 4 * minute;
    timer.pauseTimer();
    assert.equal(after(37), null);
    assert.equal(timerDisplay(active(), state(), now).clock, '00:06:00');
    timer.resumeTimer();
    assert.deepEqual(after(9), { type: 'timer-finished', minutes: 10 });
    const fixedRow = saved(fixed.id);
    assert.equal(fixedRow.endedAt, fixed.startedAt + 47 * minute);
    assert.equal(fixedRow.amountMinor, 0);
    assert.equal(fixedRow.rateSource, 'fixed');
    assert.equal(advanceTimer(0), null);
    assert.equal(timer.getActiveSession(), null);

    // Свой ритм вместо обычных перерывов. Даже опоздавший тик закрывает фокус вовремя.
    saveSettings({ breakEveryMinutes: 1, breakDurationMinutes: 5 });
    assert.deepEqual(pomodoroTotals(pomo), { work: 6, rest: 3 });
    const preview = listAllTasks();
    assert.equal(preview.find((row) => row.id === fixedId)?.rateMinorPerHour, null);
    const work = timer.startTimer(focus);
    assert.equal(
      preview.find((row) => row.id === hourlyId)?.rateMinorPerHour,
      work.rateMinorPerHour
    );
    assert.equal(after(1), null);
    assert.deepEqual(after(1.25), { type: 'break-start', durationMinutes: 1 });
    assert.equal(active().pausedAt, work.startedAt + 2 * minute);
    assert.equal(timerDisplay(active(), state(), now).clock, '00:00:45');
    assert.deepEqual(after(0.75), { type: 'break-end', resumed: false });
    assert.equal(state().breakEndsAt, null);
    assert.equal(after(60), null);
    assert.equal(elapsedMs(active()), 2 * minute);
    const copy = buildBackup();
    const corrupt = structuredClone(copy);
    corrupt.tables.timer_runs![0]!.plan = '{}';
    assert.throws(() => importBackup(corrupt), /таймер/);
    assert.deepEqual(buildBackup().tables, copy.tables);
    importBackup(copy);
    timer.detectRecoveryOnStartup();
    assert.equal(after(10), null);
    timer.resolveRecovery('continue');
    assert.equal(state().completed, 1);
    assert.equal(active().autoPauseReason, 'break');
    assert.equal(elapsedMs(active()), 2 * minute);
    timer.resumeTimer();
    assert.deepEqual(after(2), { type: 'break-start', durationMinutes: 2 });
    assert.equal(timerDisplay(active(), state(), now).label, 'Длинный перерыв');
    assert.deepEqual(after(2), { type: 'break-end', resumed: false });
    timer.resumeTimer();
    assert.deepEqual(after(2.5), { type: 'timer-finished', minutes: 6 });
    const hourly = saved(work.id);
    assert.equal(hourly.minutes, 6);
    assert.ok(hourly.rateMinorPerHour);
    assert.equal(hourly.amountMinor, Math.round((hourly.rateMinorPerHour * 6) / 60));
    assert.equal(timer.getActiveSession(), null);

    const automatic = timer.startTimer({ ...focus, plan: { ...pomo, autoResume: true } });
    assert.deepEqual(after(2), { type: 'break-start', durationMinutes: 1 });
    assert.deepEqual(after(1), { type: 'break-end', resumed: true });
    assert.equal(active().pausedAt, null);
    assert.equal(after(1), null);
    assert.equal(timerDisplay(active(), state(), now).clock, '00:01:00');
    assert.deepEqual(after(1), { type: 'break-start', durationMinutes: 2 });
    now += minute / 2;
    timer.resumeTimer(); // досрочный выход из перерыва
    assert.deepEqual(after(2), { type: 'timer-finished', minutes: 6 });
    assert.equal(saved(automatic.id).pausedMs, 1.5 * minute);

    // Остановка при ожидании подтверждения не записывает перерыв и ожидание.
    timer.startTimer(focus);
    after(2);
    after(30);
    assert.equal(timer.stopTimer()?.minutes, 2);
    // Ручное завершение может опередить ближайший тик планировщика.
    timer.startTimer(focus);
    now += 4 * minute;
    assert.equal(timer.stopTimer()?.minutes, 2);

    // Обычные перерывы, простой и старые запуски без строки timer_runs.
    const unlimited = timer.startTimer({ ...focus, plan: { mode: 'unlimited' } });
    const old = buildBackup();
    delete old.tables.timer_runs;
    importBackup(old);
    assert.deepEqual(state(), newTimerRun({ mode: 'unlimited' }));
    assert.deepEqual(after(1), { type: 'break-start', durationMinutes: 5 });
    assert.deepEqual(after(5), { type: 'break-end', resumed: true });
    saveSettings({ breakEveryMinutes: 0, idlePauseMinutes: 1 });
    assert.deepEqual(after(2, 60), { type: 'idle-pause', idleMinutes: 1 });
    assert.equal(timer.stopTimer()?.minutes, 2);
    assert.equal(saved(unlimited.id).pausedMs, 6 * minute);

    // Явная команда не выполняет автопаузу, но соблюдает сроки отсчёта и Pomodoro.
    timer.startTimer(count);
    now += 2 * minute;
    pauseFromUser();
    assert.equal(active().pausedAt, now);
    assert.equal(active().autoPauseReason, null);
    timer.discardTimer();
    const expired = timer.startTimer(count);
    now += 11 * minute;
    pauseFromUser();
    assert.equal(timer.getActiveSession(), null);
    assert.equal(saved(expired.id).endedAt, expired.startedAt + 10 * minute);
    timer.startTimer(focus);
    now += 2 * minute;
    pauseFromUser();
    assert.equal(active().autoPauseReason, 'break');
    assert.equal(state().breakEndsAt, now + minute);
    timer.discardTimer();

    timer.startTimer({ ...focus, plan: { mode: 'countdown', minutes: 5 } });
    assert.equal(after(2), null); // отметка для восстановления
    timer.detectRecoveryOnStartup();
    assert.equal(after(120), null);
    assert.throws(() => timer.resolveRecovery('close', 0));
    assert.equal(timer.isRecoveryPending(), true);
    timer.resolveRecovery('continue');
    assert.equal(elapsedMs(active()), 2 * minute);
    assert.deepEqual(after(3), { type: 'timer-finished', minutes: 5 });
    timer.startTimer(focus);
    after(2);
    timer.discardTimer();
    assert.equal(after(5), null);
    const end = buildBackup().tables;
    assert.equal(end.timer_runs!.length, 0);
    assert.deepEqual(end.reports, before.reports);
    assert.deepEqual(end.payments, before.payments);
    for (const original of before.work_sessions!) {
      assert.deepEqual(
        end.work_sessions!.find((row) => row.id === original.id),
        original
      );
    }
  } finally {
    Date.now = realNow;
    saveSettings(settings);
  }
}

export async function timerPlanChecks(window: BrowserWindow) {
  const tasks = listAllTasks();
  const hourly = tasks.find((t) => t.title === 'Подготовить макет главной');
  const fixed = tasks.find((t) => t.title === 'Проверить мобильную версию');
  assert.ok(hourly && fixed);
  checkIntervals(hourly.id, fixed.id);
  const sessions = buildBackup().tables.work_sessions!.length;
  await window.webContents.executeJavaScript(`(async()=>{
    const sleep=()=>new Promise(resolve=>setTimeout(resolve,45));
    const wait=async(probe,label)=>{
      for(let n=0;n<100;n++){const result=probe();if(result)return result;await sleep();}
      throw new Error('Таймер — '+label+' '+(document.querySelector('[role=alert]')?.innerText??''));
    };
    const modal=()=>[...document.querySelectorAll('dialog[open]')].at(-1);
    const button=(label,scope=document)=>[...scope.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
    const click=async(label,scope=document)=>{
      const b=await wait(()=>{const b=button(label,scope);return b&&!b.disabled?b:null},label);
      b.click();await sleep();
    };
    const enter=async(field,value)=>{
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement?'change':'input',{bubbles:true}));
      await sleep();
    };
    const idle=async()=>{if((await window.solostudio.timer.state()).active)throw new Error('Запуск без подтверждения');};
    const nav=document.querySelector('.sidebar');
    const start='Запустить таймер';
    const setup='Настроить таймер';
    const select=()=>modal()?.querySelector('[aria-label="Задача для запуска"]');
    await click('Время',nav);
    await click(setup);
    await wait(()=>select()?.options.length>1,'выбор задачи');
    if(!button(start).disabled)throw new Error('Доступен старт без задачи');
    await enter(select(),${JSON.stringify(fixed.id)});
    await wait(()=>modal().innerText.includes('5 000,00 ₽ за задачу'),'сумма на задаче');
    await click('На время');
    const duration=modal().querySelector('[aria-label="Время работы, мин"]');
    await enter(duration,'0');
    if(!button(start).disabled)throw new Error('Доступен старт с нулевой длительностью');
    await click('25 мин');
    if(duration.value!=='25'||button(start).disabled)throw new Error('Не выбрана длительность');
    await idle();
    await click('Отмена',modal());
    await idle();
    await enter(document.querySelector('.timer-panel select'),${JSON.stringify(hourly.id)});
    await click(setup);
    if(select().value!==${JSON.stringify(hourly.id)})throw new Error('Пропала выбранная задача');
    await click('Новая задача',modal());
    const field=await wait(()=>modal()?.querySelector('input[required]'),'вложенная форма задачи');
    await enter(field,'Проверка таймера');
    await click('Сохранить',modal());
    await wait(()=>select()?.selectedOptions[0]?.textContent.includes('Проверка таймера'),'новая задача в таймере');
    await idle();
    await enter(select(),${JSON.stringify(hourly.id)});
    await click('Pomodoro');
    const auto=()=>[...modal().querySelectorAll('label')].find(l=>l.innerText.includes('Автоматически продолжать'))?.querySelector('input');
    if(auto().checked)throw new Error('Автопродолжение включено по умолчанию');
    auto().click();await sleep();
    await enter(modal().querySelector('[aria-label="Фокус, мин"]'),'20');
    await wait(()=>modal().innerText.includes('1 ч 20 мин работы'),'суммарный фокус');
    await idle();
    await click(start,modal());
    await wait(()=>document.querySelector('.running-timer')?.innerText.includes('Фокус 1 из 4'),'активный таймер');
    const state=await window.solostudio.timer.state();
    if(state.active.taskId!==${JSON.stringify(hourly.id)}||!state.run.plan.autoResume||state.run.plan.focusMinutes!==20)
      throw new Error('Запуск с другими параметрами');
    await click('Задачи',nav);
    const clock=await wait(()=>document.querySelector('.active-clock'),'индикатор в заголовке');
    if(!clock.innerText.includes('Фокус 1 из 4'))throw new Error('Потерян режим при уходе с вкладки');
    clock.click();await sleep();
    await click('Пауза');
    await wait(()=>document.querySelector('.running-timer[data-paused="true"]')?.innerText.includes('На паузе'), 'ручная пауза без причины простоя');
    const paused=await window.solostudio.timer.state();
    if(!paused.active?.pausedAt||paused.active.autoPauseReason!==null)
      throw Error('Ручная пауза не записана в активную сессию: '+JSON.stringify(paused.active));
    if(document.body.innerText.includes(' — идёт'))throw new Error('В журнале таймер не на паузе');
    await click('Продолжить');
    await wait(()=>document.querySelector('.running-timer[data-paused="false"]'),'продолжение после ручной паузы');
    await click('Остановить и учесть');
    await idle();
    await click(setup);
    if(!auto()||auto().checked)throw new Error('У нового запуска не сбросилось автопродолжение');
    await click('Отмена',modal());
    await idle();
  })()`);
  // Секундная проба не должна оставлять в журнале отрезок нулевой длительности.
  assert.equal(buildBackup().tables.work_sessions!.length, sessions);
  return {
    confirmation: true,
    countdown: true,
    pomodoro: true,
    manualResume: true,
    autoResume: true,
    legacy: true,
    recovery: true
  };
}
