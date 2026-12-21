import { BrowserWindow } from 'electron';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currency, formatMinor } from '../../src/shared/money';
import { formatMinutes } from '../../src/shared/timer-math';
import { dayKey, formatClock, humanDay } from '../../src/shared/dates';
import {
  TASK_STATUS_RU,
  type ReportDocument,
  type ReportFormat,
  type ReportTotal,
  type ReportWork
} from '../../src/shared/ipc-api';
import { newId } from './ids';
import { XLSX_STYLE, buildXlsx, excelDate, excelDuration, excelTime, type XlsxCell } from './xlsx';

/**
 * Выгрузка отчёта клиенту в PDF, CSV и XLSX (БТ4).
 *
 * Все три формата строятся из одного и того же документа (`ReportDocument`),
 * и ни один не досчитывает деньги сам: суммы уже посчитаны при сборке. Так
 * PDF, таблица и экран не могут разойтись между собой ни на копейку.
 *
 * PDF печатается самим Chromium из того же HTML, что показан на экране
 * предпросмотра. Это вместо @react-pdf/renderer из стека: его встроенные
 * шрифты не знают кириллицы, и пришлось бы возить в сборке свой шрифт, а
 * печать HTML средствами Electron даёт то же самое без единой зависимости и
 * без сети (БП6).
 */

// ─────────────────────────────────────────────── общие подписи

function documentTitle(document: ReportDocument): string {
  return document.number === null ? 'Отчёт о работе' : `Отчёт о работе № ${document.number}`;
}

function periodText(document: ReportDocument): string {
  const year = (day: string): string => day.slice(0, 4);
  const from = `${humanDay(document.from)} ${year(document.from)}`;
  const to = `${humanDay(document.to)} ${year(document.to)}`;
  return document.from === document.to ? from : `${from} — ${to}`;
}

function totalsText(totals: ReportTotal[]): string {
  if (totals.length === 0) return formatMinor(0);
  return totals.map((row) => formatMinor(row.amountMinor, row.currency)).join(' + ');
}

/** Пометки к работе: ручной ввод и правка задним числом видны клиенту (БП4). */
function marks(work: ReportWork): string[] {
  const result: string[] = [];
  if (!work.isBillable) result.push('не оплачивается');
  if (work.isManual) result.push('внесено вручную');
  if (work.isEdited) result.push('изменено');
  return result;
}

function fullDate(ms: number, zone?: string): string {
  return dayKey(ms, zone).split('-').reverse().join('.');
}

