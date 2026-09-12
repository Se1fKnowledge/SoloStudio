'use strict';
/* SoloStudio — интерфейс. Ванильный JS, без сборки и без внешних библиотек:
   приложение должно открываться и работать полностью офлайн (БП-1). */

// ─────────────────────────────────────────────────────── утилиты

const NBSP = ' ';
const SYMBOLS = { RUB: '₽', USD: '$', EUR: '€', KZT: '₸' };
const DOW = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const STATUS_RU = { todo: 'к работе', doing: 'в работе', done: 'готово' };
const ENTRY_STATE_RU = { draft: 'черновик', confirmed: 'подтверждён', invoiced: 'в отчёте' };

const $ = (sel) => document.querySelector(sel);

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function fmtMoney(minor, code) {
  const cur = code || (S && S.settings.currency) || 'RUB';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor || 0));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole},${frac}${NBSP}${SYMBOLS[cur] || cur}`;
}

function fmtMinutes(minutes) {
  const total = Math.max(0, Math.trunc(minutes || 0));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h === 0 ? `${m}${NBSP}мин` : `${h}${NBSP}ч${NBSP}${String(m).padStart(2, '0')}${NBSP}мин`;
}

function fmtHours(minutes) {
  return (Math.max(0, minutes || 0) / 60).toFixed(1).replace('.', ',');
}

const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const endOfDay = (key) => startOfDay(key) + 86400000 - 1;
const addDays = (key, n) => dayKey(startOfDay(key) + n * 86400000 + 3600000);
const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const humanDay = (key) => { const d = new Date(startOfDay(key)); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };

function byId(list, id) { return (list || []).find((x) => x.id === id) || null; }

/* Иконки — инлайновый SVG: ни одного сетевого запроса и никакой зависимости
   от эмодзи, которые на разных системах выглядят по-разному. */
const ICONS = {
  play: { solid: true, p: '<path d="M8 5.4v13.2L19 12z"/>' },
  stop: { solid: true, p: '<rect x="7" y="7" width="10" height="10" rx="2"/>' },
  plus: { p: '<path d="M12 5v14M5 12h14"/>' },
  check: { p: '<path d="M5 12.5l4.6 4.6L19 7.7"/>' },
  undo: { p: '<path d="M9 14l-4-4 4-4"/><path d="M5 10h8a6 6 0 0 1 0 12h-3"/>' },
  edit: { p: '<path d="M4 20h4.2L19 9.2a2.1 2.1 0 0 0-3-3L5.2 17V20z"/><path d="M14.5 6.7l2.8 2.8"/>' },
  trash: { p: '<path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7"/>' },
  history: { p: '<path d="M4 7h16M4 12h16M4 17h9"/>' },
  close: { p: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>' },
  download: { p: '<path d="M12 4v11M8 11.5l4 4 4-4M5 20h14"/>' },
  upload: { p: '<path d="M12 15.5V4.5M8 8.5l4-4 4 4M5 20h14"/>' },
  external: { p: '<path d="M14 4h6v6M20 4l-8.5 8.5"/><path d="M18 14.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4.5"/>' },
  refresh: { p: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4.5V10h-5.5"/>' },
  unlock: { p: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.2"/><path d="M8.5 10.5V7.2a3.5 3.5 0 0 1 6.8-1.2"/>' },
  left: { p: '<path d="M14.5 5.5l-6.5 6.5 6.5 6.5"/>' },
  right: { p: '<path d="M9.5 5.5l6.5 6.5-6.5 6.5"/>' },
  restore: { p: '<path d="M4 10.5V5.5M4 10.5h5"/><path d="M4.8 10.5A8 8 0 1 1 4 14"/>' }
};

function ic(name, size) {
  const icon = ICONS[name];
  if (!icon) return '';
  const s = size ? ` style="width:${size}px;height:${size}px"` : '';
  return `<svg class="ic${icon.solid ? ' solid' : ''}" viewBox="0 0 24 24" aria-hidden="true"${s}>${icon.p}</svg>`;
}

/** Русские числительные: 1 интервал, 2 интервала, 5 интервалов. */
function plural(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  return last === 1 ? one : many;
}
const nIntervals = (n) => `${n} ${plural(n, 'интервал', 'интервала', 'интервалов')}`;

// ─────────────────────────────────────────────────────── состояние

let S = null;                     // состояние с сервера
let view = localStorage.getItem('solo.view') || 'today';
const ui = {
  clientId: null,
  projectId: null,
  weekStart: null,
  reportForm: {},
  remindedAt: {}
};

// ─────────────────────────────────────────────────────── обмен с сервером

async function loadState() {
  const res = await fetch('/api/state').then((r) => r.json());
  S = res.state;
  return S;
}

async function cmd(name, args = {}) {
  let res;
  try {
    res = await fetch('/api/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, args })
    }).then((r) => r.json());
  } catch (err) {
    toast('Сервер SoloStudio не отвечает. Данные на диске в безопасности.', 'error');
    return null;
  }

  // БП-12: опасное действие сначала показывает объём последствий
  if (res.requiresConfirmation) {
    const answer = await confirmDialog('Подтвердите действие', res.message);
    if (!answer) return null;
    return cmd(name, { ...args, confirm: true });
  }
  if (!res.ok) {
    toast(res.message, 'error', res.rule);
    return null;
  }
  S = res.state;
  if (res.result && res.result.warnings) res.result.warnings.forEach((w) => toast(w, 'warn'));
  render();
  return res.result;
}

async function heartbeat() {
  if (!S || !S.activeTimer) return;
  try {
    await fetch('/api/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'timer.heartbeat', args: {} })
    });
  } catch (_) { /* сервер вернётся — интервал восстановится по БП-2 */ }
}

// ─────────────────────────────────────────────────────── уведомления (БП-10)

function toast(message, kind = 'ok', rule = null) {
  const box = document.createElement('div');
  box.className = `toast ${kind}`;
  box.innerHTML = `<div class="txt">${esc(message)}${rule ? `<span class="rule">Правило ${esc(rule)}</span>` : ''}</div>
    <button class="x" title="Скрыть" aria-label="Скрыть">${ic('close', 15)}</button>`;
  box.querySelector('.x').onclick = () => box.remove();
  $('#toasts').appendChild(box);
  setTimeout(() => box.remove(), kind === 'error' ? 12000 : 7000);
}

// ─────────────────────────────────────────────────────── модальные окна

function showModal({ title, html = '', buttons }) {
  return new Promise((resolve) => {
    const back = $('#modal');
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = html;
    const actions = $('#modalActions');
    actions.innerHTML = '';

    const close = (result) => {
      back.hidden = true;
      back.onclick = null;
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const collect = () => {
      const data = {};
      $('#modalBody').querySelectorAll('[name]').forEach((input) => {
        data[input.name] = input.type === 'checkbox' ? input.checked : input.value;
      });
      return data;
    };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };

    for (const b of buttons) {
      const el = document.createElement('button');
      el.className = b.cls || 'btn';
      el.textContent = b.label;
      el.onclick = () => close(b.action === null ? null : { action: b.action, data: collect() });
      actions.appendChild(el);
    }
    back.hidden = false;
    back.onclick = (e) => { if (e.target === back) close(null); };
    document.addEventListener('keydown', onKey);
    const first = $('#modalBody').querySelector('input, select, textarea');
    if (first) first.focus();
  });
}

function confirmDialog(title, message, okLabel = 'Продолжить', danger = true) {
  return showModal({
    title,
    html: `<p class="muted">${esc(message)}</p>`,
    buttons: [
      { label: 'Отмена', action: null, cls: 'btn ghost' },
      { label: okLabel, action: 'ok', cls: danger ? 'btn danger' : 'btn primary' }
    ]
  });
}

// ─────────────────────────────────────────────────────── выборки

function activeEntry() {
  return S.activeTimer ? byId(S.entries, S.activeTimer.entryId) : null;
}

function taskTitle(taskId) {
  const task = byId(S.tasks, taskId);
  return task ? task.title : 'задача удалена';
}

/** «Клиент · Проект» — вторая строка под названием задачи. */
function taskPath(taskId) {
  const task = byId(S.tasks, taskId);
  if (!task) return '';
  const project = byId(S.projects, task.projectId);
  const client = project ? byId(S.clients, project.clientId) : null;
  return [client && client.name, project && project.name].filter(Boolean).join(' · ');
}

function taskLabel(taskId) {
  const path = taskPath(taskId);
  return path ? `${path} · ${taskTitle(taskId)}` : taskTitle(taskId);
}

function entriesOfDay(key) {
  const from = startOfDay(key);
  const to = endOfDay(key);
  return S.entries
    .filter((e) => e.endedAt != null && e.endedAt >= from && e.endedAt <= to)
    .sort((a, b) => a.startedAt - b.startedAt);
}

function sum(list, field) {
  return list.reduce((acc, item) => acc + (item[field] || 0), 0);
}

function taskOptions(selected) {
  const groups = [];
  for (const client of S.clients.filter((c) => !c.archivedAt)) {
    for (const project of S.projects.filter((p) => p.clientId === client.id && !p.archivedAt)) {
      const tasks = S.tasks.filter((t) => t.projectId === project.id && !t.archivedAt);
      if (!tasks.length) continue;
      groups.push(`<optgroup label="${esc(client.name)} · ${esc(project.name)}">${tasks
        .map((t) => `<option value="${t.id}"${t.id === selected ? ' selected' : ''}>${esc(t.title)}</option>`)
        .join('')}</optgroup>`);
    }
  }
  return groups.join('');
}

// ─────────────────────────────────────────────────────── шапка с таймером

function renderTimerbar() {
  const entry = activeEntry();
  const bar = $('#timerbar');
  bar.className = 'timerbar' + (entry ? ' running' : '');
  if (entry) {
    const minutesToday = sum(entriesOfDay(dayKey(Date.now())), 'minutes');
    bar.innerHTML = `
      <div class="timer-clock running" id="liveClock">00:00:00</div>
      <div class="timer-info">
        <div class="timer-task" title="${esc(taskLabel(entry.taskId))}"><span class="pulse"></span>${esc(taskLabel(entry.taskId))}</div>
        <div class="timer-meta">начат в ${clock(entry.startedAt)} · ${esc(fmtMoney(entry.rateMinorPerHour))}/ч · сегодня уже ${fmtMinutes(minutesToday)}</div>
      </div>
      <button class="btn ok lg" data-act="timer-stop">${ic('stop')} Остановить и учесть</button>
      <button class="btn ghost" data-act="timer-discard" title="Отбросить интервал (попадёт в корзину)">Отбросить</button>`;
  } else {
    const options = taskOptions();
    bar.innerHTML = `
      <div class="timer-clock">--:--:--</div>
      <div class="timer-meta">${options ? 'Таймер не запущен' : 'Сначала создайте клиента, проект и задачу'}</div>
      <div class="timer-spacer"></div>
      ${options ? `<select id="quickTask" class="shrink" style="max-width:340px">${options}</select>
      <button class="btn primary lg" data-act="timer-start-quick">${ic('play')} Запустить</button>` :
      `<button class="btn primary" data-view="work">Перейти к настройке</button>`}`;
  }
  tickClock();
}

function tickClock() {
  const entry = activeEntry();
  const el = $('#liveClock');
  if (!entry || !el) return;
  const sec = Math.max(0, Math.floor((Date.now() - entry.startedAt) / 1000));
  el.textContent = `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}`;
  document.title = `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)} · SoloStudio`;
}

// ─────────────────────────────────────────────────────── вкладка «Сегодня»

function viewToday() {
  const today = dayKey(Date.now());
  const entries = entriesOfDay(today);
  const drafts = entries.filter((e) => e.state === 'draft');
  const plans = S.plans.filter((p) => p.date === today);
  const plannedMinutes = sum(plans, 'plannedMinutes');
  const factMinutes = sum(entries, 'minutes');

  const rows = entries.map((e) => `
    <tr>
      <td class="num">${clock(e.startedAt)}–${clock(e.endedAt)}</td>
      <td><div style="font-weight:550">${esc(taskTitle(e.taskId))}</div>
        <div class="small dim">${esc(taskPath(e.taskId))}${e.note ? ' — ' + esc(e.note) : ''}</div>
        <div class="tags"><span class="tag ${e.state}">${ENTRY_STATE_RU[e.state]}</span>
        ${e.source === 'manual' ? '<span class="tag manual">вручную</span>' : ''}
        ${e.edited ? '<span class="tag manual">правлен</span>' : ''}
        ${e.recovered ? '<span class="tag">восстановлен</span>' : ''}</div>
      </td>
      <td class="num r">${fmtMinutes(e.minutes)}</td>
      <td class="num r">${esc(fmtMoney(e.amountMinor, e.currency))}</td>
      <td><div class="row-actions">
        ${e.state === 'draft' ? `<button class="btn sm ok" data-act="entry-confirm" data-id="${e.id}">${ic('check')} Подтвердить</button>` : ''}
        ${e.state === 'confirmed' ? `<button class="btn sm ghost" data-act="entry-unconfirm" data-id="${e.id}">${ic('undo')} В черновик</button>` : ''}
        ${e.state !== 'invoiced' ? `<button class="btn sm ghost icon" data-act="entry-edit" data-id="${e.id}" title="Изменить">${ic('edit')}</button>
        <button class="btn sm ghost icon" data-act="entry-delete" data-id="${e.id}" title="Удалить">${ic('trash')}</button>` : ''}
        <button class="btn sm ghost icon" data-act="entry-history" data-id="${e.id}" title="Журнал изменений">${ic('history')}</button>
      </div></td>
    </tr>`).join('');

  return `
    <div class="page-head">
      <h1>Сегодня, ${humanDay(today)}</h1>
      <p>Учёт ведётся сам: остановили таймер — время, деньги и календарь обновились.</p>
    </div>

    <div class="grid c4">
      <div class="card stat"><div class="k">Отработано</div><div class="v">${fmtMinutes(factMinutes)}</div><div class="s">${nIntervals(entries.length)}</div></div>
      <div class="card stat"><div class="k">Заработано</div><div class="v">${esc(fmtMoney(sum(entries, 'amountMinor')))}</div><div class="s">по фактическим ставкам</div></div>
      <div class="card stat"><div class="k">Ждут подтверждения</div><div class="v">${drafts.length}</div><div class="s">${esc(fmtMoney(sum(drafts, 'amountMinor')))}</div></div>
      <div class="card stat"><div class="k">План на день</div><div class="v">${fmtMinutes(plannedMinutes)}</div><div class="s">${plannedMinutes ? `выполнено ${Math.round((factMinutes / plannedMinutes) * 100)}%` : 'план не задан'}</div></div>
    </div>

    <div>
      <div>
        <div class="card pad0">
          <div class="card-head">
            <h2>Интервалы за сегодня</h2>
            <div class="spacer"></div>
            ${drafts.length ? `<button class="btn sm ok" data-act="confirm-all-today">${ic('check')} Подтвердить все черновики (${drafts.length})</button>` : ''}
            <button class="btn sm" data-act="entry-manual">${ic('plus')} Внести вручную</button>
          </div>
          ${entries.length ? `<div class="table-scroll"><table class="entries">
            <thead><tr><th>Время</th><th>Задача</th><th class="r">Длит.</th><th class="r">Сумма</th><th></th></tr></thead>
            <tbody>${rows}</tbody></table></div>` :
          `<div class="empty">Сегодня ещё ничего не учтено.<br>Запустите таймер сверху или внесите интервал вручную.</div>`}
        </div>
        ${drafts.length ? `<div class="hint">Черновики не попадают в счёт. Подтвердите интервалы — только после этого их можно включить в отчёт клиенту <b>(БП-8)</b>.</div>` : ''}
      </div>

      <div class="card pad0">
        <div class="card-head"><h2>План на день</h2><div class="spacer"></div>
          <button class="btn sm icon" data-act="plan-add" data-date="${today}" title="Запланировать">${ic('plus')}</button></div>
        ${plans.length ? plans.map((p) => `
          <div class="list-item">
            <input type="checkbox" data-act="plan-toggle" data-id="${p.id}" ${p.done ? 'checked' : ''}>
            <div class="grow">
              <div class="title" style="${p.done ? 'text-decoration:line-through;opacity:.55' : ''}">${esc(p.title)}</div>
              <div class="sub">${fmtMinutes(p.plannedMinutes)}${p.taskId ? ' · ' + esc(taskLabel(p.taskId)) : ''}</div>
            </div>
            ${p.taskId ? `<button class="btn sm icon" data-act="timer-start" data-task="${p.taskId}" title="Запустить таймер">${ic('play')}</button>` : ''}
            <button class="btn sm ghost icon" data-act="plan-delete" data-id="${p.id}" title="Убрать из плана">${ic('close')}</button>
          </div>`).join('') : '<div class="empty">План на сегодня пуст</div>'}
      </div>
    </div>`;
}

// ─────────────────────────────────────────────────────── вкладка «Клиенты и задачи»

function viewWork() {
  const clients = S.clients;
  if (ui.clientId && !byId(clients, ui.clientId)) ui.clientId = null;
  if (!ui.clientId && clients.length) ui.clientId = clients[0].id;
  const projects = S.projects.filter((p) => p.clientId === ui.clientId);
  if (ui.projectId && !byId(projects, ui.projectId)) ui.projectId = null;
  if (!ui.projectId && projects.length) ui.projectId = projects[0].id;
  const tasks = S.tasks.filter((t) => t.projectId === ui.projectId);

  const minutesOf = (predicate) => sum(S.entries.filter(predicate), 'minutes');

  return `
    <div class="page-head">
      <h1>Клиенты и задачи</h1>
      <p>Ставка берётся от задачи, если её нет — от проекта, затем от клиента, затем из настроек.</p>
    </div>

    <div class="grid c3">
      <div class="card pad0">
        <div class="card-head"><h2>Клиенты</h2><div class="spacer"></div>
          <button class="btn sm icon" data-act="client-add" title="Новый клиент">${ic('plus')}</button></div>
        ${clients.length ? clients.map((c) => `
          <div class="list-item ${c.id === ui.clientId ? 'active' : ''}" data-act="select-client" data-id="${c.id}">
            <div class="grow">
              <div class="title">${esc(c.name)} ${c.archivedAt ? '<span class="tag">архив</span>' : ''}</div>
              <div class="sub">${esc(c.code)} · ${c.rateMinorPerHour ? esc(fmtMoney(c.rateMinorPerHour)) + '/ч' : 'ставка по умолчанию'} · ${fmtMinutes(minutesOf((e) => e.clientId === c.id))}</div>
            </div>
            <button class="btn sm ghost icon" data-act="client-edit" data-id="${c.id}" title="Изменить">${ic('edit')}</button>
            <button class="btn sm ghost icon" data-act="client-delete" data-id="${c.id}" title="Удалить">${ic('trash')}</button>
          </div>`).join('') : '<div class="empty">Добавьте первого клиента</div>'}
      </div>

      <div class="card pad0">
        <div class="card-head"><h2>Проекты</h2><div class="spacer"></div>
          <button class="btn sm icon" data-act="project-add" title="Новый проект" ${ui.clientId ? '' : 'disabled'}>${ic('plus')}</button></div>
        ${projects.length ? projects.map((p) => `
          <div class="list-item ${p.id === ui.projectId ? 'active' : ''}" data-act="select-project" data-id="${p.id}">
            <div class="grow">
              <div class="title">${esc(p.name)} ${p.archivedAt ? '<span class="tag">архив</span>' : ''}</div>
              <div class="sub">${p.rateMinorPerHour ? esc(fmtMoney(p.rateMinorPerHour)) + '/ч' : 'ставка клиента'} · ${fmtMinutes(minutesOf((e) => e.projectId === p.id))}</div>
            </div>
            <button class="btn sm ghost icon" data-act="project-edit" data-id="${p.id}" title="Изменить">${ic('edit')}</button>
          </div>`).join('') : `<div class="empty">${ui.clientId ? 'У клиента пока нет проектов' : 'Выберите клиента'}</div>`}
      </div>

      <div class="card pad0">
        <div class="card-head"><h2>Задачи</h2><div class="spacer"></div>
          <button class="btn sm icon" data-act="task-add" title="Новая задача" ${ui.projectId ? '' : 'disabled'}>${ic('plus')}</button></div>
        ${tasks.length ? tasks.map((t) => {
          const fact = minutesOf((e) => e.taskId === t.id);
          const running = S.activeTimer && activeEntry() && activeEntry().taskId === t.id;
          return `
          <div class="list-item">
            <div class="grow">
              <div class="title">${esc(t.title)}</div>
              <div class="sub">${STATUS_RU[t.status] || t.status} · факт ${fmtMinutes(fact)}${t.estimateMinutes ? ` из ${fmtMinutes(t.estimateMinutes)} оценки` : ''}${t.rateMinorPerHour ? ' · ' + esc(fmtMoney(t.rateMinorPerHour)) + '/ч' : ''}</div>
            </div>
            ${running
              ? '<span class="tag confirmed"><span class="pulse" style="margin:0"></span>идёт</span>'
              : `<button class="btn sm primary icon" data-act="timer-start" data-task="${t.id}" title="Запустить таймер">${ic('play')}</button>`}
            <button class="btn sm ghost icon" data-act="task-edit" data-id="${t.id}" title="Изменить">${ic('edit')}</button>
            <button class="btn sm ghost icon" data-act="task-delete" data-id="${t.id}" title="Удалить">${ic('trash')}</button>
          </div>`;
        }).join('') : `<div class="empty">${ui.projectId ? 'В проекте нет задач' : 'Выберите проект'}</div>`}
      </div>
    </div>`;
}

// ─────────────────────────────────────────────────────── вкладка «Календарь»

function viewCalendar() {
  if (!ui.weekStart) {
    const now = new Date();
    const dow = (now.getDay() + 6) % 7;
    ui.weekStart = addDays(dayKey(Date.now()), -dow);
  }
  const days = Array.from({ length: 7 }, (_, i) => addDays(ui.weekStart, i));
  const today = dayKey(Date.now());

  let weekPlan = 0;
  let weekFact = 0;
  let weekMoney = 0;

  const cells = days.map((key, index) => {
    const plans = S.plans.filter((p) => p.date === key);
    const entries = entriesOfDay(key);
    const planned = sum(plans, 'plannedMinutes');
    const fact = sum(entries, 'minutes');
    weekPlan += planned;
    weekFact += fact;
    weekMoney += sum(entries, 'amountMinor');
    const ratio = planned ? Math.min(100, Math.round((fact / planned) * 100)) : (fact ? 100 : 0);
    const d = new Date(startOfDay(key));

    return `<div class="day ${key === today ? 'today' : ''}">
      <div class="day-head">
        <span class="day-name">${DOW[index]}</span>
        <span class="day-num">${d.getDate()}</span>
        <button class="btn sm ghost icon" data-act="plan-add" data-date="${key}" title="Запланировать">${ic('plus')}</button>
      </div>
      ${plans.map((p) => `<div class="chip plan"><span class="t">${esc(p.title)}</span><span class="m">план ${fmtMinutes(p.plannedMinutes)}</span></div>`).join('')}
      ${entries.map((e) => `<div class="chip fact" title="${esc(taskLabel(e.taskId))}"><span class="t">${esc(taskTitle(e.taskId))}</span><span class="m">${clock(e.startedAt)}–${clock(e.endedAt)} · ${fmtMinutes(e.minutes)}</span></div>`).join('')}
      ${!plans.length && !entries.length ? '<div class="dim small" style="padding:6px 2px">—</div>' : ''}
      <div class="day-foot">
        <span>план ${fmtHours(planned)}</span><span>факт ${fmtHours(fact)}</span>
      </div>
      <div class="bar"><i style="width:${ratio}%"></i></div>
    </div>`;
  }).join('');

  return `
    <div class="page-head">
      <h1>Календарь</h1>
      <p>План и факт в одном месте — переносить ничего не нужно, факт появляется из остановленных таймеров.</p>
    </div>

    <div class="card">
      <div class="card-head">
        <button class="btn sm icon" data-act="week-prev" title="Предыдущая неделя">${ic('left')}</button>
        <button class="btn sm" data-act="week-today">Текущая неделя</button>
        <button class="btn sm icon" data-act="week-next" title="Следующая неделя">${ic('right')}</button>
        <h2 style="margin-left:8px">${humanDay(days[0])} — ${humanDay(days[6])}</h2>
        <div class="spacer"></div>
        <span class="muted small">План ${fmtMinutes(weekPlan)} · Факт ${fmtMinutes(weekFact)} · ${esc(fmtMoney(weekMoney))}</span>
      </div>
      <div class="week">${cells}</div>
    </div>`;
}

// ─────────────────────────────────────────────────────── вкладка «Финансы»

function viewFinance() {
  const today = dayKey(Date.now());
  const closed = S.entries.filter((e) => e.endedAt != null);
  const weekStart = startOfDay(addDays(today, -((new Date().getDay() + 6) % 7)));
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();

  const inPeriod = (from) => closed.filter((e) => e.endedAt >= from);
  const dayEntries = entriesOfDay(today);
  const weekEntries = inPeriod(weekStart);
  const monthEntries = inPeriod(monthStart);

  const unbilled = closed.filter((e) => e.state !== 'invoiced');
  const totalMinutes = sum(closed, 'minutes');
  const totalMoney = sum(closed, 'amountMinor');
  const effectiveRate = totalMinutes ? Math.round((totalMoney * 60) / totalMinutes) : 0;

  // последние 14 дней
  const series = Array.from({ length: 14 }, (_, i) => {
    const key = addDays(today, i - 13);
    const list = entriesOfDay(key);
    return { key, minutes: sum(list, 'minutes'), money: sum(list, 'amountMinor') };
  });
  const maxMinutes = Math.max(60, ...series.map((s) => s.minutes));
  const chartW = 720;
  const chartH = 160;
  const padBottom = 24;
  const padTop = 10;
  const usableH = chartH - padBottom - padTop;
  const barW = chartW / series.length;
  const yOf = (minutes) => padTop + usableH - (minutes / maxMinutes) * usableH;

  const bars = series.map((s, i) => {
    const h = s.minutes ? Math.max(4, Math.round((s.minutes / maxMinutes) * usableH)) : 3;
    const x = i * barW;
    const overload = s.minutes > 8 * 60;
    const isToday = s.key === today;
    return `<g><title>${humanDay(s.key)}: ${fmtMinutes(s.minutes)}, ${fmtMoney(s.money)}</title>
      <rect class="bar-rect ${s.minutes ? (overload ? 'warn' : '') : 'dim'}"
            x="${x + 5}" y="${chartH - padBottom - h}" width="${barW - 10}" height="${h}" rx="5"></rect>
      <text class="${isToday ? 'today' : ''}" x="${x + barW / 2}" y="${chartH - 7}" text-anchor="middle">${s.key.slice(8)}</text>
    </g>`;
  }).join('');

  const guide = maxMinutes > 8 * 60
    ? `<line class="guide" x1="0" y1="${yOf(480)}" x2="${chartW}" y2="${yOf(480)}"></line>
       <text x="${chartW - 2}" y="${yOf(480) - 6}" text-anchor="end">8 ч</text>`
    : '';

  const byClient = S.clients.map((c) => {
    const list = closed.filter((e) => e.clientId === c.id);
    const unbilledList = list.filter((e) => e.state !== 'invoiced');
    return { client: c, minutes: sum(list, 'minutes'), money: sum(list, 'amountMinor'), unbilled: sum(unbilledList, 'amountMinor') };
  }).filter((x) => x.minutes > 0).sort((a, b) => b.money - a.money);
  const maxClientMoney = Math.max(1, ...byClient.map((x) => x.money));

  const overloadDays = series.filter((s) => s.minutes > 8 * 60).length;

  return `
    <div class="page-head">
      <h1>Финансы и загрузка</h1>
      <p>Всё посчитано из фактических интервалов. Ручных калькуляций нет.</p>
    </div>

    <div class="grid c4">
      <div class="card stat"><div class="k">Сегодня</div><div class="v">${esc(fmtMoney(sum(dayEntries, 'amountMinor')))}</div><div class="s">${fmtMinutes(sum(dayEntries, 'minutes'))}</div></div>
      <div class="card stat"><div class="k">Эта неделя</div><div class="v">${esc(fmtMoney(sum(weekEntries, 'amountMinor')))}</div><div class="s">${fmtMinutes(sum(weekEntries, 'minutes'))}</div></div>
      <div class="card stat"><div class="k">Этот месяц</div><div class="v">${esc(fmtMoney(sum(monthEntries, 'amountMinor')))}</div><div class="s">${fmtMinutes(sum(monthEntries, 'minutes'))}</div></div>
      <div class="card stat"><div class="k">Не выставлено клиентам</div><div class="v">${esc(fmtMoney(sum(unbilled, 'amountMinor')))}</div><div class="s">${nIntervals(unbilled.length)}</div></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Загрузка за две недели</h2><div class="spacer"></div>
        <span class="muted small">Жёлтым — дни больше 8 часов${overloadDays ? ` (их ${overloadDays})` : ''}</span></div>
      <svg class="chart" viewBox="0 0 ${chartW} ${chartH}">
        <defs>
          <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent-2)"></stop>
            <stop offset="100%" stop-color="var(--accent)"></stop>
          </linearGradient>
          <linearGradient id="barWarn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--warn)" stop-opacity=".75"></stop>
            <stop offset="100%" stop-color="var(--warn)"></stop>
          </linearGradient>
        </defs>
        ${guide}
        <line class="grid-line" x1="0" y1="${chartH - padBottom}" x2="${chartW}" y2="${chartH - padBottom}"></line>
        ${bars}
      </svg>
    </div>

    <div class="grid c2">
      <div class="card pad0">
        <div class="card-head"><h2>По клиентам</h2></div>
        ${byClient.length ? `<table><thead><tr><th>Клиент</th><th class="r">Время</th><th class="r">Заработано</th><th class="r">Не выставлено</th></tr></thead>
          <tbody>${byClient.map((x) => `<tr>
            <td>${esc(x.client.name)}<div class="bar" style="max-width:180px"><i style="width:${Math.round((x.money / maxClientMoney) * 100)}%;background:var(--accent)"></i></div></td>
            <td class="num r">${fmtMinutes(x.minutes)}</td>
            <td class="num r">${esc(fmtMoney(x.money))}</td>
            <td class="num r">${x.unbilled ? esc(fmtMoney(x.unbilled)) : '<span class="dim">—</span>'}</td>
          </tr>`).join('')}</tbody></table>` : '<div class="empty">Пока нет учтённого времени</div>'}
      </div>

      <div class="card">
        <h2>Для оценки новых заказов</h2>
        <div class="hint">Фактическая ставка — это заработанное, делённое на реально отработанные часы. Именно она показывает, во сколько обходится ваш час на практике.</div>
        <table>
          <tbody>
            <tr><td>Всего отработано</td><td class="num r">${fmtMinutes(totalMinutes)}</td></tr>
            <tr><td>Всего заработано</td><td class="num r">${esc(fmtMoney(totalMoney))}</td></tr>
            <tr><td>Фактическая ставка</td><td class="num r"><b>${esc(fmtMoney(effectiveRate))}/ч</b></td></tr>
            <tr><td>Ставка по умолчанию</td><td class="num r">${esc(fmtMoney(S.settings.defaultRateMinorPerHour))}/ч</td></tr>
          </tbody>
        </table>
        <div class="divider"></div>
        <h3>Оценка против факта по задачам</h3>
        ${estimateTable()}
      </div>
    </div>`;
}

function estimateTable() {
  const rows = S.tasks.filter((t) => t.estimateMinutes).map((t) => {
    const fact = sum(S.entries.filter((e) => e.taskId === t.id && e.endedAt != null), 'minutes');
    const diff = t.estimateMinutes ? Math.round(((fact - t.estimateMinutes) / t.estimateMinutes) * 100) : 0;
    return { t, fact, diff };
  }).filter((x) => x.fact > 0);
  if (!rows.length) return '<div class="empty">Проставьте задачам оценку — и здесь появится сравнение с фактом</div>';
  return `<table><thead><tr><th>Задача</th><th class="r">Оценка</th><th class="r">Факт</th><th class="r">Отклонение</th></tr></thead><tbody>
    ${rows.map((x) => `<tr>
      <td>${esc(x.t.title)}</td>
      <td class="num r">${fmtMinutes(x.t.estimateMinutes)}</td>
      <td class="num r">${fmtMinutes(x.fact)}</td>
      <td class="num r" style="color:${Math.abs(x.diff) > 25 ? 'var(--warn)' : 'var(--ok)'}">${x.diff > 0 ? '+' : ''}${x.diff}%</td>
    </tr>`).join('')}</tbody></table>`;
}

// ─────────────────────────────────────────────────────── вкладка «Отчёты»

function viewReports() {
  const form = ui.reportForm;
  if (!form.clientId && S.clients.length) form.clientId = S.clients[0].id;
  if (!form.from) form.from = addDays(dayKey(Date.now()), -7);
  if (!form.to) form.to = dayKey(Date.now());

  const projects = S.projects.filter((p) => p.clientId === form.clientId);
  const unlocked = S.reports.filter((r) => r.clientId === form.clientId && r.unlockedAt && !r.supersededById);

  const ready = S.entries.filter((e) =>
    e.clientId === form.clientId && e.state === 'confirmed' && !e.reportId &&
    e.endedAt != null && e.endedAt >= startOfDay(form.from) && e.endedAt <= endOfDay(form.to) &&
    (!form.projectId || e.projectId === form.projectId));

  const reports = [...S.reports].sort((a, b) => b.createdAt - a.createdAt);
  const exporters = S._derived.exporters;

  return `
    <div class="page-head">
      <h1>Отчёты клиентам</h1>
      <p>Отчёт собирается из подтверждённых интервалов и после выдачи не меняется.</p>
    </div>

    <div class="card">
      <h2>Новый отчёт</h2>
      <div class="row">
        <label class="field"><span>Клиент</span>
          <select data-act="report-field" data-field="clientId">
            ${S.clients.map((c) => `<option value="${c.id}"${c.id === form.clientId ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select></label>
        <label class="field"><span>Проект (необязательно)</span>
          <select data-act="report-field" data-field="projectId">
            <option value="">Все проекты клиента</option>
            ${projects.map((p) => `<option value="${p.id}"${p.id === form.projectId ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select></label>
        <label class="field"><span>С</span><input type="date" value="${form.from}" data-act="report-field" data-field="from"></label>
        <label class="field"><span>По</span><input type="date" value="${form.to}" data-act="report-field" data-field="to"></label>
      </div>
      <div class="row">
        <label class="field"><span>Заголовок (необязательно)</span>
          <input type="text" placeholder="Отчёт о выполненных работах" value="${esc(form.title || '')}" data-act="report-field" data-field="title"></label>
        ${unlocked.length ? `<label class="field"><span>Версия ранее выданного отчёта</span>
          <select data-act="report-field" data-field="supersedesId">
            <option value="">Самостоятельный отчёт</option>
            ${unlocked.map((r) => `<option value="${r.id}"${r.id === form.supersedesId ? ' selected' : ''}>взамен № ${esc(r.number)}</option>`).join('')}
          </select></label>` : ''}
      </div>
      <div class="divider"></div>
      <div class="row">
        <div>
          <div class="muted small">Готово к включению в отчёт</div>
          <div style="font-size:18px;font-weight:600">${nIntervals(ready.length)} · ${fmtMinutes(sum(ready, 'minutes'))} · ${esc(fmtMoney(sum(ready, 'amountMinor')))}</div>
        </div>
        <div class="shrink"><button class="btn primary lg" data-act="report-create" ${ready.length ? '' : 'disabled'}>Сформировать отчёт</button></div>
      </div>
      ${!ready.length ? '<div class="hint">Нет подтверждённых интервалов за период. Подтвердите их на вкладке «Сегодня» — в счёт попадает только подтверждённое <b>(БП-8)</b>.</div>' : ''}
    </div>

    <div class="card pad0">
      <div class="card-head"><h2>Выданные отчёты</h2></div>
      ${reports.length ? `<div class="table-scroll"><table style="min-width:760px">
        <thead><tr><th>Номер</th><th>Клиент и период</th><th class="r">Время</th><th class="r">Сумма</th><th>Состояние</th><th></th></tr></thead>
        <tbody>${reports.map((r) => `<tr>
          <td class="num"><b>${esc(r.number)}</b><div class="small dim">${new Date(r.createdAt).toLocaleDateString('ru-RU')}</div></td>
          <td>${esc(r.clientName)}${r.projectName ? ' · ' + esc(r.projectName) : ''}
            <div class="small dim">${esc(r.periodFrom)} — ${esc(r.periodTo)}</div></td>
          <td class="num r">${fmtMinutes(r.totalMinutes)}</td>
          <td class="num r">${esc(fmtMoney(r.totalMinor, r.currency))}</td>
          <td>
            ${r.supersededById ? '<span class="tag danger">заменён</span>' : r.unlockedAt ? '<span class="tag manual">разблокирован</span>' : '<span class="tag invoiced">выдан</span>'}
            ${r.supersedesId ? '<div class="small dim">новая версия</div>' : ''}
          </td>
          <td><div class="row-actions">
            <select class="shrink" style="width:auto;min-width:0" data-act="exporter-pick" data-id="${r.id}">
              ${exporters.map((x) => `<option value="${x.pluginId}:${x.id}">${esc(x.title)}</option>`).join('')}
            </select>
            <button class="btn sm icon" data-act="report-open" data-id="${r.id}" title="Открыть в новой вкладке">${ic('external')}</button>
            <button class="btn sm icon" data-act="report-download" data-id="${r.id}" title="Скачать файл">${ic('download')}</button>
            ${!r.unlockedAt && !r.supersededById ? `<button class="btn sm ghost icon" data-act="report-unlock" data-id="${r.id}" title="Исправить: освободить интервалы, документ останется неизменным">${ic('unlock')}</button>` : ''}
            ${r.unlockedAt ? `<button class="btn sm ghost icon danger" data-act="report-delete" data-id="${r.id}" title="Удалить">${ic('trash')}</button>` : ''}
          </div></td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="empty">Отчётов пока нет</div>'}
    </div>

    <div class="hint">Выданный отчёт нельзя изменить или удалить <b>(БП-5)</b>. Кнопка «Исправить» освобождает интервалы,
    оставляя сам документ нетронутым: после правок вы выпускаете новую версию со ссылкой на предыдущую.</div>`;
}

// ─────────────────────────────────────────────────────── вкладка «Плагины»

function viewPlugins() {
  const list = S._derived.plugins;
  return `
    <div class="page-head">
      <h1>Плагины</h1>
      <p>Новые форматы отчётов и выгрузок добавляются без изменения ядра.</p>
    </div>

    <div class="card">
      <div class="card-head"><h2>Установленные расширения</h2><div class="spacer"></div>
        <button class="btn sm" data-act="plugins-reload">${ic('refresh')} Перезагрузить плагины</button></div>
      ${list.length ? list.map((p) => `
        <div class="plugin">
          <input class="switch" type="checkbox" role="switch" aria-label="Включить плагин ${esc(p.name)}"
                 data-act="plugin-toggle" data-id="${p.id}" ${p.enabled ? 'checked' : ''} ${p.status === 'loaded' ? '' : 'disabled'}>
          <div class="body">
            <div class="name">${esc(p.name)} <span class="muted small">v${esc(p.version)}${p.author ? ' · ' + esc(p.author) : ''}</span>
              ${p.status === 'failed' ? '<span class="tag danger">сбой</span>' : p.enabled ? '<span class="tag confirmed">включён</span>' : '<span class="tag">выключен</span>'}</div>
            <div class="muted small" style="margin:4px 0 8px">${esc(p.description)}</div>
            ${p.error ? `<div class="small" style="color:var(--danger)">Ошибка: ${esc(p.error)}</div>` : ''}
            ${p.permissions.length ? `<div><div class="small dim" style="margin-bottom:3px">Запрашивает разрешения:</div>
              ${p.permissions.map((perm) => `<div class="perm"><code>${esc(perm.code)}</code> ${esc(perm.description)}</div>`).join('')}</div>` : '<div class="small dim">Разрешения не требуются</div>'}
            <div class="small dim" style="margin-top:6px">Даёт форматы: ${p.exporters.map((e) => esc(e.title)).join(', ')}</div>
          </div>
        </div>`).join('') : '<div class="empty">Плагины не найдены</div>'}
    </div>

    <div class="card">
      <h2>Как это устроено</h2>
      <div class="hint">Плагин выключен, пока вы явно не включите его — включение и есть выдача перечисленных разрешений <b>(БП-9)</b>.</div>
      <ul class="muted small" style="margin:0;padding-left:18px;line-height:1.9">
        <li>Код плагина исполняется в изолированном контексте: без файловой системы, сети и <code>require</code>.</li>
        <li>Плагин получает только копию данных и не может записать что-либо в журнал интервалов.</li>
        <li>Загрузка ограничена 1 секундой, формирование файла — 2 секундами.</li>
        <li>Сбой или зависание → плагин отключается сам, приложение продолжает работу.</li>
      </ul>
      <div class="divider"></div>
      <div class="small dim">Папка плагинов: <code>${esc(S._derived.pluginDir)}</code><br>
      Как написать свой — в файле <code>plugins/README.md</code>.</div>
    </div>`;
}

// ─────────────────────────────────────────────────────── вкладка «Данные»

function viewData() {
  const s = S.settings;
  const trash = [...S.trash].reverse();
  const log = [...S.audit].slice(-60).reverse();

  return `
    <div class="page-head">
      <h1>Данные и настройки</h1>
      <p>Данные лежат в обычном JSON-файле на вашем диске. Забрать их можно в любой момент.</p>
    </div>

    <div class="grid c2">
      <div class="card">
        <h2>Настройки</h2>
        <div class="row">
          <label class="field"><span>Валюта</span>
            <select name="currency" id="setCurrency">
              ${['RUB', 'USD', 'EUR', 'KZT'].map((c) => `<option value="${c}"${c === s.currency ? ' selected' : ''}>${c}</option>`).join('')}
            </select></label>
          <label class="field"><span>Ставка по умолчанию, за час</span>
            <input type="text" id="setRate" value="${(s.defaultRateMinorPerHour / 100).toFixed(2)}"></label>
        </div>
        <div class="row">
          <label class="field"><span>Рабочий день с</span><input type="number" id="setFrom" min="0" max="23" value="${s.workdayStartHour}"></label>
          <label class="field"><span>до</span><input type="number" id="setTo" min="0" max="23" value="${s.workdayEndHour}"></label>
        </div>
        <div class="divider"></div>
        <h3>Напоминания</h3>
        <div class="hint">Напоминания только уведомляют. Система никогда не останавливает таймер сама и не блокирует интерфейс <b>(БП-10)</b>.</div>
        <label class="field" style="display:flex;gap:8px;align-items:center">
          <input type="checkbox" id="setRemEnabled" ${s.reminders.enabled ? 'checked' : ''} style="width:auto">
          <span style="margin:0">Показывать напоминания</span>
        </label>
        <div class="row">
          <label class="field"><span>Таймер не запущен, мин</span><input type="number" id="setIdle" value="${s.reminders.idleTimerMinutes}"></label>
          <label class="field"><span>Слишком длинный таймер, ч</span><input type="number" id="setLong" value="${s.reminders.longTimerHours}"></label>
          <label class="field"><span>Перерыв каждые, мин</span><input type="number" id="setBreak" value="${s.reminders.breakEveryMinutes}"></label>
        </div>
        <button class="btn primary" data-act="settings-save">Сохранить настройки</button>
      </div>

      <div class="card">
        <h2>Перенос между устройствами</h2>
        <div class="hint">Выгрузка — тот же открытый формат, что и на диске. Ни подписки, ни сети для этого не нужно <b>(БП-11)</b>.</div>
        <div class="row">
          <a class="btn primary" href="/api/data/export" download>${ic('download')} Выгрузить все данные</a>
          <label class="btn shrink">${ic('upload')} Загрузить из файла
            <input type="file" accept="application/json,.json" id="importFile" style="display:none"></label>
        </div>
        <div class="small dim" style="margin-top:10px">
          Файл данных: <code>${esc(S._derived.dataFile)}</code><br>
          Перед импортом создаётся резервная копия текущих данных.
        </div>
        <div class="divider"></div>
        <h3>Корзина (${trash.length})</h3>
        ${trash.length ? trash.slice(0, 12).map((t) => `
          <div class="list-item">
            <div class="grow">
              <div class="title">${esc(trashLabel(t))}</div>
              <div class="sub">${new Date(t.at).toLocaleString('ru-RU')}${t.reason ? ' · ' + esc(t.reason) : ''}</div>
            </div>
            <button class="btn sm" data-act="trash-restore" data-id="${t.id}">${ic('restore')} Вернуть</button>
            <button class="btn sm ghost danger" data-act="trash-purge" data-id="${t.id}">Стереть</button>
          </div>`).join('') : '<div class="empty">Корзина пуста</div>'}
      </div>
    </div>

    <div class="card pad0">
      <div class="card-head"><h2>Журнал изменений</h2><div class="spacer"></div>
        <span class="muted small">Последние 60 записей из ${S.audit.length}</span></div>
      <table><thead><tr><th>Когда</th><th>Действие</th><th>Что изменилось</th></tr></thead>
        <tbody>${log.map((a) => `<tr>
          <td class="num small">${new Date(a.at).toLocaleString('ru-RU')}</td>
          <td class="small"><code>${esc(a.action)}</code></td>
          <td class="small">${esc(auditSummary(a))}</td>
        </tr>`).join('')}</tbody></table>
    </div>`;
}

function trashLabel(item) {
  const p = item.payload;
  if (item.kind === 'entry') return `Интервал ${fmtMinutes(p.minutes)} · ${fmtMoney(p.amountMinor, p.currency)}`;
  if (item.kind === 'task') return `Задача «${p.task.title}» и ${p.entries.length} интервал(ов)`;
  if (item.kind === 'client') return `Клиент «${p.client.name}»: ${p.projects.length} проект(ов), ${p.entries.length} интервал(ов)`;
  if (item.kind === 'report') return `Отчёт № ${p.number}`;
  return item.kind;
}

function auditSummary(a) {
  if (a.note) return a.note;
  if (a.before && a.after && a.before.minutes !== undefined) {
    return `${fmtMinutes(a.before.minutes)} → ${fmtMinutes(a.after.minutes)}`;
  }
  if (a.after && a.after.number) return `отчёт № ${a.after.number}`;
  if (a.after && a.after.name) return a.after.name;
  if (a.after && a.after.title) return a.after.title;
  return '—';
}

// ─────────────────────────────────────────────────────── отрисовка

const VIEWS = {
  today: viewToday,
  work: viewWork,
  calendar: viewCalendar,
  finance: viewFinance,
  reports: viewReports,
  plugins: viewPlugins,
  data: viewData
};

function render() {
  if (!S) return;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  renderTimerbar();
  $('#content').innerHTML = VIEWS[view]();
  const saved = S._derived.lastSavedAt;
  $('#saveState').textContent = saved ? `Сохранено в ${clock(saved)}` : '';
}

function go(next) {
  view = next;
  localStorage.setItem('solo.view', next);
  render();
}

// ─────────────────────────────────────────────────────── диалоги сущностей

async function entityDialog({ title, fields, submitLabel = 'Сохранить' }) {
  const html = fields.map((f) => {
    if (f.type === 'select') {
      return `<label class="field"><span>${esc(f.label)}</span><select name="${f.name}">${f.options}</select></label>`;
    }
    if (f.type === 'textarea') {
      return `<label class="field"><span>${esc(f.label)}</span><textarea name="${f.name}" rows="2">${esc(f.value || '')}</textarea></label>`;
    }
    return `<label class="field"><span>${esc(f.label)}</span>
      <input type="${f.type || 'text'}" name="${f.name}" value="${esc(f.value == null ? '' : f.value)}" placeholder="${esc(f.placeholder || '')}"></label>`;
  }).join('');
  const res = await showModal({
    title,
    html,
    buttons: [{ label: 'Отмена', action: null, cls: 'btn ghost' }, { label: submitLabel, action: 'ok', cls: 'btn primary' }]
  });
  return res ? res.data : null;
}

async function recoveryDialog() {
  const rec = S.recovery;
  const entry = byId(S.entries, rec.entryId);
  if (!entry) return;
  const minutes = Math.round((rec.lastHeartbeatAt - rec.startedAt) / 60000);
  const res = await showModal({
    title: 'Найден незавершённый интервал',
    html: `<p>Прошлый сеанс завершился аварийно — таймер по задаче <b>${esc(taskLabel(entry.taskId))}</b> остался запущенным.</p>
      <p class="muted small">Начат в ${clock(rec.startedAt)}, последнее автосохранение в ${clock(rec.lastHeartbeatAt)} — это ${fmtMinutes(minutes)}.
      Учтённое время не выбрасывается: подтвердите окончание или укажите своё.</p>
      <label class="field"><span>Окончание интервала</span>
        <input type="datetime-local" name="endedAt" value="${toLocalInput(rec.lastHeartbeatAt)}"></label>`,
    buttons: [
      { label: 'Отбросить интервал', action: 'discard', cls: 'btn ghost danger' },
      { label: 'Восстановить', action: 'accept', cls: 'btn primary' }
    ]
  });
  if (!res) return; // окно закрыто — предложение останется на следующий запуск
  if (res.action === 'discard') await cmd('recovery.discard', {});
  else await cmd('recovery.accept', { endedAt: res.data.endedAt });
}

async function entryDialog(entry) {
  const data = await entityDialog({
    title: entry ? 'Изменить интервал' : 'Внести интервал вручную',
    submitLabel: entry ? 'Сохранить правку' : 'Добавить',
    fields: [
      { name: 'taskId', label: 'Задача', type: 'select', options: taskOptions(entry ? entry.taskId : null) },
      { name: 'startedAt', label: 'Начало', type: 'datetime-local', value: toLocalInput(entry ? entry.startedAt : Date.now() - 3600000) },
      { name: 'endedAt', label: 'Окончание', type: 'datetime-local', value: toLocalInput(entry ? entry.endedAt : Date.now()) },
      { name: 'note', label: 'Комментарий (попадёт в отчёт клиенту)', value: entry ? entry.note : '' },
      { name: 'reason', label: entry ? 'Причина правки (для журнала)' : 'Почему вручную (для журнала)', value: '', placeholder: 'например: забыл включить таймер' }
    ]
  });
  if (!data) return;
  if (!data.taskId) return toast('Выберите задачу', 'error');
  if (entry) {
    await cmd('entry.update', {
      id: entry.id,
      patch: { taskId: data.taskId, startedAt: data.startedAt, endedAt: data.endedAt, note: data.note },
      reason: data.reason
    });
  } else {
    await cmd('entry.createManual', data);
  }
}

// ─────────────────────────────────────────────────────── действия

const ACTIONS = {
  async 'timer-start'(el) { await cmd('timer.start', { taskId: el.dataset.task }); },

  async 'timer-start-quick'() {
    const select = $('#quickTask');
    if (!select || !select.value) return toast('Сначала создайте задачу', 'error');
    await cmd('timer.start', { taskId: select.value });
  },

  async 'timer-stop'() { await cmd('timer.stop', {}); },
  async 'timer-discard'() { await cmd('timer.discard', {}); },

  async 'entry-confirm'(el) { await cmd('entry.setState', { ids: [el.dataset.id], state: 'confirmed' }); },
  async 'entry-unconfirm'(el) { await cmd('entry.setState', { ids: [el.dataset.id], state: 'draft' }); },
  async 'entry-delete'(el) { await cmd('entry.delete', { id: el.dataset.id }); },
  async 'entry-edit'(el) { await entryDialog(byId(S.entries, el.dataset.id)); },
  async 'entry-manual'() { await entryDialog(null); },

  async 'confirm-all-today'() {
    const ids = entriesOfDay(dayKey(Date.now())).filter((e) => e.state === 'draft').map((e) => e.id);
    await cmd('entry.setState', { ids, state: 'confirmed' });
  },

  async 'entry-history'(el) {
    const items = await fetch(`/api/audit?entityId=${encodeURIComponent(el.dataset.id)}`).then((r) => r.json());
    await showModal({
      title: 'Журнал изменений интервала',
      html: items.items.length ? `<table><tbody>${items.items.map((a) => `<tr>
          <td class="small num">${new Date(a.at).toLocaleString('ru-RU')}</td>
          <td class="small"><code>${esc(a.action)}</code></td>
          <td class="small">${esc(auditSummary(a))}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Записей нет</p>',
      buttons: [{ label: 'Закрыть', action: 'ok', cls: 'btn' }]
    });
  },

  'select-client'(el) { ui.clientId = el.dataset.id; ui.projectId = null; render(); },
  'select-project'(el) { ui.projectId = el.dataset.id; render(); },

  async 'client-add'() {
    const data = await entityDialog({
      title: 'Новый клиент',
      fields: [
        { name: 'name', label: 'Название', placeholder: 'ООО Ромашка' },
        { name: 'contact', label: 'Контакт', placeholder: 'почта, телеграм' },
        { name: 'rate', label: 'Ставка за час (необязательно)', placeholder: '2000' }
      ]
    });
    if (data && data.name) { const r = await cmd('client.create', data); if (r) ui.clientId = r.client.id; render(); }
  },

  async 'client-edit'(el) {
    const c = byId(S.clients, el.dataset.id);
    const data = await entityDialog({
      title: 'Клиент',
      fields: [
        { name: 'name', label: 'Название', value: c.name },
        { name: 'contact', label: 'Контакт', value: c.contact },
        { name: 'rate', label: 'Ставка за час (пусто — по умолчанию)', value: c.rateMinorPerHour ? (c.rateMinorPerHour / 100).toFixed(2) : '' },
        { name: 'note', label: 'Заметка', type: 'textarea', value: c.note }
      ]
    });
    if (data) await cmd('client.update', { id: c.id, patch: data });
  },

  async 'client-delete'(el) { await cmd('client.delete', { id: el.dataset.id }); },

  async 'project-add'() {
    const data = await entityDialog({
      title: 'Новый проект',
      fields: [
        { name: 'name', label: 'Название', placeholder: 'Сайт-визитка' },
        { name: 'rate', label: 'Ставка за час (пусто — ставка клиента)', placeholder: '' }
      ]
    });
    if (data && data.name) { const r = await cmd('project.create', { ...data, clientId: ui.clientId }); if (r) ui.projectId = r.project.id; render(); }
  },

  async 'project-edit'(el) {
    const p = byId(S.projects, el.dataset.id);
    const data = await entityDialog({
      title: 'Проект',
      fields: [
        { name: 'name', label: 'Название', value: p.name },
        { name: 'rate', label: 'Ставка за час (пусто — ставка клиента)', value: p.rateMinorPerHour ? (p.rateMinorPerHour / 100).toFixed(2) : '' }
      ]
    });
    if (data) await cmd('project.update', { id: p.id, patch: data });
  },

  async 'task-add'() {
    const data = await entityDialog({
      title: 'Новая задача',
      fields: [
        { name: 'title', label: 'Название', placeholder: 'Вёрстка главной страницы' },
        { name: 'estimateMinutes', label: 'Оценка, минут (необязательно)', type: 'number', placeholder: '240' },
        { name: 'rate', label: 'Ставка за час (пусто — ставка проекта)', placeholder: '' }
      ]
    });
    if (data && data.title) await cmd('task.create', { ...data, projectId: ui.projectId });
  },

  async 'task-edit'(el) {
    const t = byId(S.tasks, el.dataset.id);
    const data = await entityDialog({
      title: 'Задача',
      fields: [
        { name: 'title', label: 'Название', value: t.title },
        { name: 'status', label: 'Статус', type: 'select', options: Object.entries(STATUS_RU).map(([k, v]) => `<option value="${k}"${k === t.status ? ' selected' : ''}>${v}</option>`).join('') },
        { name: 'estimateMinutes', label: 'Оценка, минут', type: 'number', value: t.estimateMinutes || '' },
        { name: 'rate', label: 'Ставка за час (пусто — ставка проекта)', value: t.rateMinorPerHour ? (t.rateMinorPerHour / 100).toFixed(2) : '' }
      ]
    });
    if (data) await cmd('task.update', { id: t.id, patch: data });
  },

  async 'task-delete'(el) { await cmd('task.delete', { id: el.dataset.id }); },

  async 'plan-add'(el) {
    const data = await entityDialog({
      title: `План на ${humanDay(el.dataset.date)}`,
      fields: [
        { name: 'title', label: 'Что планируем', placeholder: 'Правки по макету' },
        { name: 'taskId', label: 'Задача (необязательно)', type: 'select', options: `<option value="">— без задачи —</option>${taskOptions()}` },
        { name: 'plannedMinutes', label: 'Сколько минут', type: 'number', value: 60 }
      ]
    });
    if (data) await cmd('plan.create', { ...data, date: el.dataset.date });
  },

  async 'plan-toggle'(el) { await cmd('plan.update', { id: el.dataset.id, patch: { done: el.checked } }); },
  async 'plan-delete'(el) { await cmd('plan.delete', { id: el.dataset.id }); },

  'week-prev'() { ui.weekStart = addDays(ui.weekStart, -7); render(); },
  'week-next'() { ui.weekStart = addDays(ui.weekStart, 7); render(); },
  'week-today'() { ui.weekStart = null; render(); },

  'report-field'(el) {
    ui.reportForm[el.dataset.field] = el.value;
    if (el.dataset.field === 'clientId') ui.reportForm.projectId = '';
    render();
  },

  async 'report-create'() {
    const f = ui.reportForm;
    const r = await cmd('report.create', {
      clientId: f.clientId, projectId: f.projectId || null, from: f.from, to: f.to,
      title: f.title || '', supersedesId: f.supersedesId || null
    });
    if (r) {
      ui.reportForm.supersedesId = '';
      toast(`Отчёт № ${r.report.number} сформирован: ${fmtMinutes(r.report.totalMinutes)}, ${fmtMoney(r.report.totalMinor, r.report.currency)}`, 'ok');
      window.open(`/api/reports/${r.report.id}/render`, '_blank');
    }
  },

  'report-open'(el) { window.open(`/api/reports/${el.dataset.id}/render?${exporterQuery(el.dataset.id)}`, '_blank'); },
  'report-download'(el) { window.location.href = `/api/reports/${el.dataset.id}/render?${exporterQuery(el.dataset.id)}&download=1`; },

  async 'report-unlock'(el) {
    const data = await entityDialog({
      title: 'Исправление выданного отчёта',
      submitLabel: 'Разблокировать интервалы',
      fields: [{ name: 'reason', label: 'Причина исправления (попадёт в журнал)', placeholder: 'клиент попросил разбить строку' }]
    });
    if (data) {
      const r = await cmd('report.unlock', { id: el.dataset.id, reason: data.reason });
      if (r) toast('Интервалы освобождены. Сам документ остался неизменным — после правок выпустите новую версию.', 'ok');
    }
  },

  async 'report-delete'(el) { await cmd('report.delete', { id: el.dataset.id }); },

  async 'plugin-toggle'(el) {
    const enabled = el.checked;
    if (enabled) {
      const plugin = S._derived.plugins.find((p) => p.id === el.dataset.id);
      const ok = await showModal({
        title: `Включить «${plugin.name}»?`,
        html: `<p class="muted">Плагин получит следующие разрешения:</p>
          ${plugin.permissions.length ? plugin.permissions.map((p) => `<div class="perm"><code>${esc(p.code)}</code> ${esc(p.description)}</div>`).join('') : '<p class="muted small">Разрешения не требуются.</p>'}
          <p class="small dim" style="margin-top:12px">Плагин исполняется изолированно и получает только копию данных. Отключить его можно в любой момент.</p>`,
        buttons: [{ label: 'Отмена', action: null, cls: 'btn ghost' }, { label: 'Включить и выдать разрешения', action: 'ok', cls: 'btn primary' }]
      });
      if (!ok) { render(); return; }
    }
    await cmd('plugin.setEnabled', { id: el.dataset.id, enabled });
  },

  async 'plugins-reload'() {
    const res = await fetch('/api/plugins/reload', { method: 'POST' }).then((r) => r.json());
    S = res.state;
    render();
    toast('Плагины перезагружены', 'ok');
  },

  async 'settings-save'() {
    await cmd('settings.update', {
      patch: {
        currency: $('#setCurrency').value,
        defaultRate: $('#setRate').value,
        workdayStartHour: $('#setFrom').value,
        workdayEndHour: $('#setTo').value,
        reminders: {
          enabled: $('#setRemEnabled').checked,
          idleTimerMinutes: Number($('#setIdle').value),
          longTimerHours: Number($('#setLong').value),
          breakEveryMinutes: Number($('#setBreak').value)
        }
      }
    });
    toast('Настройки сохранены', 'ok');
  },

  async 'trash-restore'(el) { await cmd('trash.restore', { id: el.dataset.id }); },
  async 'trash-purge'(el) { await cmd('trash.purge', { id: el.dataset.id }); }
};

function exporterQuery(reportId) {
  const select = document.querySelector(`[data-act="exporter-pick"][data-id="${reportId}"]`);
  const [pluginId, exporterId] = (select ? select.value : 'core:html').split(':');
  return `plugin=${encodeURIComponent(pluginId)}&exporter=${encodeURIComponent(exporterId)}`;
}

// ─────────────────────────────────────────────────────── события

document.addEventListener('click', (event) => {
  const navBtn = event.target.closest('[data-view]');
  if (navBtn) { go(navBtn.dataset.view); return; }
  const el = event.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
  const handler = ACTIONS[el.dataset.act];
  if (handler) { event.preventDefault(); handler(el); }
});

document.addEventListener('change', (event) => {
  const el = event.target.closest('[data-act]');
  if (!el) return;
  const handler = ACTIONS[el.dataset.act];
  if (handler && (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'date')) handler(el);
});

document.addEventListener('change', async (event) => {
  if (event.target.id !== 'importFile') return;
  const file = event.target.files[0];
  if (!file) return;
  const ok = await confirmDialog(
    'Импорт данных',
    `Файл «${file.name}» заменит текущие данные. Резервная копия текущих данных будет создана автоматически.`,
    'Импортировать'
  );
  if (!ok) return;
  const text = await file.text();
  const res = await fetch('/api/data/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, mode: 'replace' })
  }).then((r) => r.json());
  if (!res.ok) return toast(res.message, 'error');
  S = res.state;
  render();
  toast('Данные импортированы. Резервная копия прежних данных сохранена рядом с файлом данных.', 'ok');
});

// Горячие клавиши: пробел с Ctrl — старт/стоп последней задачи
document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey || event.code !== 'Space') return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  event.preventDefault();
  if (S.activeTimer) cmd('timer.stop', {});
  else {
    const last = [...S.entries].sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0))[0];
    if (last) cmd('timer.start', { taskId: last.taskId });
    else toast('Нет задачи для запуска — создайте её на вкладке «Клиенты и задачи»', 'warn');
  }
});

// ─────────────────────────────────────────────────────── напоминания (БП-10)

function checkReminders() {
  if (!S || !S.settings.reminders.enabled) return;
  const r = S.settings.reminders;
  const now = Date.now();
  const hour = new Date().getHours();
  const entry = activeEntry();
  const once = (key, ms) => {
    if (ui.remindedAt[key] && now - ui.remindedAt[key] < ms) return false;
    ui.remindedAt[key] = now;
    return true;
  };

  if (entry) {
    const minutes = Math.floor((now - entry.startedAt) / 60000);
    if (minutes >= r.longTimerHours * 60 && once('long', 60 * 60000)) {
      toast(`Таймер идёт уже ${fmtMinutes(minutes)}. Если вы забыли его выключить — поправьте интервал, правка сохранится в журнале.`, 'warn');
    } else if (r.breakEveryMinutes && minutes > 0 && minutes % r.breakEveryMinutes === 0 && once('break', r.breakEveryMinutes * 60000 - 5000)) {
      toast(`${fmtMinutes(minutes)} без перерыва. Самое время встать.`, 'warn');
    }
  } else if (hour >= S.settings.workdayStartHour && hour < S.settings.workdayEndHour) {
    const lastEnd = Math.max(0, ...S.entries.filter((e) => e.endedAt).map((e) => e.endedAt));
    const idle = lastEnd ? Math.floor((now - lastEnd) / 60000) : Infinity;
    if (idle >= r.idleTimerMinutes && S.tasks.length && once('idle', 30 * 60000)) {
      toast('Таймер не запущен. Работаете без учёта? Время можно внести и вручную.', 'warn');
    }
  }
}

// ─────────────────────────────────────────────────────── запуск

async function boot() {
  await loadState();
  render();
  if (S.recovery) await recoveryDialog();

  setInterval(tickClock, 1000);
  setInterval(heartbeat, 15000);
  setInterval(checkReminders, 60000);
  // Мягкая синхронизация: если состояние поменяли из другой вкладки
  setInterval(async () => {
    if (document.hidden || $('#modal').hidden === false) return;
    const before = S.audit.length + S.entries.length;
    await loadState();
    if (S.audit.length + S.entries.length !== before) render();
  }, 20000);
}

boot();
