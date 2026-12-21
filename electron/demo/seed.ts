import { eq } from 'drizzle-orm';
import { addDays, dayKey, daysBetween, startOfDay, startOfWeek } from '../../src/shared/dates';
import { demoContacts, demoMaterials, studioAvatar, studios } from '../../src/shared/demo-clients';
import type { TagScope } from '../../src/shared/ipc-api';
import { amountMinor, toInputValue } from '../../src/shared/money';
import { openDatabase, rawConnection, schema as s } from '../db';
import { createClient, createProject, createTask } from '../services/catalog';
import { saveExpense, savePayment } from '../services/finance';
import { newId } from '../services/ids';
import { issueReport, revokeReport } from '../services/reports';
import { saveSettings } from '../services/settings';
import { saveBoard } from '../services/workflow';
import { defaultBoard } from '../../src/shared/boards';
import { saveTag } from '../services/tags';
import { demoMode } from './launch';
import { portfolio, products } from './projects';

const colours = ['#396DD8', '#188564', '#BC6933', '#8357C4', '#BE506F', '#17869D'];

function tags(scope: TagScope, names: readonly string[]) {
  return names.map(
    (name, i) =>
      saveTag(scope, null, {
        name,
        colour: colours[i % colours.length]!,
        outlined: i % 3 === 2
      }).id
  );
}

// Единое расписание для всех заказчиков. Соседние проекты не занимают одно и то же время.
function calendar() {
  const today = dayKey(Date.now());
  // Закрытые отрезки заканчиваются вчера. Сегодня свободно для собственных проб,
  // а срез «всё время» не расходится с журналом из-за записей в будущем.
  const yesterday = addDays(today, -1);
  const day = (offset: number) => addDays(yesterday, offset);
  const stamp = (offset: number, hour: number) => startOfDay(day(offset)) + hour * 3600000;
  const slots = [9, 11.5, 14, 16.5, 19];
  const occupied = new Map<number, number>();
  function reserve(target: number, first: number, last: number) {
    for (let distance = 0; distance <= last - first; distance++) {
      for (const date of [target + distance, target - distance]) {
        if (date < first || date > last) continue;
        const slot = occupied.get(date) ?? 0;
        if (slot >= slots.length) continue;
        occupied.set(date, slot + 1);
        const shift = slot === slots.length - 1 ? 0 : (Math.abs(date + slot) % 2) * 0.25;
        return { date, startedAt: stamp(date, slots[slot]! + shift) };
      }
    }
    return null;
  }
  return { day, stamp, reserve, lastMonday: daysBetween(yesterday, startOfWeek(today)) - 7 };
}

type Calendar = ReturnType<typeof calendar>;

function sampleReport(
  projectId: string,
  from: number,
  to: number,
  { day, stamp }: Calendar,
  revoked = false
) {
  const doc = issueReport({
    projectId,
    range: { from: day(from), to: day(to) },
    includeNonBillable: revoked
  });
  const id = doc.reportId!;
  if (revoked) revokeReport(id);
  // Датируем только что созданный учебный документ вместе с его снимком.
  const issuedAt = stamp(to, revoked ? 21.5 : 22.5);
  const revokedAt = revoked ? stamp(to, 22) : null;
  openDatabase()
    .update(s.reports)
    .set({
      createdAt: issuedAt,
      issuedAt,
      revokedAt,
      snapshot: JSON.stringify({ ...doc, issuedAt, builtAt: issuedAt, revokedAt })
    })
    .where(eq(s.reports.id, id))
    .run();
}

function taskTags(title: string, step: number, kinds: string[], details: string[]) {
  let primary = step;
  if (/проверить|сверить|согласовать|пробный/i.test(title)) primary = 5;
  else if (/фотог|съёмк|описать|подпис|текст|письм|рассылк|обработать/i.test(title)) primary = 4;
  else if (/сверстать|оформить|нарисовать|афиш|альбом|макет/i.test(title)) primary = 2;
  else if (/настроить|добавить|разработать|регистрац/i.test(title)) primary = 3;
  let secondary = primary === 5 || step === 0 ? 5 : step === 4 ? 3 : 1;
  if (/телефон|мобил|корзин|приложен/i.test(title)) secondary = 0;
  else if (/текст|описать|подпис|письм|перевод/i.test(title)) secondary = 4;
  else if (/фотог|съёмк|нарисовать|афиш|схем/i.test(title)) secondary = 2;
  return [kinds[primary]!, details[secondary]!];
}