/** Имя файла для диалога сохранения: без знаков, запрещённых в Windows. */
export function reportFileName(document: ReportDocument, format: ReportFormat): string {
  const head = document.number === null ? 'Отчёт (черновик)' : `Отчёт № ${document.number}`;
  const raw = `${head} — ${document.projectName} — ${document.from}_${document.to}`;
  const safe = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${safe.slice(0, 150)}.${format}`;
}

// ─────────────────────────────────────────────── HTML (экран и PDF)

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Документ в HTML.
 *
 * Оформление намеренно своё, светлое и не зависит от темы приложения: это
 * бумага для клиента, а не экран фрилансера. Скриптов в документе нет.
 */
export function reportHtml(document: ReportDocument): string {
  const status =
    document.revokedAt !== null
      ? `<div class="stamp revoked">Отозван ${fullDate(document.revokedAt, document.timeZone)}</div>`
      : document.issuedAt === null
        ? '<div class="stamp draft">Черновик</div>'
        : '';

  const taskBlocks = document.tasks
    .map((task) => {
      const works = task.works
        .map((work) => {
          const note =
            work.note.trim() === ''
              ? '<span class="muted">без описания</span>'
              : escapeHtml(work.note);
          const tags = marks(work)
            .map((mark) => `<span class="mark">${escapeHtml(mark)}</span>`)
            .join(' ');
          const rate =
            work.rateMinorPerHour === null
              ? '—'
              : `${escapeHtml(formatMinor(work.rateMinorPerHour, work.currency))}/ч`;
          return (
            '<tr class="work">' +
            `<td class="nowrap">${escapeHtml(humanDay(work.day))}<div class="muted">${work.charge ? '' : formatClock(work.startedAt, document.timeZone) + '–' + formatClock(work.endedAt, document.timeZone)}</div></td>` +
            `<td>${note}${tags === '' ? '' : `<div>${tags}</div>`}</td>` +
            `<td class="num">${work.charge ? '—' : escapeHtml(formatMinutes(work.minutes))}</td>` +
            `<td class="num">${rate}</td>` +
            `<td class="num">${escapeHtml(formatMinor(work.amountMinor, work.currency))}</td>` +
            '</tr>'
          );
        })
        .join('');

      const statusText = task.status === null ? '' : TASK_STATUS_RU[task.status];
      return (
        '<tbody class="task">' +
        '<tr class="task-head">' +
        `<td colspan="2"><b>${escapeHtml(task.title)}</b>` +
        (statusText === ''
          ? ''
          : ` <span class="status s-${task.status ?? ''}">${escapeHtml(statusText)}</span>`) +
        '</td>' +
        `<td class="num"><b>${escapeHtml(formatMinutes(task.minutes))}</b></td>` +
        '<td></td>' +
        `<td class="num"><b>${escapeHtml(totalsText(task.totals))}</b></td>` +
        '</tr>' +
        works +
        '</tbody>'
      );
    })
    .join('');

  const empty =
    document.tasks.length === 0
      ? '<p class="empty">За выбранный период по проекту нет работы, которую можно выставить.</p>'
      : '';

  const issued =
    document.issuedAt === null
      ? `<div><span class="label">Сформирован</span>${fullDate(document.builtAt, document.timeZone)}</div>`
      : `<div><span class="label">Выдан</span>${fullDate(document.issuedAt, document.timeZone)}</div>`;

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(documentTitle(document))}</title>
<style>
  @page { size: A4; margin: 16mm 14mm 18mm; }
  * { box-sizing: border-box; }
  html { background: #fff; }
  body {
    margin: 0 auto; max-width: 820px; padding: 28px 32px; color: #1d1f24; background: #fff;
    font: 12.5px/1.45 "Segoe UI", "Helvetica Neue", Arial, "Noto Sans", "Liberation Sans", sans-serif;
  }
  @media print { body { padding: 0; max-width: none; } }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
  .sub { color: #5c6270; margin-bottom: 18px; }
  .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 24px; margin-bottom: 20px; }
  .label { display: inline-block; min-width: 92px; color: #7a808c; }
  table { width: 100%; border-collapse: collapse; }
  thead th { text-align: left; font-weight: 600; font-size: 11px; color: #5c6270; text-transform: uppercase;
    letter-spacing: 0.04em; border-bottom: 1.5px solid #1d1f24; padding: 6px 8px; }
  td { padding: 6px 8px; vertical-align: top; }
  tbody.task { break-inside: auto; }
  tr { break-inside: avoid; }
  .task-head td { background: #f1f3f7; border-top: 10px solid #fff; }
  .work td { border-bottom: 1px solid #e6e8ee; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .nowrap { white-space: nowrap; }
  .muted { color: #8a909c; font-size: 11px; }
  .mark { display: inline-block; margin-top: 3px; padding: 0 6px; border-radius: 8px; font-size: 10.5px;
    color: #6b5a12; background: #fbf3d0; }
  .status { margin-left: 6px; padding: 1px 7px; border-radius: 8px; font-size: 11px; background: #e3e7ef; color: #3e4553; }
  .s-done { background: #dcf3e4; color: #1d6b3c; }
  .s-doing, .s-review { background: #e2ebff; color: #2a4fa3; }
  .total { margin-top: 18px; border-top: 1.5px solid #1d1f24; padding-top: 10px;
    display: flex; justify-content: flex-end; gap: 36px; font-size: 14px; }
  .total b { font-size: 17px; }
  .note { margin-top: 14px; color: #6d7380; font-size: 11px; }
  .empty { padding: 28px 0; text-align: center; color: #7a808c; }
  .stamp { float: right; margin-top: 4px; padding: 3px 12px; border: 1.5px solid; border-radius: 6px;
    font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; font-size: 11px; }
  .draft { color: #9a7b12; border-color: #d9be5c; }
  .revoked { color: #b3261e; border-color: #e0827c; }
</style>
</head>
<body>
  ${status}
  <h1>${escapeHtml(documentTitle(document))}</h1>
  <div class="sub">${escapeHtml(periodText(document))}</div>
  <div class="meta">
    <div><span class="label">Клиент</span>${escapeHtml(document.clientName)}</div>
    <div><span class="label">Период</span>${escapeHtml(periodText(document))}</div>
    <div><span class="label">Проект</span><b>${escapeHtml(document.projectName)}</b></div>
    ${issued}
  </div>
  ${empty}
  ${
    document.tasks.length === 0
      ? ''
      : `<table>
    <thead><tr><th style="width:18%">Дата</th><th>Описание работы</th><th class="num" style="width:12%">Время</th><th class="num" style="width:14%">Ставка</th><th class="num" style="width:16%">Стоимость</th></tr></thead>
    ${taskBlocks}
  </table>
  <div class="total">
    <div>Затрачено: <b>${escapeHtml(formatMinutes(document.minutes))}</b></div>
    <div>Итого к оплате: <b>${escapeHtml(totalsText(document.totals))}</b></div>
  </div>`
  }
  ${
    document.totals.length > 1
      ? '<div class="note">Суммы в разных валютах не складываются и показаны раздельно.</div>'
      : ''
  }
</body>
</html>`;
}

