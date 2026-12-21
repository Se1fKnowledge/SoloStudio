import assert from 'node:assert/strict';
import type { BrowserWindow } from 'electron';
import { addDays, dayKey, startOfDay } from '../../src/shared/dates';
import { buildBackup } from '../services/backup';
import { createProject, createTask, listClients } from '../services/catalog';
import { listPlan, movePlanRow } from '../services/plan';
import { moveTask } from '../services/board';
import { createManualSession } from '../services/sessions';
import { issueReport, revokeReport } from '../services/reports';

/** Выполняется после сценария создания задач в новом временном профиле. */
export async function planningChecks(window: BrowserWindow) {
  const client = listClients()[0];
  assert.ok(client);
  const project = createProject({
    clientId: client.id,
    name: 'Порядок работ',
    note: '',
    currency: 'RUB',
    billingMode: 'hourly',
    rate: '1000',
    fixedFee: '',
    budget: '',
    startsOn: null,
    endsOn: null
  });
  const projectId = project.id;
  const filter = { projectId, includeDone: true };
  const titles = [
    'Задача 2',
    'Задача 1',
    'Задача 3',
    'Сдача проекта',
    'Планирование проекта',
    'Анализ проекта'
  ];
  const today = dayKey(Date.now());
  const add = (title: string, index: number) =>
    createTask({
      projectId,
      title,
      description: '',
      status: index === 2 ? 'done' : 'todo',
      priority: 'normal',
      isBillable: true,
      estimateMinutes: null,
      fixedPrice: '',
      plannedFrom: index === 1 || index === 3 ? null : addDays(today, index),
      plannedTo: index === 1 || index === 3 ? null : addDays(today, index + 2)
    });
  const created = titles.map(add);
  const order = () => listPlan(filter).map((row) => row.title);
  assert.deepEqual(order(), titles);
  const other = listPlan({ projectId: null, includeDone: true }).find(
    (row) => row.projectId !== projectId
  );
  assert.ok(other);
  const first = created[0]!;
  const hidden = created[2]!;
  // Отдельная запись вне текущей недели для проверки списка отозванных отчётов.
  const past = addDays(today, -40);
  const startedAt = startOfDay(past) + 3600000;
  createManualSession({
    taskId: first.id,
    projectId,
    note: 'Пробный отрезок',
    isBillable: true,
    startedAt,
    endedAt: startedAt + 3600000,
    amount: '',
    tagIds: []
  });
  const issued = issueReport({
    projectId,
    range: { from: past, to: past },
    includeNonBillable: false
  });
  assert.ok(issued.reportId);
  revokeReport(issued.reportId);
  const before = buildBackup().tables;
  assert.throws(
    () =>
      movePlanRow({
        id: first.id,
        targetId: other.id,
        placement: 'after',
        filter: { projectId: null, includeDone: true }
      }),
    /одного проекта/
  );
  assert.throws(
    () =>
      movePlanRow({
        id: first.id,
        targetId: hidden.id,
        placement: 'before',
        filter: { ...filter, includeDone: false }
      }),
    /видимые задачи/
  );
  assert.deepEqual(buildBackup().tables, before);

  // В настоящем окне проверяем мост, перетаскивание и клавиатуру. У календарной
  // полосы до и после перемещения должны совпасть обе горизонтальные границы.
  await window.webContents.executeJavaScript(`(async () => {
    const project = ${JSON.stringify(projectId)};
    const ids = ${JSON.stringify(created.map((row) => row.id))};
    const sleep = () => new Promise(resolve => setTimeout(resolve, 50));
    const wait = async (probe, label) => {
      for (let n = 0; n < 80; n++) {
        const found = probe();
        if (found) return found;
        await sleep();
      }
      throw new Error('План и фильтры — ' + label + ': ' + document.querySelector('main').innerText.slice(0, 400));
    };
    const find = (label) => document.querySelector('[aria-label="' + label + '"]');
    const click = async (label, area = document.querySelector('main')) => {
      (await wait(() => [...area.querySelectorAll('button')].find(
        b => b.textContent.trim() === label && !b.disabled), label)).click();
      await sleep();
    };
    const open = label => click(label, document.querySelector('.sidebar'));
    const enter = async (label, value) => {
      const field = await wait(() => find(label) && (!(find(label) instanceof HTMLSelectElement) ||
        [...find(label).options].some(opt => opt.value === value)) && find(label), label);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles:true }));
      await sleep();
    };
    const rows = () => [...document.querySelectorAll('[data-plan-row]')].filter(el => ids.includes(el.dataset.planRow));
    const order = () => rows().map(el => ids.indexOf(el.dataset.planRow)).join('');
    const expect = expected => wait(() => order() === expected, 'ожидался порядок ' + expected + ', получен ' + order());
    const row = i => rows().find(el => el.dataset.planRow === ids[i]);
    const handle = i => row(i).querySelector('button[draggable="true"]');
    const bar = i => {
      const rect = row(i).querySelector('[title="Снять с плана"]').parentElement.getBoundingClientRect();
      return [rect.x, rect.width].join('/');
    };
    const key = async (i, key) => {
      const button = await wait(() => handle(i), 'ручка строки');
      button.focus();
      button.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key }));
      await sleep();
    };
    const checkbox = label => [...document.querySelectorAll('label')].find(el => el.innerText.includes(label)).querySelector('input');

    await open('План');
    await enter('Проект на плане', project);
    await expect('01345');
    checkbox('скрыть готовые').click();
    await expect('012345');
    const geometry = bar(4);
    const grip = handle(4);
    const transfer = new DataTransfer();
    const send = (el, type) => el.dispatchEvent(new DragEvent(type, {
      bubbles:true, cancelable:true, dataTransfer:transfer, clientY:row(0).getBoundingClientRect().top + 2
    }));
    send(grip, 'dragstart');
    await sleep();
    send(row(0), 'dragover');
    send(row(0), 'drop');
    send(grip, 'dragend');
    await expect('401235');
    if (bar(4) !== geometry) throw new Error('Полоса на календаре сдвинулась');
    await key(5, 'Home');
    await expect('540123');
    await key(1, 'ArrowUp');
    await expect('541023');
    checkbox('только без дат').click();
    await expect('13');
    await key(1, 'End');
    await expect('31');
    checkbox('только без дат').click();
    await expect('543021');
    checkbox('только без дат').click();
    await expect('31');
    await key(1, 'ArrowUp');
    await expect('13');

    await open('Задачи');
    await wait(() => document.querySelectorAll('.task-card').length > 6, 'общая доска без фильтров Ганта');
    await enter('Фильтр по проекту', project);
    await enter('Фильтр по статусу', 'done');
    await wait(() => document.querySelectorAll('.task-card').length === 1, 'канбан проекта и статуса');
    await click('Список');
    await wait(() => document.querySelectorAll('.task-row').length > 6 && !find('Фильтр по проекту').value, 'независимый список');
    await enter('Поиск задач', 'нет такой задачи');
    await wait(() => document.body.innerText.includes('По выбранным условиям задач нет'), 'пустой поиск');
    await click('Доска');
    await wait(() => find('Фильтр по статусу').value === 'done' && !find('Поиск задач').value, 'возврат на доску');
    await open('План');
    await expect('13');
    await click('Сбросить');
    await expect('541023');
    await wait(() => !find('Проект на плане').value && document.querySelectorAll('[data-plan-row]').length > 6, 'сброс плана');
    await open('Задачи');
    await wait(() => find('Фильтр по проекту').value === project && document.querySelectorAll('.task-card').length === 1, 'сброс плана не меняет доску');
    await click('Сбросить');
    await click('Список');
    await wait(() => find('Поиск задач').value === 'нет такой задачи', 'поиск сохранён отдельно');
    await click('Сбросить');
    await wait(() => document.querySelectorAll('.task-row').length > 6, 'сброс списка');
    await click('Доска');

    await open('Проекты');
    await enter('Проект или клиент', 'порядок работ');
    const projectButton = await wait(() => [...document.querySelectorAll('main button')].find(b => b.innerText.includes('Порядок работ')), 'поиск проекта');
    projectButton.click();
    const nav = await wait(() => document.querySelector('main nav'), 'меню проекта');
    await click('Таймлайн', nav);
    await expect('54103');
    if (find('Проект на плане')) throw new Error('Повторный выбор проекта в проекте');
    await click('Сбросить');
    await expect('541023');
    await click('Доска', nav);
    if (find('Фильтр по проекту')) throw new Error('Повторный выбор проекта на доске');
    await enter('Фильтр по статусу', 'doing');
    await wait(() => document.body.innerText.includes('По выбранным условиям задач нет'), 'пустой фильтр проекта');
    await click('Задачи', nav);
    await wait(() => !find('Фильтр по статусу').value && document.body.innerText.includes('Задача 1'), 'список проекта независим');
    await enter('Поиск задач', 'анализ проекта');
    await wait(() => !document.body.innerText.includes('Задача 1'), 'поиск внутри проекта');
    await click('Сбросить');
    await click('К списку');
    (await wait(() => find('Фильтр: Статус'), 'фильтр в заголовке статуса')).click();
    const statusPopup = await wait(() => document.querySelector('.project-filter-popover'), 'меню статусов проекта');
    const completeStatus = await wait(() => [...statusPopup.querySelectorAll('label')].find(l=>l.textContent.trim()==='Завершён')?.querySelector('input'), 'флажок завершённых проектов');
    completeStatus.click();
    await wait(() => completeStatus.checked && find('Снять: Завершён') && document.body.innerText.includes('По выбранным условиям проектов нет'), 'состояние проекта');
    await click('Закрыть', statusPopup);
    await click('Сбросить');
    await open('Клиенты');
    await enter('Имя или контакт', 'Несуществующий клиент');
    await wait(() => document.body.innerText.includes('По вашему запросу клиентов нет'), 'поиск клиента');
    await click('Сбросить');
    await wait(() => !find('Имя или контакт').value, 'сброс поиска клиента');

    await open('Деньги');
    await click('неделя');
    await enter('Вид операции', 'expense');
    await wait(() => document.body.innerText.includes('Операций выбранного вида за период нет'), 'скрыты поступления');
    await open('Отчёты');
    await enter('Проект', project);
    await wait(() => document.body.innerText.includes('скрыть отозванные'), 'список отчётов');
    checkbox('скрыть отозванные').click();
    await wait(() => document.body.innerText.includes('Все отчёты проекта отозваны'), 'фильтр отчётов');
    await click('Сбросить');
    await wait(() => document.body.innerText.includes('· отозван'), 'возврат отозванного отчёта');
    await open('Деньги');
    await wait(() => find('Вид операции').value === 'expense', 'фильтр операций сохранён');
    await click('Сбросить');
    await wait(() => !find('Вид операции').value &&
      find('Вид операции').closest('section').innerText.includes('Аванс'), 'возврат поступления после сброса');

    await open('Время');
    await wait(() => document.querySelector('[data-session]'), 'исходная неделя');
    await enter('Проект в учёте времени', project);
    await enter('Задача в учёте времени', ids[0]);
    await wait(() => !document.querySelector('[data-session]') && document.body.innerText.includes('По выбранным условиям за неделю записей нет'), 'пустая выборка времени');
    if (document.querySelector('.timer-panel select').value) throw new Error('Фильтр изменил таймер');
    await click('Список отрезков');
    await wait(() => !find('Проект в учёте времени').value && document.body.innerText.includes('Первый вариант макета'), 'независимый журнал дня');
    await enter('Проект в учёте времени', 'none');
    await wait(() => document.body.innerText.includes('По выбранным условиям за день записей нет'), 'пустой фильтр дня');
    if (document.body.innerText.includes('подтвердить все')) throw new Error('Возможность подтвердить скрытые записи');
    await click('Сбросить');
    await wait(() => document.body.innerText.includes('Первый вариант макета'), 'возврат отрезка за день');
    await click('Сетка недели');
    await wait(() => find('Задача в учёте времени').value === ids[0], 'возврат к фильтру недели');
    await click('Сбросить');
    await wait(() => document.querySelector('[data-session]'), 'возврат записей после сброса');
    await open('План');
    await expect('541023');
  })()`);

  const expected = [5, 4, 1, 0, 2, 3].map((index) => titles[index]);
  assert.deepEqual(order(), expected);
  const after = buildBackup().tables;
  for (const [position, title] of expected.entries()) {
    const row = before.tasks?.find((task) => task.project_id === projectId && task.title === title);
    assert.ok(row);
    row.plan_order = position;
  }
  // Все поля, кроме фактически переставленных позиций, вплоть до дат,
  // начислений, выданных отчётов и порядка канбана, должны совпадать.
  assert.deepEqual(after, before);
  moveTask(first.id, 'doing', 0);
  assert.deepEqual(order(), expected);
  add('Следующая задача', 6);
  assert.deepEqual(order(), [...expected, 'Следующая задача']);
  return { order: expected, filters: true, dates: true, otherRecordsUnchanged: true };
}