// Внутренняя работа перед началом дня. В журнале её можно найти по «вне проектов»
// или «без задачи» и привязать к задаче вручную.
function extraTime(
  schedule: Calendar,
  tagId: string,
  shopId: string,
  rateForDay: (date: number) => number
) {
  const db = openDatabase();
  for (let i = 0; i < 52; i++) {
    const offset = schedule.lastMonday - 14 * i;
    for (const assigned of [false, true]) {
      if (assigned && i >= 7) continue;
      const startedAt = schedule.stamp(assigned ? offset + 2 : offset, 8.25);
      const sessionId = newId('ses');
      db.insert(s.workSessions)
        .values({
          id: sessionId,
          projectId: assigned ? shopId : null,
          taskId: null,
          startedAt,
          endedAt: startedAt + 30 * 60000,
          minutes: 30,
          isBillable: 0,
          note: assigned
            ? 'Общий созвон по магазину и разбор новых заявок'
            : 'Планирование загрузки студии и проверка счетов',
          rateSource: assigned ? 'project' : 'default',
          rateMinorPerHour: assigned ? rateForDay(offset + 2) : 300000,
          currency: 'RUB',
          source: 'manual',
          state: offset === schedule.lastMonday ? 'draft' : 'confirmed',
          createdAt: startedAt
        })
        .run();
      db.insert(s.sessionTags).values({ sessionId, tagId }).run();
    }
  }
}

const milestones = [
  'Сверить исходные материалы с брифом и записать вопросы для первой встречи.',
  'Подготовить два варианта и отметить, чем отличаются сроки и объём работы.',
  'Приложить к макету пояснения для проверки. Собрать замечания в одном списке.',
  'Отработать основной сценарий и проверить нестандартные случаи на реальных примерах.',
  'Пройти по замечаниям из последнего письма. Проверить подписи, числа и ссылки.',
  'Собрать финальную версию, приложить исходники и получить подтверждение приёмки.'
];
const activities = [
  'Разбор исходников',
  'Рабочая встреча',
  'Первый вариант',
  'Проработка деталей',
  'Проверка на примерах',
  'Разбор комментариев',
  'Второй вариант',
  'Сверка с брифом',
  'Передача на проверку'
];
const costs = [
  'Фотографии для каталога',
  'Печать пробного альбома',
  'Расшифровка интервью',
  'Перевод на английский',
  'Лицензия на шрифт',
  'Тестовые устройства'
];

