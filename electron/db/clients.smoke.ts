import assert from 'node:assert/strict';
import { join } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { AVATAR_LIMIT, contactUrl, externalUrl } from '../../src/shared/client-profile';
import { buildBackup, readBackup, writeBackup } from '../services/backup';
import { rawConnection } from './index';
import { listClientCards } from '../services/overview';
import { addDays, dayKey, startOfDay } from '../../src/shared/dates';
import { createClient, listClients } from '../services/catalog';

/** Только workflow в новой временной базе. Адреса проверяем без внешних переходов. */
export async function clientChecks(window: BrowserWindow) {
  const legacy = createClient({
    name: 'Бюро «Маяк»',
    contact: 'Ирина, tg: @mayak, звонить после 12',
    links: 'https://example.com/план\njavascript:alert(1)\nПримечание к ссылке',
    avatar: null,
    note: 'Старая заметка',
    tagIds: []
  });
  const before = buildBackup().tables;
  for (const url of [
    'file:///tmp/test',
    'javascript:1',
    'data:text/html,test',
    'mailto:a@b.io?bcc=x',
    'tel:+12;456',
    'https://a@b.io'
  ]) {
    assert.equal(externalUrl(url), null);
  }
  assert.equal(contactUrl({ type: 'telegram', value: 'https://t.me.example.com/test' }), null);
  assert.equal(
    contactUrl({ type: 'instagram', value: 'https://www.instagram.com/test.user/' }),
    'https://instagram.com/test.user'
  );

  const result = await window.webContents.executeJavaScript(`(async () => {
    const sleep = () => new Promise(resolve => setTimeout(resolve, 40));
    const wait = async (probe, label) => {
      for (let i = 0; i < 110; i++) {
        const value = probe();
        if (value) return value;
        await sleep();
      }
      throw new Error('Клиенты — ' + label + ' ' + (document.querySelector('[role=alert]')?.innerText || ''));
    };
    const main = document.querySelector('main');
    const find = label => document.querySelector('[aria-label="' + label + '"]');
    const modal = () => document.querySelector('dialog[open]');
    const click = async (label, area = main) => {
      (await wait(() => [...area.querySelectorAll('button')].find(
        b => b.textContent.trim() === label && !b.disabled), label)).click();
      await sleep();
    };
    const enter = async (label, value) => {
      const field = await wait(() => find(label), label);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      await sleep();
    };
    const card = async name => {
      (await wait(() => [...main.querySelectorAll('button')].find(b => b.textContent.includes(name)), name)).click();
      await wait(() => [...main.querySelectorAll('h1')].some(h => h.textContent === name), 'карточка ' + name);
    };
    const save = async () => {
      await click('Сохранить', modal());
      await wait(() => !modal(), 'сохранение карточки');
    };

    await click('Клиенты', document.querySelector('.sidebar'));
    await click('всё время');
    const comparison = find('Сравнение клиентов');
    for (const name of ['Студия «Север»', 'Проба']) {
      const row = await wait(() => [...comparison.querySelectorAll('.client-ledger-row')]
        .find(button => button.textContent.includes(name)), 'строка клиента');
      if (!row.innerText.includes('Проектов:') || !row.querySelector('.client-ledger-cell'))
        throw new Error('Нет совместного сравнения денег и времени по клиенту');
    }
    await card('Бюро «Маяк»');
    if (!find('Контакты').textContent.includes('Ирина, tg: @mayak, звонить после 12') ||
        find('Ссылки').querySelectorAll('a').length !== 1 || !find('Ссылки').innerText.includes('Примечание к ссылке'))
      throw new Error('Потеряны старые данные или небезопасная ссылка стала активной');
    await click('Изменить');
    await save();
    await click('К списку');
    await card('Студия «Север»');
    await click('Изменить');
    const file = modal().querySelector('input[type=file]');
    const choose = blob => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'avatar.png', {type:'image/png'}));
      file.files = transfer.files;
      file.dispatchEvent(new Event('change', {bubbles:true}));
    };
    // Большой PNG с шумом по краям и чётким центром для проверки обрезки.
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    const band = ctx.createImageData(280, 640);
    for (let i = 0; i < band.data.length; i += 65536) crypto.getRandomValues(band.data.subarray(i, i + 65536));
    ctx.putImageData(band, 0, 0);
    ctx.putImageData(band, 920, 0);
    ctx.fillStyle = '#416bb4';
    ctx.fillRect(280, 0, 640, 640);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 285px sans-serif';
    ctx.fillText('С', 600, 422);
    const original = await new Promise(resolve => canvas.toBlob(resolve));
    if (original.size <= 512 * 1024) throw new Error('Слишком маленькое тестовое фото');
    choose(original);
    const image = await wait(() => modal().querySelector('img')?.naturalWidth && modal().querySelector('img'), 'обработка фото');
    const preview = image.src;
    if (image.naturalWidth !== 512 || image.naturalHeight !== 512) throw new Error('Размер фото');
    choose('broken image');
    await wait(() => modal().querySelector('[role=alert]'), 'сообщение о повреждённом фото');
    if (image.src !== preview) throw new Error('Предыдущее фото потеряно');
    choose(original);
    await wait(() => !file.disabled && !modal().querySelector('[role=alert]'), 'повторная загрузка');

    const contacts = [
      ['phone', '+7 (900) 000-00-00', 'tel:+79000000000'],
      ['email', 'team@example.com', 'mailto:team@example.com'],
      ['telegram', '@north_design', 'https://t.me/north_design'],
      ['whatsapp', '+7 (900) 000-00-01', 'https://wa.me/79000000001'],
      ['instagram', '@north.design', 'https://instagram.com/north.design'],
      ['other', 'Координатор Анна', null]
    ];
    for (const [i, [type, value]] of contacts.entries()) {
      await click('Добавить контакт', modal());
      await enter('Тип контакта ' + (i + 1), type);
      await enter('Контакт ' + (i + 1), value);
    }
    await click('Добавить ссылку', modal());
    await enter('Название ссылки 1', 'Договор');
    await enter('Адрес ссылки 1', 'file:///tmp/test');
    await click('Сохранить', modal());
    await wait(() => find('Адрес ссылки 1')?.validationMessage.includes('https://'), 'отклонение локальной ссылки');
    const invalid = find('Адрес ссылки 1').getBoundingClientRect();
    if (invalid.top < modal().querySelector('.modal-head').getBoundingClientRect().bottom ||
        invalid.bottom > modal().querySelector('.form-actions').getBoundingClientRect().top ||
        modal().scrollWidth > modal().clientWidth + 1) throw new Error('Ошибка скрыта или форма шире окна');
    await enter('Адрес ссылки 1', 'https://example.com/doc');
    await click('Добавить ссылку', modal());
    await enter('Категория ссылки 2', 'files');
    await enter('Название ссылки 2', 'Макеты');
    await enter('Адрес ссылки 2', 'https://example.com/design');
    await save();
    await wait(() => find('Контакты')?.children.length === contacts.length, 'контакты после сохранения');
    for (const [i, [, value, url]] of contacts.entries()) {
      const li = find('Контакты').children[i];
      const a = li.querySelector('a');
      if (!li.querySelector('svg') || !li.innerText.includes(value) ||
          (a?.getAttribute('href') ?? null) !== url || (a && a.target !== '_blank'))
        throw new Error('Неверный контакт ' + value);
    }
    const links = find('Ссылки');
    if (!links.innerText.includes('Документы') || !links.innerText.includes('Файлы') ||
        links.querySelector('a[href="https://example.com/design"]')?.textContent !== 'Макеты' ||
        links.innerText.includes('https://')) throw new Error('Группы и названия ссылок');

    await click('Добавить заметку');
    await enter('Текст заметки', 'Показываем макеты по четвергам. Согласование через Анну.');
    await click('Сохранить заметку');
    await click('Изменить заметку');
    await enter('Текст заметки', 'Не сохранять');
    await click('Отмена', find('Заметка'));
    await click('Изменить');
    find('Удалить контакт 6').click();
    await sleep();
    find('Удалить ссылку 1').click();
    await sleep();
    await click('Добавить ссылку', modal());
    await enter('Категория ссылки 2', 'requirements');
    await enter('Название ссылки 2', 'Бриф');
    await enter('Адрес ссылки 2', 'https://example.com/brief');
    await save();
    await click('К списку');
    await enter('Имя или контакт', 'NORTH_DESIGN');
    await wait(() => main.innerText.includes('Показано 1 из'), 'поиск по третьему контакту');
    await card('Студия «Север»');
    await wait(() => find('Заметка')?.innerText.includes('Согласование через Анну.') &&
      find('Контакты')?.children.length === 5 && find('Ссылки')?.innerText.includes('Бриф') &&
      !find('Ссылки').innerText.includes('Договор') && main.querySelector('img')?.naturalWidth === 512,
      'повторное открытие, удаление строк, отдельная заметка и фото');
    return { originalBytes: original.size, avatarLength: preview.length, contacts: true, links: true, note: true, comparison: true };
  })()`);
  const clients = listClients();
  assert.deepEqual(
    clients.find((row) => row.id === legacy.id),
    legacy
  );
  const saved = clients.find((row) => row.name === 'Студия «Север»');
  assert.ok(saved && saved.avatar && saved.avatar.length <= AVATAR_LIMIT);
  assert.equal(saved.contacts?.length, 5);
  assert.deepEqual(
    saved.resources?.map((row) => row.category),
    ['files', 'requirements']
  );
  const path = join(app.getPath('userData'), 'client-backup.json');
  writeBackup(path);
  const after = readBackup(path).backup.tables;
  before.clients = before.clients?.filter((row) => row.id !== saved.id) ?? [];
  after.clients = after.clients?.filter((row) => row.id !== saved.id) ?? [];
  assert.deepEqual(after, before);
  return result;
}

