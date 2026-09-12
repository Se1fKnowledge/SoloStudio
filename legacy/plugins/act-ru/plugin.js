// Плагин SoloStudio: акт выполненных работ в привычном для российского
// документооборота виде. Пример того, как ниша закрывается расширением,
// а не изменением ядра (БТ-7).

module.exports = {
  id: 'act-ru',
  name: 'Акт выполненных работ (RU)',
  version: '1.0.0',
  author: 'SoloStudio',
  description: 'Печатная форма акта со строками работ, итогом и местом для подписей.',
  permissions: ['reports:read', 'settings:read'],
  exporters: [
    {
      id: 'act-html',
      title: 'Акт (HTML для печати)',
      extension: 'html',
      mime: 'text/html; charset=utf-8',
      render(view) {
        const r = view.report;
        const esc = solo.escapeHtml;
        const rows = r.lines
          .map(
            (line, i) => `<tr>
              <td class="c">${i + 1}</td>
              <td>${esc(line.taskTitle)}${line.projectName ? '<div class="sub">' + esc(line.projectName) + '</div>' : ''}</td>
              <td class="c">час</td>
              <td class="r">${(line.minutes / 60).toFixed(2).replace('.', ',')}</td>
              <td class="r">${esc(solo.format.money(line.rateMinorPerHour, r.currency))}</td>
              <td class="r">${esc(solo.format.money(line.amountMinor, r.currency))}</td>
            </tr>`
          )
          .join('');

        return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<title>Акт ${esc(r.number)}</title>
<style>
 body{font:13px/1.45 "Times New Roman",serif;color:#000;background:#fff;margin:0;padding:36px}
 .wrap{max-width:760px;margin:0 auto}
 h1{font-size:16px;text-align:center;margin:0 0 6px}
 .sub2{text-align:center;color:#333;margin-bottom:22px}
 table{width:100%;border-collapse:collapse;margin:16px 0}
 th,td{border:1px solid #000;padding:6px 8px;vertical-align:top}
 th{background:#f0f0f0;font-size:12px}
 td.r{text-align:right;white-space:nowrap}
 td.c{text-align:center;white-space:nowrap}
 .sub{color:#444;font-size:11px}
 .total{margin-top:10px;text-align:right;font-size:14px}
 .signs{display:flex;justify-content:space-between;margin-top:48px;gap:40px}
 .sign{flex:1}
 .line{border-bottom:1px solid #000;height:26px;margin-bottom:4px}
 .hint{font-size:11px;color:#444}
 @media print{body{padding:0}}
</style></head><body><div class="wrap">
 <h1>АКТ № ${esc(r.number)}<br>сдачи-приёмки выполненных работ</h1>
 <div class="sub2">от ${esc(solo.format.day(r.createdAt))} · период работ: ${esc(r.periodFrom)} — ${esc(r.periodTo)}</div>
 <p><b>Заказчик:</b> ${esc(r.clientName)}<br>
 <b>Исполнитель:</b> ______________________________________________<br>
 ${r.projectName ? '<b>Проект:</b> ' + esc(r.projectName) : ''}</p>
 <table>
  <thead><tr><th>№</th><th>Наименование работ</th><th>Ед.</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr></thead>
  <tbody>${rows}</tbody>
 </table>
 <div class="total">Итого: <b>${esc(solo.format.money(r.totalMinor, r.currency))}</b> за ${esc(solo.format.minutes(r.totalMinutes))}</div>
 <p class="hint">Работы выполнены полностью и в срок. Заказчик претензий по объёму, качеству и срокам не имеет.<br>
 Учёт времени вёлся по фактическим интервалам работы, округление: ${esc(r.roundingRule)}.</p>
 <div class="signs">
  <div class="sign"><div class="line"></div><div class="hint">Исполнитель (подпись, расшифровка)</div></div>
  <div class="sign"><div class="line"></div><div class="hint">Заказчик (подпись, расшифровка)</div></div>
 </div>
</div></body></html>`;
      }
    }
  ]
};
