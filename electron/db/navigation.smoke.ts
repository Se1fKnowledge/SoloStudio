import assert from 'node:assert/strict';
import type { BrowserWindow } from 'electron';
import { TAG_SCOPES } from '../../src/shared/ipc-api';
import { buildBackup, importBackup } from '../services/backup';
import { startOfDay } from '../../src/shared/dates';
import { createClient, createProject, listClients } from '../services/catalog';
import { createManualSession } from '../services/sessions';
import { listClientCards, setProjectCompleted } from '../services/overview';
import { listTags, removeTag, saveTag, tagsByOwner } from '../services/tags';

/** Проверка импорта старого общего тега в свежем профиле workflow. */
function legacyTagChecks(): void {
  const backup = buildBackup();
  const before = backup.tables;
  const legacy = { name: 'Печать', id: 'legacy-tag', colour: '#139cb9', created_at: 123 };
  before.tags!.push(legacy);
  const owners = {
    client: 'clients',
    project: 'projects',
    task: 'tasks',
    session: 'work_sessions'
  };
  for (const scope of TAG_SCOPES) {
    const id = before[owners[scope]]![0]!.id;
    before[scope + '_tags']!.push({ [scope + '_id']: id, tag_id: legacy.id });
  }
  importBackup(backup);
  const tags = TAG_SCOPES.map((scope) => {
    const owner = String(before[owners[scope]]![0]!.id);
    const tag = tagsByOwner(scope, [owner])
      .get(owner)
      ?.find((t) => t.name === legacy.name);
    assert.ok(tag);
    assert.equal(tag.colour, legacy.colour);
    assert.equal(tag.outlined, false);
    return tag;
  });
  assert.equal(new Set(tags.map((t) => t.id)).size, 4);
  assert.equal(tags[3]!.id, legacy.id);
  const input = { name: '  ПЕЧАТЬ ', colour: '#abc123', outlined: true };
  assert.equal(saveTag('task', null, input).id, tags[2]!.id);
  assert.throws(() => removeTag('client', tags[2]!.id));
  const count = listClients().length;
  assert.throws(
    () =>
      createClient({
        name: 'Чужой каталог',
        contact: '',
        links: '',
        note: '',
        avatar: null,
        tagIds: [tags[2]!.id]
      }),
    /другому каталогу/
  );
  assert.equal(listClients().length, count);
  removeTag('client', tags[0]!.id);
  assert.ok(!listTags('client').some((t) => t.id === tags[0]!.id));
  assert.ok(listTags('project').some((t) => t.id === tags[1]!.id));
  assert.ok(listTags('task').some((t) => t.id === tags[2]!.id));
  assert.notEqual(saveTag('client', null, input).id, tags[0]!.id);
  const after = buildBackup().tables;
  for (const name of Object.keys(before)) {
    if (name !== 'tags' && !name.endsWith('_tags'))
      assert.deepEqual(after[name], before[name], name);
  }
}

/** Валюты не складываются, неоплачиваемое время тоже входит в знаменатель. */
function clientFilterChecks(): void {
  const client = createClient({
    name: 'Мастерская',
    contact: '',
    links: '',
    note: '',
    avatar: null,
    tagIds: []
  });
  const day = '2024-02-29';
  for (const [currency, rate, hour] of [
    ['RUB', '1500', 9],
    ['USD', '40', 11]
  ] as const) {
    const project = createProject({
      clientId: client.id,
      name: 'Проект в ' + currency,
      note: '',
      currency,
      billingMode: 'hourly',
      rate,
      fixedFee: '',
      budget: '',
      startsOn: null,
      endsOn: null
    });
    for (const billable of [true, false]) {
      const startedAt = startOfDay(day) + hour * 3600000 + (billable ? 0 : 1800000);
      createManualSession({
        projectId: project.id,
        taskId: null,
        startedAt,
        endedAt: startedAt + 1800000,
        isBillable: billable,
        note: '',
        amount: '',
        tagIds: []
      });
    }
    setProjectCompleted(project.id, true);
  }
  const row = listClientCards({ from: day, to: day }).find((card) => card.id === client.id);
  assert.ok(row);
  assert.equal(row.activeProjectsCount, 0);
  assert.equal(row.minutes, 120);
  assert.deepEqual(Object.fromEntries(row.hourly.map((r) => [r.currency, r.amountMinor])), {
    RUB: 75000,
    USD: 2000
  });
  assert.equal(row.lastTaskAt, null);
}

