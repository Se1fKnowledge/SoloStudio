import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, type BrowserWindow } from 'electron';
import { dayKey, daysBetween } from '../../src/shared/dates';
import { TAG_SCOPES } from '../../src/shared/ipc-api';
import { databaseFile, rawConnection, replaceDemoDatabase } from '../db';
import { buildBackup, importBackup, readBackup, writeBackup } from '../services/backup';
import { projectDetail } from '../services/overview';
import { listBoard, moveTask } from '../services/board';
import { listAllProjects, listClients, updateClientNote } from '../services/catalog';
import { listTags } from '../services/tags';
import { demoMode } from './launch';

export function demoCheckPath(): string {
  const profile = app.getPath('userData');
  assert.match(basename(profile), /^solostudio-renderer-/);
  return join(profile, 'demo-check.json');
}

/** Запуск из основного рабочего интерфейса в свежем профиле smoke:db. */
export async function checkDemoLaunch(window: BrowserWindow) {
  const path = demoCheckPath();
  const before = buildBackup();
  assert.throws(() => replaceDemoDatabase(() => {}), /только в деморежиме/);
  assert.throws(
    () => importBackup({ ...before, format: 'solostudio-demo-backup' }),
    /копия деморежима/
  );
  await window.webContents.executeJavaScript(
    `document.querySelector('.sidebar .demo-open').click()`
  );
  for (let i = 0; i < 300 && !existsSync(path); i++) await sleep(100);
  assert.ok(existsSync(path), 'Окно деморежима не завершило проверку');
  const result = JSON.parse(readFileSync(path, 'utf8'));
  assert.ok(result.ok, result.error);
  assert.ok(
    await window.webContents.executeJavaScript(
      `!document.querySelector('.demo-open').disabled && !document.body.innerText.includes('Не удалось открыть деморежим')`
    ),
    'Основное окно не получило подтверждение запуска демо'
  );
  assert.deepEqual(buildBackup().tables, before.tables);
  assert.equal(existsSync(join(app.getPath('userData'), 'demo-profile', 'solostudio.db')), false);
  return { ...result, isolated: true };
}

function checkExamples() {
  assert.ok(demoMode && rawConnection().memory);
  assert.equal(databaseFile(), ':memory:');
  const clients = listClients();
  assert.equal(clients.length, 6);
  const projects = listAllProjects();
  for (const client of clients) {
    assert.ok(
      client.avatar &&
        client.note &&
        client.contacts?.length === 5 &&
        client.resources?.length === 6
    );
    assert.equal(projects.filter((p) => p.clientId === client.id).length, 4);
  }
  const tasks = listBoard({ projectId: null, tagId: null, billableOnly: false });
  assert.equal(tasks.length, 144);
  assert.equal(new Set(tasks.map((row) => row.status)).size, 4);
  assert.ok(tasks.every((row) => row.description && row.tags.length && row.estimateMinutes));
  const cart = tasks.find((row) => row.title === 'Адаптировать корзину');
  assert.ok(
    cart && cart.fixedPriceMinor === 500000 && cart.status === 'review' && cart.loggedMinutes === 75
  );
  const tags = TAG_SCOPES.map((scope) => listTags(scope).length);
  assert.ok(tags.every((n) => n >= 5));
  const backup = buildBackup();
  assert.equal(backup.format, 'solostudio-demo-backup');
  assert.throws(
    () => importBackup({ ...backup, format: 'solostudio-backup' }),
    /только копию учебных/
  );
  const tables = backup.tables;
  const sessions = tables.work_sessions!.toSorted(
    (a, b) => Number(a.started_at) - Number(b.started_at)
  );
  assert.ok(sessions.length >= 1000);
  const months = new Set<string>();
  const minutesByProject = new Map<string, number>();
  let last = 0;
  for (const entry of sessions) {
    assert.ok(
      Number(entry.started_at) >= last && Number(entry.ended_at) > Number(entry.started_at)
    );
    if (entry.rate_source === 'fixed') assert.equal(entry.amount_minor, 0);
    last = Number(entry.ended_at);
    months.add(dayKey(last).slice(0, 7));
    if (typeof entry.project_id === 'string') {
      const id = entry.project_id;
      minutesByProject.set(id, (minutesByProject.get(id) ?? 0) + Number(entry.minutes));
    }
  }
  const span = daysBetween(dayKey(Number(sessions[0]!.started_at)), dayKey(last));
  assert.ok(span >= 729 && months.size >= 24);
  assert.ok(last <= Date.now());
  const shop = projectDetail(cart.projectId, 'all');
  assert.equal(shop.minutes, minutesByProject.get(cart.projectId));
  assert.equal(minutesByProject.size, projects.length);
  assert.ok(new Set(minutesByProject.values()).size > 12);
  assert.ok(tasks.some((row) => !row.plannedFrom));
  assert.ok(
    sessions.some((row) => !row.project_id) &&
      sessions.some((row) => row.project_id && !row.task_id)
  );
  assert.equal(sessions.filter((row) => row.task_id === cart.id).length, 2);
  assert.equal(new Set(sessions.map((s) => s.state)).size, 3);
  assert.equal(new Set(sessions.map((s) => s.currency)).size, 3);
  assert.ok(
    tables.payments!.length && tables.expenses!.length && tables.reports!.some((r) => r.revoked_at)
  );
  assert.deepEqual(rawConnection().pragma('foreign_key_check'), []);
  return {
    clients: clients.length,
    projects: projects.length,
    tasks: tasks.length,
    tags,
    sessions: sessions.length,
    span,
    payments: tables.payments!.length,
    expenses: tables.expenses!.length,
    reports: tables.reports!.length
  };
}

