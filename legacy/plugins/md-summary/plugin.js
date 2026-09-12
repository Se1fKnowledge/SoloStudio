// Плагин SoloStudio: краткая сводка по отчёту в Markdown —
// удобно вставить прямо в переписку с заказчиком.

module.exports = {
  id: 'md-summary',
  name: 'Сводка в Markdown',
  version: '1.0.0',
  author: 'SoloStudio',
  description: 'Короткий текстовый отчёт для отправки сообщением в мессенджере.',
  permissions: ['reports:read'],
  exporters: [
    {
      id: 'md',
      title: 'Markdown (для сообщения)',
      extension: 'md',
      mime: 'text/markdown; charset=utf-8',
      render(view) {
        const r = view.report;
        const out = [];
        out.push(`**${r.title}**`);
        out.push('');
        out.push(`Отчёт № ${r.number} · ${r.clientName}${r.projectName ? ' · ' + r.projectName : ''}`);
        out.push(`Период: ${r.periodFrom} — ${r.periodTo}`);
        out.push('');
        out.push('| Задача | Статус | Время | Стоимость |');
        out.push('|---|---|---:|---:|');
        for (const line of r.lines) {
          out.push(
            `| ${line.taskTitle} | ${solo.format.status(line.status)} | ${solo.format.minutes(line.minutes)} | ${solo.format.money(
              line.amountMinor,
              r.currency
            )} |`
          );
        }
        out.push(`| **Итого** |  | **${solo.format.minutes(r.totalMinutes)}** | **${solo.format.money(r.totalMinor, r.currency)}** |`);
        out.push('');
        out.push(`_Округление: ${r.roundingRule}. Детализация по интервалам — в приложенном файле._`);
        return out.join('\n');
      }
    }
  ]
};
