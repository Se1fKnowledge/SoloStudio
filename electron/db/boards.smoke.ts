import assert from 'node:assert/strict';
import type { BrowserWindow } from 'electron';
import { defaultBoard } from '../../src/shared/boards';
import { saveBoard } from '../services/workflow';
import { listAllProjects, createTask, updateTask, listTasks } from '../services/catalog';
import { moveTask } from '../services/board';
import { projectDetail } from '../services/overview';
import { buildBackup, importBackup } from '../services/backup';

export async function boardChecks(window: BrowserWindow) {
  const jobs = listAllProjects();
  const job = jobs.find(
    (project) => project.name === 'Мастерская' && project.billingMode === 'mixed'
  )!;
  const other = jobs.find(
    (project) => project.name === 'Мастерская' && project.billingMode === 'fixed'
  )!;
  const board = defaultBoard();
  board.lanes.splice(2, 0, { id: 'proof', name: 'У клиента', status: 'review' });
  const created = saveBoard(job.id, { ...board, id: '', name: 'Фотография' });
  assert.throws(() =>
    saveBoard(job.id, {
      ...created,
      lanes: [...board.lanes, { id: 'extra', name: 'Выдано', status: 'done' }]
    })
  );
  const input = {
    projectId: job.id,
    boardId: created.id,
    laneId: 'proof',
    title: 'Проверка колонки',
    description: '',
    status: 'review' as const,
    priority: 'normal' as const,
    isBillable: true,
    fixedPrice: '5000',
    plannedFrom: null,
    plannedTo: null,
    estimateMinutes: null
  };
  assert.throws(() => createTask({ ...input, projectId: other.id }));
  const sum = () => projectDetail(job.id, 'all').earnedMinor;
  const original = sum();
  const task = createTask(input);
  const read = () => listTasks(job.id).find((t) => t.id === task.id)!;
  assert.equal(sum(), original);
  assert.throws(() => moveTask(task.id, 'done', 0, 'proof'));
  assert.throws(() => saveBoard(job.id, { ...created, lanes: defaultBoard().lanes }));
  moveTask(task.id, 'done', 0, 'done');
  const completed = read().completedAt;
  moveTask(task.id, 'done', 0, 'done');
  assert.ok(completed);
  assert.equal(read().completedAt, completed);
  assert.equal(sum(), original + 500000);
  moveTask(task.id, 'review', 0, 'proof');
  assert.equal(sum(), original);
  const backup = buildBackup();
  const broken = structuredClone(backup);
  broken.tables.tasks!.find((row) => row.id === task.id)!.lane_id = 'done';
  assert.throws(() => importBackup(broken), /колонки/);
  importBackup(backup);
  assert.equal(read().laneId, 'proof');
  assert.equal(read().boardId, created.id);
  assert.equal(sum(), original);
  updateTask(task.id, { ...input, boardId: 'main', laneId: 'review' });
  assert.equal(read().boardId, 'main');
  assert.equal(sum(), original);
  const ui = await window.webContents.executeJavaScript(`(async()=>{
  const wait=async(test,label)=>{for(let i=0;i<80;i++){const value=test();if(value)return value;await new Promise(r=>setTimeout(r,60))}throw new Error(label+' '+document.body.innerText.slice(-350))};
  const find=label=>document.querySelector('[aria-label="'+label+'"]');
  const enter=async(label,text)=>{const field=await wait(()=>find(label),label);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,text);field.dispatchEvent(new Event(field instanceof HTMLSelectElement?'change':'input',{bubbles:true}));await new Promise(r=>setTimeout(r,80))};
  const click=async(label,root='main')=>{(await wait(()=>[...document.querySelectorAll(root+' button')].find(b=>!b.disabled&&(b.textContent.trim()===label||b.getAttribute('aria-label')===label)),label)).click();await new Promise(r=>setTimeout(r,80))};
  await click('Задачи','.sidebar');
  await click('Список');
  await click('Новое пространство');
  await enter('Проект пространства',${JSON.stringify(job.id)});
  await enter('Название пространства','Производство');
  await click('+ Добавить колонку','dialog');
  await enter('Название колонки 4','У партнёра');
  await click('Создать пространство','dialog');
  await wait(()=>document.querySelector('.task-list')?.innerText.includes('У партнёра'),'доска в списке');
  await click('Добавить задачу в «У партнёра»');
  const field=await wait(()=>document.querySelector('dialog [placeholder="Что нужно сделать?"]'),'название задачи');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Ретушь');
  field.dispatchEvent(new Event('input',{bubbles:true}));
  await click('Сохранить','dialog');
  await wait(()=>document.querySelector('.task-row')?.innerText.includes('Ретушь'),'задача на новой доске');
  await click('Доска');
  await enter('Фильтр по проекту',${JSON.stringify(job.id)});
  await wait(()=>document.querySelector('.task-board')?.innerText.includes('Ретушь'),'задача на канбане');
  const strip=await wait(()=>document.querySelector('[role="tablist"][aria-label="Рабочие пространства проекта"]'),'вкладки пространств');
  const first=await wait(()=>strip.querySelector('[role="tab"]'),'основное пространство');
  const selected=()=>strip.querySelector('[aria-selected="true"]');
  const current=await wait(()=>selected()?.textContent.trim()==='Производство'&&selected(),'подсветка текущего');
  if(current.tabIndex!==0||first.tabIndex!==-1)throw new Error('неверный порядок фокуса вкладок');
  const panel=()=>document.getElementById(selected()?.getAttribute('aria-controls'));
  if(panel()?.getAttribute('aria-labelledby')!==current.id)throw new Error('панель не подписана текущей вкладкой');
  current.focus(); current.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));
  await wait(()=>selected()===first&&document.activeElement===first,'Home переключает на первое пространство');
  await wait(()=>!document.querySelector('.task-board')?.innerText.includes('Ретушь'),'отдельные задачи пространств');
  first.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
  await wait(()=>selected()===current&&document.activeElement===current,'стрелка влево зацикливает вкладки');
  await wait(()=>document.querySelector('.task-board')?.innerText.includes('Ретушь'),'задачи пространства вернулись');
  const stripMax=strip.style.maxWidth;
  strip.style.maxWidth='100px';
  await wait(()=>strip.scrollWidth>strip.clientWidth,'узкая полоса вкладок прокручивается независимо');
  strip.style.maxWidth=stripMax;
  await click('Настроить пространство');
  const workspaceName=await wait(()=>document.querySelector('dialog [aria-label="Название пространства"]'),'редактирование выбранного пространства');
  if(workspaceName.value!=='Производство')throw new Error('настройки открыли не выбранное пространство');
  await click('Отмена','dialog');
  const area = await wait(()=>document.querySelector('.task-board'), 'область колонок');
  area.style.maxWidth='600px';
  await wait(()=>area.scrollWidth>area.clientWidth,'колонки должны прокручиваться');
  const outside=document.documentElement.scrollLeft;
  area.focus(); area.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  await wait(()=>area.scrollLeft>0,'горизонтальная прокрутка с клавиатуры');
  if(document.documentElement.scrollLeft!==outside)throw new Error('вместо колонок прокручивается окно');
  area.style.maxWidth=''; area.scrollLeft=0;
  await click('Ретушь');
  await click('Удалить','dialog');
  const confirmInput=await wait(()=>document.querySelector('dialog dialog input'),'подтверждение удаления');
  const deleteButton=[...document.querySelectorAll('dialog dialog button')].find(b=>b.textContent.trim()==='Удалить навсегда');
  if(!deleteButton?.disabled)throw new Error('удаление доступно без названия');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(confirmInput,'Ретушь!');
  confirmInput.dispatchEvent(new Event('input',{bubbles:true}));
  if(!deleteButton.disabled)throw new Error('удаление доступно с неверным названием');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(confirmInput,'Ретушь');
  confirmInput.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>!deleteButton.disabled,'совпадение названия');
  await click('Отмена','dialog dialog');
  await wait(()=>!document.querySelector('dialog dialog'),'отмена удаления');
  await click('В архив','dialog');
  await click('Перенести в архив','dialog dialog');
  await wait(()=>!document.querySelector('dialog'),'архивирование');
  await click('Архив','.sidebar');
  await wait(()=>document.body.innerText.includes('Ретушь'),'поиск в архиве');
  await click('Восстановить');
  await wait(()=>!document.body.innerText.includes('Ретушь'),'восстановление');
  return true;
 })()`);
  assert.ok(ui);
  assert.equal(listTasks(job.id).find((t) => t.title === 'Ретушь')?.archivedAt, null);
  return { list: true, kanban: true, workspaceTabs: true, archive: true, backup: true, earnedOnce: true };
}