/** Вызов после остальных экранов. Реальная база не используется: --smoke-renderer со своим профилем. */
export async function clientCashChecks(window: BrowserWindow) {
  const db = rawConnection();
  const today = dayKey(Date.now());
  const old = addDays(today, -20);
  const later = addDays(today, -10);
  const future = addDays(today, 4);
  const putClient = db.prepare('INSERT INTO clients (id,name,created_at) VALUES (?,?,1)');
  const putProject = db.prepare(
    'INSERT INTO projects (id,client_id,name,currency,created_at,archived_at) VALUES (?,?,?,?,1,?)'
  );
  const putSession = db.prepare(
    'INSERT INTO work_sessions (id,project_id,started_at,ended_at,minutes,amount_minor,currency,created_at) VALUES (?,?,?,?,60,?,? ,1)'
  );
  const putPayment = db.prepare(
    'INSERT INTO payments (id,project_id,paid_on,amount_minor,currency,created_at) VALUES (?,?,?,?,?,1)'
  );
  const putExpense = db.prepare(
    "INSERT INTO expenses (id,project_id,title,spent_on,amount_minor,currency,created_at) VALUES (?,?,'Тестовый расход',?,?,?,1)"
  );
  putClient.run('cash-client', 'Кассовая сводка · основной');
  putClient.run('cash-unrelated', 'Кассовая сводка · другой');
  putProject.run('cash-rub', 'cash-client', 'Проект в рублях', 'RUB', null);
  putProject.run('cash-usd', 'cash-client', 'Проект в долларах', 'USD', null);
  putProject.run('cash-archive', 'cash-client', 'Архивный проект', 'RUB', 1);
  putProject.run('cash-other', 'cash-unrelated', 'Другие деньги', 'RUB', null);
  putSession.run(
    'cash-session',
    'cash-rub',
    startOfDay(old),
    startOfDay(old) + 3600000,
    1200000,
    'RUB'
  );
  putSession.run(
    'cash-session-usd',
    'cash-usd',
    startOfDay(old),
    startOfDay(old) + 3600000,
    100000,
    'USD'
  );
  putPayment.run('cash-before', 'cash-rub', old, 100000, 'RUB');
  putPayment.run('cash-pay', 'cash-rub', later, 650000, 'RUB');
  putPayment.run('cash-pay-archive', 'cash-archive', later, 30000, 'RUB');
  putPayment.run('cash-future', 'cash-rub', future, 500000, 'RUB');
  putPayment.run('cash-pay-usd', 'cash-usd', later, 120000, 'USD');
  putPayment.run('cash-pay-other', 'cash-other', later, 9000000, 'RUB');
  putExpense.run('cash-exp', 'cash-rub', later, 200000, 'RUB');
  const history = listClientCards({ from: old, to: old }).find((c) => c.id === 'cash-client')!;
  assert.equal(history.awaitingAsOf, old);
  assert.deepEqual(
    history.awaiting.find((r) => r.currency === 'RUB'),
    { currency: 'RUB', amountMinor: 1100000 }
  );
  const latest = listClientCards('all').find((c) => c.id === 'cash-client')!;
  assert.equal(latest.awaitingAsOf, today);
  assert.deepEqual(latest.awaiting, [{ currency: 'RUB', amountMinor: 450000 }]);
  assert.equal(latest.received.find((r) => r.currency === 'RUB')?.amountMinor, 750000);
  await window.webContents.executeJavaScript(`(async()=>{
    const main=document.querySelector('main');
    const wait=async(f,label)=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,45));}throw Error(label+' '+main.innerText.slice(-275));};
    const pick=(root,label)=>[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
    (await wait(()=>pick(document.querySelector('.sidebar'),'Клиенты'),'клиенты')).click();
    (await wait(()=>pick(main,'всё время'),'всё время')).click();
    const ledger=()=>main.querySelector('[aria-label="Сравнение клиентов"]');
    const input=await wait(()=>main.querySelector('input[aria-label="Имя или контакт"]'),'поиск клиентов');
    const reset=pick(main,'Сбросить');
    if(reset)reset.click();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Кассовая сводка');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    const row=(id='cash-client')=>ledger()?.querySelector('[data-client-id="'+id+'"]');
    const fixtures=()=>['cash-client','cash-unrelated'].every(id=>row(id)) &&
      ledger().querySelectorAll('[data-client-id]').length===2;
    const visibleState=()=>[...ledger().querySelectorAll('[data-client-id]')].map(r=>{
      const time=r.querySelector('[data-worked-minutes]');
      return [r.dataset.clientId,time?.dataset.workedMinutes,time?.querySelector('[data-time="true"] span')?.style.width??''];
    }).sort((a,b)=>a[0].localeCompare(b[0]));
    const matchingAmount=(el,text)=>el?.textContent.replace(/\\u00a0|\\u202f/g,' ').includes(text);
    await wait(()=>fixtures()&&matchingAmount(row(),'12 000'),'оба клиента и начисления в исходном списке');
    const original=visibleState();
    if(!original.some(([id,minutes,bar])=>id==='cash-client'&&minutes==='120'&&bar==='100%'))
      throw Error('Фикстура времени: '+JSON.stringify(original));
    pick(ledger(),'Получено').click();
    await wait(()=>matchingAmount(row(),'7 500')&&matchingAmount(row(),'1 200')&&matchingAmount(row(),'4 500'),
      'поступления, остаток и разделение валют');
    if(JSON.stringify(visibleState())!==JSON.stringify(original))
      throw Error('Переход к поступлениям изменил часы или набор клиентов');
    const rub=pick(ledger(),'RUB');
    if(rub.getAttribute('aria-pressed')!=='true')rub.click();
    await wait(()=>rub.getAttribute('aria-pressed')==='true'&&row('cash-unrelated').querySelector('[data-time="false"]'),
      'у второго клиента есть полоса RUB');
    pick(ledger(),'USD').click();
    await wait(()=>pick(ledger(),'USD')?.getAttribute('aria-pressed')==='true','валюта списка');
    const switched=visibleState();
    if(JSON.stringify(switched)!==JSON.stringify(original))
      throw Error('Смена валюты изменила часы или набор клиентов: '+JSON.stringify({original,switched}));
    if(row('cash-unrelated').querySelector('[data-time="false"]') || !matchingAmount(row('cash-unrelated'),'90 000'))
      throw Error('При USD полоса RUB должна исчезнуть, но собственная сумма клиента должна остаться');
    row().click();
    const chart=()=>main.querySelector('[aria-label="Денежный результат по клиенту"]');
    await wait(()=>matchingAmount(chart(),'7 800')&&matchingAmount(chart(),'5 800'),'реальные деньги клиента и архив');
    if(matchingAmount(chart(),'90 000')||!matchingAmount(chart(),'2 000'))throw Error('неверная область расходов или платежей');
    pick(chart(),'USD').click();
    await wait(()=>matchingAmount(chart(),'1 200')&&!matchingAmount(chart(),'7 800'),'валюта графика');
    if(!main.innerText.includes('Проекты клиента'))throw Error('прежняя структура карточки не сохранилась');
  })()`);

  // sendInputEvent не доставляет клавиатуру в скрытое окно. Показываем только
  // временное окно этой фазы smoke и проверяем настоящее перемещение фокуса.
  const wasVisible = window.isVisible();
  try {
    if (!wasVisible) window.show();
    window.focus();
    window.webContents.focus();
    const periods = (await window.webContents.executeJavaScript(`(async()=>{
      const root=document.querySelector('[aria-label="Денежный результат по клиенту"]');
      const currencies=root.querySelectorAll('[aria-label="Валюта графика клиента"] button');
      const points=[...root.querySelectorAll('button[data-cash-point]')];
      const previous=currencies[currencies.length-1];
      if(!previous||points.length<2||points[0].tabIndex!==0||points[1].tabIndex!==-1)
        throw Error('У графика нет двух периодов или единой точки входа с клавиатуры');
      for(let n=0;n<100&&!document.hasFocus();n++)await new Promise(r=>setTimeout(r,40));
      if(!document.hasFocus())throw Error('Окно не получило клавиатурный фокус');
      previous.focus();
      if(document.activeElement!==previous)throw Error('Перед Tab валюта не получила фокус');
      return points.slice(0,2).map(point=>point.dataset.cashPoint);
    })()`)) as [string, string];

    const key = (keyCode: 'Tab' | 'Right') => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    const checkPoint = async (date: string, label: string) => {
      await window.webContents.executeJavaScript(`(async()=>{
        const date=${JSON.stringify(date)}, label=${JSON.stringify(label)};
        const readout=()=>document.querySelector('.client-cash-readout');
        for(let i=0;i<100;i++){
          if(document.activeElement?.getAttribute('data-cash-point')===date&&
            readout()?.getAttribute('data-cash-period')===date&&
            readout().innerText.includes('накопленная разница'))return;
          await new Promise(r=>setTimeout(r,40));
        }
        throw Error(label+' не показал данные '+date+
          '; фокус: '+(document.activeElement?.outerHTML.slice(0,180)??'нет')+
          '; подсказка: '+(readout()?.innerText??'нет'));
      })()`);
    };
    key('Tab');
    await checkPoint(periods[0], 'Tab');
    key('Right');
    await checkPoint(periods[1], 'Стрелка вправо');
  } finally {
    if (!wasVisible) window.hide();
  }
  return {
    mode: true,
    multiCurrency: true,
    asOf: true,
    archive: true,
    clientScope: true,
    keyboard: true
  };
}