export async function navigationChecks(window: BrowserWindow) {
  legacyTagChecks();
  clientFilterChecks();
  const result = await window.webContents.executeJavaScript(`(async()=>{
    const sleep = () => new Promise(resolve => setTimeout(resolve, 45));
    const main = document.querySelector('main');
    const wait = async (probe, label) => {
      for (let i=0; i<80; i++) {
        const value = probe();
        if (value) return value;
        await sleep();
      }
      throw new Error('Навигация — '+label+' '+document.body.innerText.slice(-450));
    };
    const modal = () => [...document.querySelectorAll('dialog[open]')].at(-1);
    const find = (label,area=document) => area.querySelector('[aria-label="'+label+'"]');
    const click = async (label,area=main) => {
      const button=await wait(()=>[...area.querySelectorAll('button')].find(
        b=>!b.disabled && (b.textContent.trim()===label || b.getAttribute('aria-label')===label)),label);
      button.click();
      await sleep();
    };
    const enter = async (label,value,area=document) => {
      const field=await wait(()=>find(label,area),label);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement?'change':'input',{bubbles:true}));
      await sleep();
    };
    const open = label=>click(label,document.querySelector('.sidebar'));
    const dates = ()=>main.querySelector('.period-dates')?.textContent.trim();
    const choose = async value => {
      const select=find('Период');
      if(select.offsetWidth) await enter('Период',value);
      else await click([...select.options].find(opt=>opt.value===value).textContent);
    };
    const edit = 'Изменить клиента Бюро «Маяк»';
    await click('К списку');
    await click('Сбросить');
    await enter('Состояние клиента','empty');
    await wait(()=>find(edit) && !find('Изменить клиента Студия «Север»'),'клиенты без проектов');
    await enter('Состояние клиента','complete');
    await wait(()=>find('Изменить клиента Мастерская') && !find(edit) &&
      !find('Изменить клиента Студия «Север»'),'клиенты с завершёнными проектами');
    await click('Сбросить');
    await enter('Сортировка клиентов','task');
    await wait(()=>main.innerText.toLowerCase().includes('последняя задача'),'последняя задача');
    await enter('Сортировка клиентов','rate');
    await wait(()=>main.innerText.includes('неоплачиваемые часы'),'заработок за час');
    await click('USD',await wait(()=>find('Валюта сравнения'),'выбор валюты'));
    await wait(()=>main.querySelector('.catalog-entry')?.innerText.includes('Мастерская'),'сравнение в одной валюте');
    await click('Сбросить');
    await click('Новый клиент');
    await click('Отмена',modal());
    await click(edit);
    await click('Новый тег',modal());
    await enter('Новый тег','  печать  ',modal());
    await click('Выбрать тег',modal());
    await click('ПЕЧАТЬ',modal());
    await click('Новый тег',modal());
    await enter('Новый тег','Постоянный',modal());
    await click('Бирюзовый',modal());
    modal().querySelector('input[type=checkbox]').click();
    await click('Добавить тег',modal());
    await wait(()=>modal()?.querySelector('.studio-tag[data-selected=true][data-outline=true]')?.innerText.includes('Постоянный'),'обводка нового тега');
    await click('Сохранить',modal());
    const option=await wait(()=>[...(find('Тег клиента')?.options ?? [])].find(o=>o.textContent==='Постоянный'),'тег после сохранения');
    await enter('Тег клиента',option.value);
    await wait(()=>main.querySelectorAll('.catalog-entry').length===1 && find(edit),'фильтр по тегу');
    await click(edit);
    await click('Изменить тег Постоянный',modal());
    await enter('Новый тег','Партнёр',modal());
    await click('Мятный',modal());
    await click('Сохранить тег',modal());
    await click('Изменить тег Партнёр',modal());
    await wait(()=>find('Мятный',modal())?.getAttribute('aria-pressed')==='true','новый цвет');
    await click('Удалить тег',modal());
    await click('Отмена',modal());
    await click('Удалить тег',modal());
    await click('Удалить',modal());
    await wait(()=>!find('Изменить тег Партнёр'),'удаление из каталога');
    await click('Отмена',modal());
    await wait(()=>main.querySelectorAll('.catalog-entry').length>1 && !find('Тег клиента')?.value,'сброс удалённого тега');

    await choose('month');
    const month=dates();
    await click('Предыдущий период');
    if(month===dates()) throw new Error('Не сменился месяц');
    await click('Следующий период');
    if(month!==dates()) throw new Error('Не вернулся исходный месяц');
    await choose('custom');
    await enter('Год календаря','2024',modal());
    await enter('Месяц календаря','2',modal());
    await click('28.02.2024',modal());
    await click('Следующий месяц',modal());
    await click('01.03.2024',modal());
    await click('Применить',modal());
    await wait(()=>dates()==='28.02 – 01.03.2024','високосный февраль');
    const workshop=()=>[...main.querySelectorAll('.client-ledger-row')]
      .find(row=>row.innerText.includes('Мастерская'));
    await wait(()=>workshop()?.querySelector('[data-time="true"]'),'работа клиента в выбранных датах');
    await click('Следующий период');
    await wait(()=>workshop()&&!workshop().querySelector('[data-time="true"]'),'нет работы клиента за границей диапазона');
    await wait(()=>dates()==='02.03 – 04.03.2024','шаг в три дня');
    await open('Проекты');
    await wait(()=>find('Период')?.value!=='custom' && find('Список проектов'),'независимый период проектов');
    await click('Фильтры');
    const projectTag=await wait(()=>[...(find('Тег проекта')?.options ?? [])].find(o=>o.textContent==='Печать'),'тег проекта в фильтрах');
    await enter('Тег проекта',projectTag.value);
    await wait(()=>main.querySelectorAll('.catalog-entry').length===1,'отбор проекта по тегу');
    await click('Закрыть',document.querySelector('.project-filter-popover'));
    const ids=()=>[...main.querySelectorAll('[data-project-id]')].map(row=>row.dataset.projectId);
    const chosen=ids()[0];
    await click('По клиентам');
    const group=await wait(()=>main.querySelector('.project-client-heading[aria-expanded="true"]'),'группа найденного проекта');
    if(ids().length!==1||ids()[0]!==chosen)throw Error('группировка изменила результат фильтра');
    group.click();await wait(()=>group.getAttribute('aria-expanded')==='false'&&!ids().length,'сворачивание группы');
    group.click();await wait(()=>ids()[0]===chosen,'раскрытие группы');
    await click('Списком');
    await click('Сбросить');
    await click('Новый проект');
    await wait(()=>modal()?.querySelector('.studio-date'),'календарь в форме проекта');
    modal().querySelector('.studio-date').click();
    await wait(()=>modal()?.querySelector('.calendar-grid'),'выбор одной даты');
    await click('Отмена',modal());
    await click('Отмена',modal());
    await open('Время');
    await click('Список отрезков');
    await click('Свой период');
    await click('Сегодня',modal());
    await click('Применить',modal());
    await wait(()=>main.innerText.includes('Первый вариант макета'),'отрезок в своём периоде');
    await click('К дню');
    await open('План');
    await wait(()=>main.querySelector('.period-dates'),'выбор диапазона плана');
    main.querySelector('.period-dates').click();
    await wait(()=>modal()?.querySelector('.calendar-grid'),'календарь плана');
    await enter('Год календаря','2024',modal());
    await enter('Месяц календаря','1',modal());
    await click('01.01.2024',modal());
    await enter('Год календаря','2026',modal());
    await click('01.01.2026',modal());
    await click('Применить',modal());
    await wait(()=>dates()==='01.01.2024 – 01.01.2026','произвольная шкала плана');
    await click('Сегодня');
    await open('Клиенты');
    await wait(()=>dates()==='02.03 – 04.03.2024','сохранился период клиентов');
    await click('Сегодня');
    await choose('month');
    return {tags:true,oldBackup:true, filters:true, calendar:true, independentPeriods:true, timeList:true};
  })()`);
  assert.ok(!listTags('client').some((tag) => ['Постоянный', 'Партнёр'].includes(tag.name)));
  return result;
}