/** Вызывается внутри одной транзакции только при подготовке чистой базы демо. */
export function seedDemo(): void {
  if (!demoMode || !rawConnection().memory)
    throw new Error('Для примеров нужна отдельная база в памяти');
  const db = openDatabase();
  saveSettings({ timeZone: 'system', wipLimit: 8, planWeeks: 2, defaultRateMinorPerHour: 300000 });
  const schedule = calendar();
  const { day, stamp, reserve } = schedule;
  const sectors = tags(
    'client',
    studios.map((studio) => studio.sector)
  );
  const relationships = tags('client', ['Постоянный', 'За рубежом', 'По рекомендации']);
  const productTags = tags('project', products);
  const channels = tags('project', ['Для бизнеса', 'Для покупателей']);
  const kinds = tags('task', [
    'Аналитика',
    'Концепция',
    'Дизайн',
    'Разработка',
    'Контент',
    'Проверка'
  ]);
  const details = tags('task', [
    'Мобильный',
    'Прототип',
    'Иллюстрация',
    'Правки',
    'Тексты',
    'Согласование'
  ]);
  const workTags = tags('session', [
    'Фокус',
    'Встреча',
    'Проверка',
    'Обсуждение',
    'Доработка',
    'Передача'
  ]);
  for (const [clientIndex, studio] of studios.entries()) {
    const projects = portfolio[studio.key]!;
    const { rate, currency } = studio;
    const client = createClient({
      name: studio.name,
      contact: demoContacts(studio),
      avatar: studioAvatar(studio),
      links: demoMaterials(studio),
      note: `${studio.place} · ${studio.person}, ${studio.role}.\n\n${studio.note}\n\n${studio.contract}`,
      tagIds: [
        sectors[clientIndex]!,
        relationships[currency !== 'RUB' ? 1 : clientIndex === 1 ? 2 : 0]!
      ]
    });
    db.update(s.clients)
      .set({ createdAt: stamp(projects[0]![1] - 4, 10) })
      .where(eq(s.clients.id, client.id))
      .run();

    for (const [index, [name, from, to, mode, product, goal, steps]] of projects.entries()) {
      const closed = to < 0;
      const shop = studio.key === 'bereg' && index === 2;
      const middle = Math.floor((from + to) / 2);
      const oldRate = Math.round(rate * 0.85);
      const rateForDay = (date: number) => (date < middle ? oldRate : rate) * 100;
      const duration = to - from + 1;
      const projectId = createProject({
        clientId: client.id,
        name,
        currency,
        billingMode: mode,
        rate: mode === 'fixed' ? '' : String(rate),
        fixedFee: mode === 'fixed' ? String(rate * 60) : mode === 'mixed' ? String(rate * 12) : '',
        plannedMinutes: mode === 'fixed' ? 60 * 60 : null,
        budget: String(rate * (mode === 'fixed' ? 60 : shop ? 32 : 55 + index * 10)),
        startsOn: day(from),
        endsOn: day(to),
        note: `${goal}\n\nНачало работ — «${steps[0]}». Последний этап — «${steps[5]}».\n\nПринимает работу — ${studio.person}. ${studio.contract}`,
        tagIds: [
          productTags[products.indexOf(product)]!,
          channels[clientIndex === 5 || clientIndex === 1 ? 0 : 1]!
        ]
      }).id;
      if (shop) {
        const design = defaultBoard();
        design.lanes[0]!.name = 'Запросы';
        design.lanes[1]!.name = 'Дизайн';
        design.lanes[2]!.name = 'Приёмка';
        design.lanes.splice(2, 0, { id: 'feedback', name: 'У клиента', status: 'review' });
        saveBoard(projectId, { ...design, name: 'Магазин' });
      }
      const support = shop
        ? saveBoard(projectId, { ...defaultBoard(), id: '', name: 'Поддержка' })
        : null;
      db.update(s.projects)
        .set({
          createdAt: stamp(from, 8),
          completedAt: closed ? stamp(to, 21.5) : null,
          isFavourite: !closed && (shop || clientIndex === 3 || clientIndex === 1) ? 1 : 0
        })
        .where(eq(s.projects.id, projectId))
        .run();
      if (mode !== 'fixed') {
        for (const initial of [true, false]) {
          const date = initial ? from : middle;
          db.insert(s.projectRates)
            .values({
              id: newId('rat'),
              projectId,
              rateMinorPerHour: (initial ? oldRate : rate) * 100,
              effectiveFrom: day(date),
              createdAt: stamp(date, 8),
              note: initial
                ? 'Ставка на подготовительный этап'
                : 'Согласовали ставку на производство и сопровождение'
            })
            .run();
        }
      }

      let earned = closed ? (mode === 'fixed' ? 60 : mode === 'mixed' ? 12 : 0) * rate * 100 : 0;
      const cuts = closed
        ? Array.from({ length: 7 }, (_, i) => from + Math.floor((duration * i) / 6))
        : [from, Math.floor(from / 2), -15, -5, 3, 8, to + 1];
      for (const [step, title] of steps.entries()) {
        const first = cuts[step]!,
          last = cuts[step + 1]! - 1;
        const status =
          closed || step < 2 ? 'done' : step === 2 ? 'review' : step === 3 ? 'doing' : 'todo';
        const cart = shop && step === 2;
        const included = mode === 'fixed' || (mode === 'mixed' && step === 0);
        const fixed = mode === 'mixed' && (step === 2 || step === 5 || (step === 1 && !shop));
        const price = cart ? 5000 : rate * (step + 5);
        const billable =
          fixed ||
          !(
            (step === 0 && (studio.key === 'iskra' || studio.key === 'ritm')) ||
            (!closed && step === 3 && clientIndex === 2)
          );
        // Пара ещё не назначенных задач нужна для фильтра «только без дат» на плане.
        const unscheduled =
          !closed && step === 5 && (studio.key === 'iskra' || studio.key === 'ritm');
        const plannedTo = cart ? 1 : status === 'review' && clientIndex % 2 === 0 ? 2 : last;
        const taskId = createTask({
          projectId,
          boardId: support && step === 5 ? support.id : 'main',
          laneId: cart ? 'feedback' : null,
          title,
          status,
          priority: step === 2 || (step === 3 && shop) ? 'high' : step === 5 ? 'low' : 'normal',
          description: cart
            ? 'Проверить изменение количества и удаление последней позиции. На узком экране итог и кнопка заказа должны оставаться видимыми. Нина проверит макеты на телефоне.'
            : `${title}. ${milestones[step]}\n\n${goal}\nКонтакт для согласования — ${studio.person}.`,
          estimateMinutes: cart ? 90 : 60 * (4 + ((clientIndex + step + index) % 9)),
          isBillable: billable,
          includedInFee: included,
          fixedPrice: fixed ? String(price) : '',
          plannedFrom: unscheduled ? null : day(first),
          plannedTo: unscheduled ? null : day(plannedTo),
          tagIds: taskTags(title, step, kinds, details)
        }).id;
        db.update(s.tasks)
          .set({
            createdAt: stamp(from, 8) + step * 1000,
            completedAt: status === 'done' ? stamp(last, 21.25) : null,
            boardOrder: closed ? 100 - to + step : shop ? step : 10 + clientIndex * 6 + step
          })
          .where(eq(s.tasks.id, taskId))
          .run();
        if (status === 'todo') continue;
        if (status === 'done' && fixed) earned += price * 100;

        const until = cart
          ? 0
          : status === 'doing'
            ? shop || clientIndex === 3 || clientIndex === 2
              ? 0
              : -1
            : last;
        // Объём зависит от длины проекта и этапа. Сброс воспроизводит тот же набор.
        const visits = cart
          ? 2
          : status === 'doing'
            ? 4
            : closed
              ? 6 + ((duration + step * index + step) % 4)
              : 7 + ((step + clientIndex + index) % 3);
        for (let i = 0; i < visits; i++) {
          const target = cart ? i - 1 : first + Math.round(((until - first) * i) / (visits - 1));
          const slot = reserve(target, cart ? -1 : first, until);
          if (!slot) continue;
          const { date, startedAt } = slot;
          const minutes = cart
            ? i === 0
              ? 45
              : 30
            : 45 + 15 * ((i + step + index + clientIndex + duration + ((i * step) % 5)) % 6);
          const manual = (i + step + index) % 4 === 0;
          const pausedMs = !manual && minutes >= 105 ? 10 * 60000 : 0;
          const rateMinor = rateForDay(date);
          const override = !included && !fixed && billable && i === 5 && index === 0;
          const amount =
            included || fixed || !billable
              ? 0
              : override
                ? rate * 100
                : amountMinor(minutes, rateMinor);
          const sessionId = newId('ses');
          db.insert(s.workSessions)
            .values({
              id: sessionId,
              projectId,
              taskId,
              startedAt,
              endedAt: startedAt + minutes * 60000 + pausedMs,
              minutes,
              pausedMs,
              source: manual ? 'manual' : 'timer',
              state: date >= -1 ? 'draft' : 'confirmed',
              isEdited: override || i === 6 ? 1 : 0,
              isBillable: billable ? 1 : 0,
              note: cart
                ? i === 0
                  ? 'Узкий экран и длинные названия товаров'
                  : 'Пустая корзина и пересчёт доставки'
                : `${activities[i]} · ${title}${override ? ' · договорились о цене за встречу' : ''}`,
              rateSource: !billable ? 'free' : included ? 'included' : fixed ? 'fixed' : 'project',
              rateMinorPerHour: included || !billable || fixed ? null : rateMinor,
              currency,
              amountMinor: amount,
              isAmountOverridden: override ? 1 : 0,
              createdAt: startedAt
            })
            .run();
          const tagId = workTags[cart ? (i === 0 ? 4 : 2) : [0, 1, 0, 0, 2, 3, 4, 2, 5][i]!]!;
          db.insert(s.sessionTags).values({ sessionId, tagId }).run();
          if (!cart && i === 1)
            db.insert(s.sessionTags).values({ sessionId, tagId: workTags[3]! }).run();
          earned += amount;
        }
      }

      for (const [date, title, amount] of [
        [from + 3, costs[clientIndex]!, rate * 2],
        [closed ? middle : shop ? 0 : -4, 'Облачное хранилище', Math.ceil(rate / 3)]
      ] as const) {
        const expense = saveExpense(null, {
          projectId,
          title,
          amount: String(amount),
          spentOn: day(date),
          note: `${name} · ${date === from + 3 ? 'согласовано с заказчиком' : 'архив и резервная копия исходников'}`
        });
        db.update(s.expenses)
          .set({ createdAt: stamp(date, 12) })
          .where(eq(s.expenses.id, expense.id))
          .run();
      }
      const payment = (date: number, minor: number, note: string) => {
        const row = savePayment(null, {
          projectId,
          amount: toInputValue(minor, currency),
          paidOn: day(date),
          note
        });
        db.update(s.payments)
          .set({ createdAt: stamp(date, 15) })
          .where(eq(s.payments.id, row.id))
          .run();
      };
      const advance = Math.round(earned / 2);
      if (closed || clientIndex !== 2) payment(from, advance, `Аванс · ${name}`);
      if (closed) payment(to, earned - advance, 'Окончательный расчёт после сдачи');
      else if (shop || clientIndex === 3)
        payment(0, Math.round(earned / 4), 'Промежуточный платёж за согласованные макеты');

      if (shop) {
        sampleReport(projectId, from, middle, schedule, true);
        extraTime(schedule, workTags[3]!, projectId, rateForDay);
      }
      sampleReport(projectId, from, middle, schedule);
      if (closed) sampleReport(projectId, middle + 1, to, schedule);
    }
  }
}