export async function runDemoChecks(
  window: BrowserWindow,
  report: string,
  shot?: string
): Promise<void> {
  const errors: string[] = [];
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  const run = (js: string) => window.webContents.executeJavaScript(js);
  async function waitFor(js: string) {
    for (let i = 0; i < 75; i++) {
      if (await run(`Boolean(${js})`)) return;
      await sleep(80);
    }
    throw new Error('В демо не появилось содержимое ' + js);
  }
  async function capture(name: string) {
    if (!shot) return;
    await sleep(400);
    writeFileSync(shot + '.' + name + '.png', (await window.webContents.capturePage()).toPNG());
  }
  async function projectScreens() {
    const label = 'Интернет-магазин';
    const row = '[aria-label="Открыть проект ' + label + '"]';
    const ready = 'document.querySelector(' + JSON.stringify(row) + ')';
    window.setContentSize(1430, 900);
    window.showInactive();
    await run(`document.querySelector('nav [aria-label="Настройки"]').click()`);
    const darkTheme = `[...document.querySelectorAll('main button')].find(b=>b.textContent.includes('Тёмная'))`;
    await waitFor(darkTheme);
    await run(`${darkTheme}.click()`);
    await waitFor(`document.documentElement.dataset.theme==='dark'`);
    await run(`document.querySelector('nav [aria-label="Проекты"]').click()`);
    await waitFor(ready);
    await run(`document.querySelector('[aria-label="Изменить проект Интернет-магазин"]').click()`);
    await waitFor(`document.querySelector('dialog input[aria-label="Файл логотипа проекта"]')`);
    await run(`(async()=>{
      const input=document.querySelector('dialog input[aria-label="Файл логотипа проекта"]');
      if(!input)throw Error('В редакторе нет выбора логотипа');
      const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
      const c=canvas.getContext('2d');
      c.fillStyle='#3a2e5c';c.fillRect(0,0,128,128);
      c.strokeStyle='#d4c2ff';c.lineWidth=7;c.lineCap='round';c.lineJoin='round';
      c.beginPath();c.moveTo(31,47);c.lineTo(98,47);c.lineTo(92,63);c.lineTo(36,63);c.closePath();
      c.moveTo(39,64);c.lineTo(39,89);c.lineTo(89,89);c.lineTo(89,64);
      c.moveTo(57,89);c.lineTo(57,73);c.lineTo(71,73);c.lineTo(71,89);c.stroke();
      const image=await new Promise(r=>canvas.toBlob(r,'image/png'));
      const transfer=new DataTransfer();transfer.items.add(new File([image],'shop.png',{type:'image/png'}));
      input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await waitFor(`document.querySelector('dialog img')?.naturalWidth===128`);
    await run(
      `[...document.querySelectorAll('dialog button')].find(b=>b.innerText.trim()==='Сохранить').click()`
    );
    await waitFor(
      `!document.querySelector('dialog[open]') && ${ready}?.querySelector('img')?.naturalWidth===128`
    );
    await run(`document.querySelector('[aria-label="Фильтр: Клиент"]').click()`);
    await waitFor(`document.querySelector('.project-filter-order button')`);
    await run(
      `document.querySelector('.project-filter-order button').click();[...document.querySelectorAll('.project-filter-popover header button')].find(b=>b.textContent.trim()==='Закрыть').click()`
    );
    await waitFor(
      `document.querySelector('.project-directory-columns button[data-active="true"]')?.textContent.includes('Клиент')`
    );
    await capture('project-flat');
    await run(
      `[...document.querySelectorAll('[aria-label="Вид проектов"] button')].find(b=>b.textContent==='По клиентам').click()`
    );
    await waitFor(`document.querySelectorAll('.project-client-heading[aria-expanded="false"]').length>0 &&
      document.querySelector('.project-client-heading[aria-expanded="true"]') && ${ready}`);
    await capture('project-grouped');
    await run(`document.querySelector('[aria-label="Фильтр: Валюта"]').click()`);
    await waitFor(`document.querySelector('.project-filter-popover input[type="checkbox"]')`);
    await run(
      `[...document.querySelectorAll('.project-filter-check')].find(x=>x.textContent.trim().startsWith('RUB')).querySelector('input').click()`
    );
    await waitFor(
      `document.querySelector('[aria-label="Снять: RUB"]') && document.querySelector('.project-filter-popover') && ${ready}`
    );
    await capture('project-filter');
    await run(
      `[...document.querySelectorAll('.project-filter-popover header button')].find(b=>b.textContent.trim()==='Закрыть').click(); ${ready}.click()`
    );
    await waitFor(`document.querySelector('.project-identity-line .project-logo img')?.naturalWidth===128 &&
      document.querySelector('.project-identity-line h1')?.textContent==='Интернет-магазин'`);
    await capture('project-header');
    await run(
      `[...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='К списку').click()`
    );
    await waitFor(`document.querySelector('[aria-label="Вид проектов"]')`);
    await run(`[...document.querySelectorAll('[aria-label="Вид проектов"] button')].find(b=>b.textContent==='Списком').click();
      [...document.querySelectorAll('.project-filter-chips button')].find(b=>b.textContent==='Сбросить')?.click()`);
    await waitFor(ready);
  }
  try {
    const stats = checkExamples();
    await waitFor(
      `document.querySelector('.demo-bar') && document.body.innerText.includes('Адаптировать корзину')`
    );
    await capture('board');
    await run(`document.querySelector('.demo-bar button').click()`);
    await waitFor(
      `document.querySelector('dialog[open]')?.innerText.includes('Два года работы студии')`
    );
    await capture('guide');
    await run(`document.querySelector('dialog .modal-body button').click()`);
    await waitFor(`document.querySelector('h1')?.textContent==='Клиенты'`);
    for (const [name, label] of Object.entries({
      time: 'Время',
      plan: 'План',
      clients: 'Клиенты',
      projects: 'Проекты',
      finance: 'Деньги',
      reports: 'Отчёты',
      help: 'Помощь',
      archive: 'Архив',
      settings: 'Настройки'
    })) {
      await run(`document.querySelector('nav [aria-label="${label}"]').click()`);
      await waitFor(`document.querySelector('h1')?.textContent==='${label}'`);
      if (name === 'reports')
        await waitFor(
          `document.querySelector('iframe')?.getAttribute('srcdoc')?.includes('Настроить подбор снаряжения')`
        );
      if (name === 'clients')
        await waitFor(`document.querySelectorAll('.catalog-entry').length===6`);
      await capture(name);
      if (name === 'projects') {
        if (shot) await projectScreens();
        await waitFor(`document.querySelector('[aria-label="Открыть проект Интернет-магазин"]')`);
        await run(
          `document.querySelector('[aria-label="Открыть проект Интернет-магазин"]').click()`
        );
        await waitFor(`document.querySelector('[aria-label="Расчёты за весь проект"]')`);
        await capture('contract');
        await run(
          `[...document.querySelectorAll('main nav button')].find(b=>b.innerText==='Доска').click()`
        );
        await waitFor(
          `document.querySelector('[data-lane="feedback"]')?.innerText.includes('Адаптировать корзину')`
        );
        await capture('workflow');
        await run(`document.querySelector('[aria-label="Настроить пространство"]').click()`);
        await waitFor(`document.querySelector('dialog [aria-label="Название пространства"]')`);
        await capture('editor');
        await run(`document.querySelector('dialog [aria-label="Закрыть"]').click()`);
        await run(
          `[...document.querySelectorAll('main nav button')].find(b=>b.innerText==='Задачи').click()`
        );
        await waitFor(
          `document.querySelector('.task-list [data-lane="feedback"]')?.innerText.includes('Адаптировать корзину')`
        );
        await capture('workflow-list');
      }
      if (name === 'clients') {
        await run(`document.querySelector('.catalog-entry button').click()`);
        await waitFor(`document.querySelector('a[href$="brand.svg"]')`);
        await capture('profile');
        for (const [selector, content] of [
          ['a[href$="brand.svg"]', 'Акцент'],
          ['a[href$="/files"]', 'identity/sign.svg'],
          ['a[href^="mailto:"]', 'Контакт вымышленный']
        ]) {
          await run(`document.querySelector('${selector}').click()`);
          await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('${content}')`);
          if (content === 'Акцент') await capture('file');
          if (content === 'identity/sign.svg') {
            await run(`document.querySelector('dialog details summary').click()`);
            await waitFor(`document.querySelector('details[open]')?.innerText.includes('Акцент')`);
            await capture('files');
          }
          await run(`document.querySelector('dialog [aria-label="Закрыть"]').click()`);
          await waitFor(`!document.querySelector('dialog[open]')`);
        }
        await run(
          `[...document.querySelectorAll('main button')].find(b=>b.innerText.includes('→')).click()`
        );
        await waitFor(`document.querySelector('[aria-label="Статус проекта"]')`);
        await run(
          `[...document.querySelectorAll('main button')].find(b=>b.innerText.includes('К клиенту')).click()`
        );
        await waitFor(`document.querySelector('a[href$="brand.svg"]')`);
      }
    }
    if (shot) {
      window.setContentSize(960, 620);
      await run(`document.querySelector('nav [aria-label="Задачи"]').click()`);
      await capture('small');
    }
    // Повторяем подсказку из «Что посмотреть» с настоящей сводкой и выданными отчётами.
    const cart = listBoard({ projectId: null, tagId: null, billableOnly: false }).find(
      (task) => task.title === 'Адаптировать корзину'
    )!;
    const total = () => projectDetail(cart.projectId, 'all').totals[0]!.amountMinor;
    const before = total();
    const snapshot = buildBackup().tables;
    moveTask(cart.id, 'done', 0);
    moveTask(cart.id, 'done', 0);
    assert.equal(total(), before + 500000);
    moveTask(cart.id, 'doing', 0);
    assert.equal(total(), before);
    const after = buildBackup().tables;
    assert.deepEqual(after.payments, snapshot.payments);
    assert.deepEqual(after.reports, snapshot.reports);
    const original = listClients()[0]!;
    updateClientNote(original.id, 'Проверка сброса демо');
    assert.equal(listClients()[0]!.note, 'Проверка сброса демо');
    const copy = join(app.getPath('userData'), 'smoke-backup.json');
    writeBackup(copy);
    assert.equal(importBackup(readBackup(copy).backup).snapshot, '');
    await run(`document.querySelector('[aria-label="Сбросить деморежим"]').click()`);
    await waitFor(`document.querySelector('dialog .studio-primary')`);
    const loaded = new Promise<void>((resolve) =>
      window.webContents.once('did-finish-load', () => resolve())
    );
    await run(`document.querySelector('dialog .studio-primary').click()`);
    await loaded;
    await waitFor(`document.body.innerText.includes('Адаптировать корзину')`);
    assert.equal(listClients()[0]!.note, original.note);
    assert.deepEqual(checkExamples(), stats);
    assert.deepEqual(errors, []);
    writeFileSync(
      report,
      JSON.stringify({ ok: true, ...stats, fixedPrice: true, reset: true, errors }, null, 2)
    );
    await run(`document.querySelector('.demo-bar button:last-child').click()`);
  } catch (error) {
    writeFileSync(
      report,
      JSON.stringify(
        { ok: false, errors, error: String(error), stack: (error as Error).stack },
        null,
        2
      )
    );
    app.exit(1);
  }
}
