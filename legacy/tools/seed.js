'use strict';
// Наполнение демонстрационными данными: два клиента, проекты, задачи, две недели
// работы, план на неделю и один выданный отчёт.
// Требует запущенного приложения. Запуск: npm run seed

const BASE = process.env.SOLOSTUDIO_URL || 'http://127.0.0.1:4517';

const pad = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function cmd(name, args = {}) {
  const res = await fetch(`${BASE}/api/command`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, args })
  }).then((r) => r.json());
  if (!res.ok) throw new Error(`${name}: ${res.message}`);
  return res.result;
}

function at(daysAgo, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d;
}

async function main() {
  const state = await fetch(`${BASE}/api/state`).then((r) => r.json());
  if (state.state.clients.length) {
    console.log('В базе уже есть данные — сначала очистите data/solostudio.json или импортируйте пустой файл.');
    process.exit(1);
  }

  console.log('Создаю клиентов и проекты…');
  const romashka = (await cmd('client.create', { name: 'ООО «Ромашка»', contact: 'anna@romashka.ru', rate: '2500' })).client;
  const petrov = (await cmd('client.create', { name: 'Иван Петров', contact: '@ivan_petrov', rate: '1800' })).client;

  const site = (await cmd('project.create', { clientId: romashka.id, name: 'Корпоративный сайт' })).project;
  const brand = (await cmd('project.create', { clientId: romashka.id, name: 'Айдентика', rate: '3000' })).project;
  const bot = (await cmd('project.create', { clientId: petrov.id, name: 'Телеграм-бот' })).project;

  const tasks = {};
  const defs = [
    ['layout', site.id, 'Вёрстка главной страницы', 480],
    ['catalog', site.id, 'Каталог и карточка товара', 600],
    ['forms', site.id, 'Формы обратной связи', 180],
    ['logo', brand.id, 'Логотип: три концепции', 300],
    ['botCore', bot.id, 'Сценарий бота и команды', 420],
    ['botPay', bot.id, 'Приём оплаты', 240]
  ];
  for (const [key, projectId, title, estimateMinutes] of defs) {
    tasks[key] = (await cmd('task.create', { projectId, title, estimateMinutes })).task;
  }

  console.log('Заполняю две недели работы…');
  // [дней назад, час, минут работы, задача, комментарий]
  const work = [
    [12, 10, 150, 'layout', 'шапка и первый экран'],
    [12, 14, 120, 'layout', 'секция услуг'],
    [11, 11, 180, 'layout', 'адаптив под мобильные'],
    [11, 15, 90, 'forms', 'форма заявки'],
    [10, 10, 240, 'catalog', 'сетка каталога'],
    [9, 12, 150, 'catalog', 'карточка товара'],
    [9, 16, 60, 'forms', 'валидация полей'],
    [8, 10, 300, 'logo', 'первые эскизы'],
    [7, 11, 120, 'logo', 'доработка по правкам'],
    [6, 10, 210, 'botCore', 'структура диалога'],
    [5, 13, 180, 'botCore', 'команды и меню'],
    [4, 10, 270, 'catalog', 'фильтры'],
    [3, 11, 150, 'botPay', 'подключение платежей'],
    [2, 10, 195, 'botPay', 'тестовые оплаты'],
    [1, 10, 120, 'layout', 'правки после ревью'],
    [1, 13, 165, 'catalog', 'сортировка и пагинация'],
    [0, 10, 95, 'forms', 'антиспам']
  ];

  for (const [daysAgo, hour, minutes, taskKey, note] of work) {
    const start = at(daysAgo, hour);
    const end = new Date(start.getTime() + minutes * 60000);
    await cmd('entry.createManual', {
      taskId: tasks[taskKey].id,
      startedAt: local(start),
      endedAt: local(end),
      note,
      reason: 'демонстрационные данные'
    });
  }

  console.log('Расставляю статусы задач…');
  for (const [key, status] of [['layout', 'done'], ['logo', 'done'], ['catalog', 'doing'], ['botCore', 'doing'], ['botPay', 'doing']]) {
    await cmd('task.update', { id: tasks[key].id, patch: { status } });
  }

  console.log('Подтверждаю интервалы прошлой недели…');
  const fresh = await fetch(`${BASE}/api/state`).then((r) => r.json());
  const cutoff = at(5, 0).getTime();
  const old = fresh.state.entries.filter((e) => e.endedAt < cutoff).map((e) => e.id);
  await cmd('entry.setState', { ids: old, state: 'confirmed' });

  console.log('Планирую текущую неделю…');
  const plans = [
    [0, 'Правки по каталогу', 'catalog', 120],
    [0, 'Созвон с заказчиком', null, 30],
    [-1, 'Приём оплаты: доделать', 'botPay', 180],
    [-2, 'Логотип: финальная отрисовка', 'logo', 240]
  ];
  for (const [daysAgo, title, taskKey, plannedMinutes] of plans) {
    await cmd('plan.create', {
      date: dayKey(at(daysAgo, 12)),
      title,
      taskId: taskKey ? tasks[taskKey].id : null,
      plannedMinutes
    });
  }

  console.log('Выпускаю отчёт для «Ромашки»…');
  const report = await cmd('report.create', {
    clientId: romashka.id,
    from: dayKey(at(12, 0)),
    to: dayKey(at(6, 0)),
    title: 'Отчёт о выполненных работах за первую неделю'
  });

  console.log('');
  console.log(`Готово. Отчёт № ${report.report.number}: ${(report.report.totalMinutes / 60).toFixed(1)} ч на ${(report.report.totalMinor / 100).toFixed(2)} ₽`);
  console.log(`Откройте ${BASE}`);
}

main().catch((err) => {
  console.error('Не получилось:', err.message);
  console.error('Приложение запущено? Проверьте: npm start');
  process.exit(1);
});
