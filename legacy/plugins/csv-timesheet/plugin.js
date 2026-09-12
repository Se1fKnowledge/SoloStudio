// Плагин SoloStudio: выгрузка таймшита в CSV для Excel / Google Таблиц.
// Доступные внутри плагина глобальные объекты: module, solo, JSON, Math, Date.
// Файловой системы, сети и require здесь нет — так устроена изоляция (БП-9).

function cell(value) {
  const s = String(value == null ? '' : value);
  return '"' + s.replace(/"/g, '""') + '"';
}

module.exports = {
  id: 'csv-timesheet',
  name: 'CSV-таймшит',
  version: '1.0.0',
  author: 'SoloStudio',
  description: 'Построчная выгрузка интервалов в CSV (разделитель «;», BOM для Excel).',
  permissions: ['reports:read', 'settings:read'],
  exporters: [
    {
      id: 'csv',
      title: 'CSV (Excel)',
      extension: 'csv',
      mime: 'text/csv; charset=utf-8',
      render(view) {
        const r = view.report;
        const rows = [];
        rows.push(['Отчёт', r.number, 'Клиент', r.clientName, 'Период', r.periodFrom + ' — ' + r.periodTo].map(cell).join(';'));
        rows.push('');
        rows.push(['Дата', 'Начало', 'Конец', 'Проект', 'Задача', 'Комментарий', 'Минуты', 'Часы', 'Ставка/ч', 'Стоимость', 'Ввод'].map(cell).join(';'));

        for (const line of r.lines) {
          for (const iv of line.intervals) {
            rows.push(
              [
                solo.format.day(iv.startedAt),
                solo.format.clock(iv.startedAt),
                solo.format.clock(iv.endedAt),
                line.projectName,
                line.taskTitle,
                iv.note,
                iv.minutes,
                (iv.minutes / 60).toFixed(2).replace('.', ','),
                (line.rateMinorPerHour / 100).toFixed(2).replace('.', ','),
                (iv.amountMinor / 100).toFixed(2).replace('.', ','),
                iv.source === 'manual' ? 'вручную' : iv.edited ? 'таймер, правлен' : 'таймер'
              ]
                .map(cell)
                .join(';')
            );
          }
        }
        rows.push('');
        rows.push(
          ['', '', '', '', 'ИТОГО', '', r.totalMinutes, (r.totalMinutes / 60).toFixed(2).replace('.', ','), '', (r.totalMinor / 100).toFixed(2).replace('.', ','), '']
            .map(cell)
            .join(';')
        );
        return '﻿' + rows.join('\r\n');
      }
    }
  ]
};
