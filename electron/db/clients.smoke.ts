import assert from 'node:assert/strict';
import { join } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { AVATAR_LIMIT, contactUrl, externalUrl } from '../../src/shared/client-profile';
import { buildBackup, readBackup, writeBackup } from '../services/backup';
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
    const money = find('Заработок по клиентам');
    const time = find('Время по клиентам');
    const legend = (chart, name) => [...chart.querySelectorAll('li')].find(item => item.textContent.includes(name));
    for (const name of ['Студия «Север»', 'Проба']) {
      const a = await wait(() => legend(money, name), 'доля заработка');
      const b = await wait(() => legend(time, name), 'доля времени');
      if (!a.innerText.includes('%') || !b.innerText.includes('%') ||
          !a.firstElementChild.style.backgroundColor ||
          a.firstElementChild.style.backgroundColor !== b.firstElementChild.style.backgroundColor ||
          !time.querySelector('svg circle')) throw new Error('Нет сопоставимых долей по клиенту');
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
    return { originalBytes: original.size, avatarLength: preview.length, contacts: true, links: true, note: true, shares: true };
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