// ─────────────────────────────────────────────── плоская таблица (CSV и XLSX)

const COLUMNS = [
  'Задача',
  'Статус',
  'Дата',
  'Начало',
  'Окончание',
  'Описание работы',
  'Время',
  'Часы',
  'Ставка за час',
  'Стоимость',
  'Валюта',
  'Пометки'
];

/** Копейки → «1500,00» без символа валюты — для таблиц. */
function plainAmount(minor: number, code: string): string {
  const info = currency(code);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  const frac = String(abs % info.minorInMajor).padStart(info.decimals, '0');
  return `${sign}${Math.floor(abs / info.minorInMajor)},${frac}`;
}

function majorUnits(minor: number, code: string): number {
  return minor / currency(code).minorInMajor;
}

function hoursText(minutes: number): string {
  const whole = Math.floor(minutes / 60);
  return `${whole}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Десятичные часы с двумя знаками: 90 минут → «1,50». */
function decimalHours(minutes: number): string {
  return (Math.round((minutes * 100) / 60) / 100).toFixed(2).replace('.', ',');
}

function csvField(value: string): string {
  return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * CSV для Excel и «Р7-Офиса» с русской локалью: разделитель — точка с
 * запятой, десятичная запятая, кодировка UTF-8 с меткой BOM. Без метки
 * Excel открывает кириллицу кракозябрами, а с запятой-разделителем ломает
 * суммы «1500,00» на две колонки.
 */
export function reportCsv(document: ReportDocument): string {
  const lines: string[][] = [COLUMNS];

  for (const task of document.tasks) {
    for (const work of task.works) {
      lines.push([
        task.title,
        task.status === null ? '' : TASK_STATUS_RU[task.status],
        work.day.split('-').reverse().join('.'),
        work.charge ? '' : formatClock(work.startedAt, document.timeZone),
        work.charge ? '' : formatClock(work.endedAt, document.timeZone),
        work.note,
        work.charge ? '' : hoursText(work.minutes),
        work.charge ? '' : decimalHours(work.minutes),
        work.rateMinorPerHour === null ? '' : plainAmount(work.rateMinorPerHour, work.currency),
        plainAmount(work.amountMinor, work.currency),
        work.currency,
        marks(work).join(', ')
      ]);
    }
  }

  for (const total of document.totals) {
    lines.push([
      'Итого',
      '',
      '',
      '',
      '',
      '',
      document.totals.length === 1 ? hoursText(document.minutes) : '',
      document.totals.length === 1 ? decimalHours(document.minutes) : '',
      '',
      plainAmount(total.amountMinor, total.currency),
      total.currency,
      ''
    ]);
  }

  return '﻿' + lines.map((line) => line.map(csvField).join(';')).join('\r\n') + '\r\n';
}

/** Книга Excel: шапка документа, плоская таблица работ и итоги. */
export function reportXlsx(document: ReportDocument): Buffer {
  const { bold, date, time, duration, money, boldDuration, boldMoney, header, title, muted } =
    XLSX_STYLE;
  const rows: XlsxCell[][] = [
    [{ value: documentTitle(document), style: title }],
    [{ value: 'Клиент', style: muted }, document.clientName],
    [
      { value: 'Проект', style: muted },
      { value: document.projectName, style: bold }
    ],
    [{ value: 'Период', style: muted }, periodText(document)],
    [
      { value: document.issuedAt === null ? 'Сформирован' : 'Выдан', style: muted },
      fullDate(document.issuedAt ?? document.builtAt, document.timeZone)
    ]
  ];
  if (document.revokedAt !== null) {
    rows.push([
      { value: 'Отозван', style: muted },
      fullDate(document.revokedAt, document.timeZone)
    ]);
  }
  rows.push([]);

  const headerRow = rows.length;
  rows.push(COLUMNS.map((name) => ({ value: name, style: header })));

  for (const task of document.tasks) {
    for (const work of task.works) {
      rows.push([
        task.title,
        task.status === null ? '' : TASK_STATUS_RU[task.status],
        { value: excelDate(work.day), style: date },
        work.charge ? '' : { value: excelTime(work.startedAt, document.timeZone), style: time },
        work.charge ? '' : { value: excelTime(work.endedAt, document.timeZone), style: time },
        work.note,
        work.charge ? '' : { value: excelDuration(work.minutes), style: duration },
        work.charge ? '' : Math.round((work.minutes * 100) / 60) / 100,
        work.rateMinorPerHour === null
          ? null
          : { value: majorUnits(work.rateMinorPerHour, work.currency), style: money },
        { value: majorUnits(work.amountMinor, work.currency), style: money },
        work.currency,
        marks(work).join(', ')
      ]);
    }
  }

  rows.push([]);
  for (const total of document.totals) {
    rows.push([
      { value: 'Итого', style: bold },
      null,
      null,
      null,
      null,
      null,
      document.totals.length === 1
        ? { value: excelDuration(document.minutes), style: boldDuration }
        : null,
      null,
      null,
      { value: majorUnits(total.amountMinor, total.currency), style: boldMoney },
      { value: total.currency, style: bold },
      null
    ]);
  }

  return buildXlsx({
    name: document.number === null ? 'Отчёт' : `Отчёт ${document.number}`,
    widths: [30, 13, 12, 9, 10, 48, 9, 8, 14, 14, 8, 22],
    rows,
    freezeRows: headerRow + 1
  });
}

// ─────────────────────────────────────────────── PDF

/**
 * PDF печатается из того же HTML в скрытом окне. Окно без preload и без
 * JavaScript: документ — статичная страница, и ему нечего исполнять.
 * HTML кладётся временным файлом, а не в data-адрес: у адреса есть предел
 * длины, а отчёт за год легко его перерастает.
 */
export async function reportPdf(document: ReportDocument): Promise<Buffer> {
  const file = join(tmpdir(), `solostudio-${newId('report')}.html`);
  writeFileSync(file, reportHtml(document), 'utf8');

  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true }
  });

  try {
    await window.loadFile(file);
    return await window.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#8a909c;text-align:center;font-family:Arial,sans-serif">' +
        `${escapeHtml(documentTitle(document))} · стр. <span class="pageNumber"></span> из <span class="totalPages"></span></div>`
    });
  } finally {
    window.destroy();
    rmSync(file, { force: true });
  }
}

/** Записать документ в файл нужного формата. */
export async function writeReportFile(
  document: ReportDocument,
  format: ReportFormat,
  path: string
): Promise<void> {
  if (format === 'csv') writeFileSync(path, reportCsv(document), 'utf8');
  else if (format === 'xlsx') writeFileSync(path, reportXlsx(document));
  else writeFileSync(path, await reportPdf(document));
}
