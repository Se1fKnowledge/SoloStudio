'use strict';
// Отчёт-таймшит для клиента.
// БП-5: после выпуска отчёт заморожен — строки и итоги хранятся внутри самого
//       отчёта и никогда не пересчитываются из живых данных.
// БП-6: в отчёт попадают данные только адресата; нумерация — своя на каждого
//       клиента, поэтому номер не раскрывает существование других клиентов.
// БП-8: включаются только подтверждённые и ещё не выставленные интервалы.

const { id } = require('./ids');
const time = require('./time');
const money = require('./money');
const { byId } = require('./rates');

function eligibleEntries(state, { clientId, projectId = null, fromKey, toKey }) {
  const from = time.startOfDay(fromKey);
  const to = time.endOfDay(toKey);
  return state.entries
    .filter((e) => e.clientId === clientId)
    .filter((e) => (projectId ? e.projectId === projectId : true))
    .filter((e) => e.endedAt !== null && e.endedAt !== undefined)
    .filter((e) => e.state === 'confirmed' && !e.reportId)
    .filter((e) => e.endedAt >= from && e.endedAt <= to)
    .sort((a, b) => a.startedAt - b.startedAt);
}

function build(state, { clientId, projectId = null, fromKey, toKey, title = '', supersedesId = null }) {
  const client = byId(state.clients, clientId);
  if (!client) throw new Error('Клиент не найден');
  const project = projectId ? byId(state.projects, projectId) : null;
  const entries = eligibleEntries(state, { clientId, projectId, fromKey, toKey });
  if (entries.length === 0) {
    throw new Error('Нет подтверждённых и ещё не выставленных интервалов за период (БП-8)');
  }

  const byTask = new Map();
  for (const e of entries) {
    if (!byTask.has(e.taskId)) byTask.set(e.taskId, []);
    byTask.get(e.taskId).push(e);
  }

  const lines = [];
  for (const [taskId, list] of byTask) {
    const task = byId(state.tasks, taskId);
    const proj = task ? byId(state.projects, task.projectId) : null;
    const minutes = list.reduce((s, e) => s + e.minutes, 0);
    const amountMinor = list.reduce((s, e) => s + e.amountMinor, 0);
    lines.push({
      taskId,
      taskTitle: task ? task.title : '(задача удалена)',
      projectName: proj ? proj.name : '',
      status: task ? task.status : 'unknown',
      minutes,
      amountMinor,
      rateMinorPerHour: list[0].rateMinorPerHour,
      intervals: list.map((e) => ({
        startedAt: e.startedAt,
        endedAt: e.endedAt,
        minutes: e.minutes,
        amountMinor: e.amountMinor,
        note: e.note || '',
        source: e.source,
        edited: !!e.edited
      }))
    });
  }
  lines.sort((a, b) => a.taskTitle.localeCompare(b.taskTitle, 'ru'));

  const year = new Date().getFullYear();
  client.reportSeq = (client.reportSeq || 0) + 1;
  const number = `${client.code}-${year}-${String(client.reportSeq).padStart(3, '0')}`;

  const report = {
    id: id('rep'),
    number,
    title: title || `Отчёт о выполненных работах ${fromKey} — ${toKey}`,
    clientId,
    clientName: client.name,
    projectId: project ? project.id : null,
    projectName: project ? project.name : null,
    periodFrom: fromKey,
    periodTo: toKey,
    createdAt: Date.now(),
    currency: state.settings.currency,
    roundingRule: money.ROUNDING_RULE,
    lines,
    totalMinutes: lines.reduce((s, l) => s + l.minutes, 0),
    totalMinor: lines.reduce((s, l) => s + l.amountMinor, 0),
    entryIds: entries.map((e) => e.id),
    supersedesId,
    supersededById: null,
    unlockedAt: null,
    unlockReason: null
  };
  return report;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/**
 * Встроенный экспортер: печатаемый HTML (в PDF — печатью из браузера).
 * Работает всегда, даже когда все плагины выключены.
 *
 * Это единственное, что видит заказчик, поэтому документ оформлен как документ:
 * фиксированная светлая тема, системные шрифты, готовность к печати.
 */
function renderHtml(report) {
  const cur = report.currency;
  // Даты форматируются своими средствами: см. комментарий в core/time.js —
  // на части сборок Node локаль ru-RU недоступна, а документ уходит клиенту.
  const dateRu = time.formatDateRu;
  const dayRu = time.formatDayShortRu;

  const rows = report.lines
    .map((line) => {
      const intervals = line.intervals
        .map((iv) => `<div class="iv">
            <span class="iv-when">${escapeHtml(dayRu(time.dayKey(iv.startedAt)))}, ${escapeHtml(time.formatClock(iv.startedAt))}–${escapeHtml(time.formatClock(iv.endedAt))}</span>
            <span class="iv-dur">${escapeHtml(time.formatMinutes(iv.minutes))}</span>
            <span class="iv-note">${escapeHtml(iv.note)}</span>
          </div>`)
        .join('');
      return `<tr>
      <td>
        <div class="task">${escapeHtml(line.taskTitle)}</div>
        <div class="sub">${line.projectName ? escapeHtml(line.projectName) + ' · ' : ''}${escapeHtml(statusRu(line.status))}</div>
        <div class="intervals">${intervals}</div>
      </td>
      <td class="r nowrap">${escapeHtml(time.formatMinutes(line.minutes))}</td>
      <td class="r nowrap dim">${escapeHtml(money.formatMinor(line.rateMinorPerHour, cur))}/ч</td>
      <td class="r nowrap strong">${escapeHtml(money.formatMinor(line.amountMinor, cur))}</td>
    </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(report.number)} — ${escapeHtml(report.clientName)}</title>
<style>
  :root {
    color-scheme: light;
    --ink: #12151b;
    --ink-2: #59616f;
    --ink-3: #8d95a3;
    --line: #e7eaf0;
    --line-2: #d3d8e2;
    --accent: #4c5ce8;
    --accent-soft: #eef0fe;
    --paper: #ffffff;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 40px 24px 64px;
    background: #f2f4f8;
    font: 14px/1.55 -apple-system, "Segoe UI", system-ui, Roboto, Arial, sans-serif;
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
  }
  .sheet {
    max-width: 840px; margin: 0 auto; background: var(--paper);
    border-radius: 16px; padding: 44px 48px 36px;
    box-shadow: 0 1px 2px rgba(18,21,27,.06), 0 12px 40px rgba(18,21,27,.09);
  }

  .head { display: flex; gap: 28px; align-items: flex-start; margin-bottom: 30px; }
  .head-main { flex: 1; min-width: 0; }
  h1 { font-size: 23px; line-height: 1.25; margin: 0 0 12px; letter-spacing: -.02em; font-weight: 660; }
  .facts { font-size: 13px; color: var(--ink-2); }
  .facts div { margin-top: 3px; }
  .facts b { color: var(--ink); font-weight: 600; }
  .revision {
    display: inline-block; margin-top: 10px; padding: 4px 10px; border-radius: 999px;
    background: var(--accent-soft); color: var(--accent); font-size: 12px; font-weight: 600;
  }

  .total-card {
    flex: 0 0 auto; text-align: right; padding: 16px 20px; border-radius: 12px;
    background: var(--accent-soft); border: 1px solid #dfe3fd; min-width: 200px;
  }
  .total-card .num { font-size: 12px; color: var(--accent); font-weight: 650; letter-spacing: .02em; }
  .total-card .sum {
    font-size: 26px; font-weight: 680; letter-spacing: -.03em; margin-top: 6px;
    font-variant-numeric: tabular-nums; color: var(--ink);
  }
  .total-card .hrs { font-size: 12.5px; color: var(--ink-2); margin-top: 2px; }

  table { width: 100%; border-collapse: collapse; }
  th {
    text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: .08em;
    color: var(--ink-3); font-weight: 650; padding: 0 12px 10px; border-bottom: 1px solid var(--line-2);
  }
  th:first-child { padding-left: 0; }
  th:last-child { padding-right: 0; }
  td { border-bottom: 1px solid var(--line); padding: 16px 12px; vertical-align: top; }
  td:first-child { padding-left: 0; }
  td:last-child { padding-right: 0; }
  td.r { text-align: right; }
  .nowrap { white-space: nowrap; }
  .dim { color: var(--ink-2); }
  .strong { font-weight: 640; font-variant-numeric: tabular-nums; }
  .task { font-weight: 620; letter-spacing: -.01em; }
  .sub { color: var(--ink-3); font-size: 12px; margin-top: 2px; }

  .intervals { margin-top: 10px; padding-left: 12px; border-left: 2px solid var(--line); }
  .iv { display: flex; gap: 14px; font-size: 12px; color: var(--ink-2); padding: 2px 0; }
  .iv-when { min-width: 140px; font-variant-numeric: tabular-nums; }
  .iv-dur { min-width: 84px; font-variant-numeric: tabular-nums; }
  .iv-note { color: var(--ink-3); }

  .totals { display: flex; justify-content: flex-end; gap: 40px; padding: 20px 0 4px; font-size: 15px; }
  .totals .label { color: var(--ink-2); }
  .totals .value { font-weight: 680; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
  .totals .value.big { font-size: 19px; }

  .footer {
    margin-top: 28px; padding-top: 14px; border-top: 1px solid var(--line);
    color: var(--ink-3); font-size: 11.5px; line-height: 1.6;
    display: flex; justify-content: space-between; gap: 20px; flex-wrap: wrap;
  }

  @media (max-width: 640px) {
    body { padding: 16px 12px 40px; }
    .sheet { padding: 26px 20px; border-radius: 12px; }
    .head { flex-direction: column; gap: 18px; }
    .total-card { align-self: stretch; text-align: left; }
    .iv { flex-wrap: wrap; gap: 4px 14px; }
  }

  @media print {
    body { background: #fff; padding: 0; }
    .sheet { box-shadow: none; border-radius: 0; padding: 0; max-width: none; }
    tr { break-inside: avoid; }
    .total-card { border-color: var(--line-2); }
  }
</style></head>
<body>
<div class="sheet">
  <div class="head">
    <div class="head-main">
      <h1>${escapeHtml(report.title)}</h1>
      <div class="facts">
        <div>Заказчик: <b>${escapeHtml(report.clientName)}</b></div>
        ${report.projectName ? `<div>Проект: <b>${escapeHtml(report.projectName)}</b></div>` : ''}
        <div>Период работ: <b>${escapeHtml(dayRu(report.periodFrom))} — ${escapeHtml(dayRu(report.periodTo))}</b></div>
        <div>Дата отчёта: ${escapeHtml(dateRu(report.createdAt))}</div>
        ${report.supersedesId ? '<div class="revision">Уточнённая версия ранее выданного отчёта</div>' : ''}
      </div>
    </div>
    <div class="total-card">
      <div class="num">ОТЧЁТ № ${escapeHtml(report.number)}</div>
      <div class="sum">${escapeHtml(money.formatMinor(report.totalMinor, cur))}</div>
      <div class="hrs">за ${escapeHtml(time.formatMinutes(report.totalMinutes))} работы</div>
    </div>
  </div>

  <table>
    <thead><tr>
      <th>Задача и интервалы работы</th>
      <th class="r">Время</th>
      <th class="r">Ставка</th>
      <th class="r">Стоимость</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="totals">
    <div><span class="label">Всего времени</span> &nbsp;<span class="value">${escapeHtml(time.formatMinutes(report.totalMinutes))}</span></div>
    <div><span class="label">К оплате</span> &nbsp;<span class="value big">${escapeHtml(money.formatMinor(report.totalMinor, cur))}</span></div>
  </div>

  <div class="footer">
    <div>Время учтено по фактическим интервалам работы. Округление: ${escapeHtml(report.roundingRule)}.</div>
    <div>Сформировано в SoloStudio · ${escapeHtml(time.formatStampRu(report.createdAt))}</div>
  </div>
</div>
</body></html>`;
}

function statusRu(status) {
  return { todo: 'к работе', doing: 'в работе', done: 'готово', unknown: '—' }[status] || status;
}

module.exports = { build, eligibleEntries, renderHtml, escapeHtml, statusRu };
