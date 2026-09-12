'use strict';
// Командный слой. Здесь живут бизнес-правила БП-1…БП-12 — интерфейс не может
// их обойти, потому что любое изменение данных проходит через эти функции.

const { id, clientCode } = require('./ids');
const time = require('./time');
const money = require('./money');
const audit = require('./audit');
const reportsCore = require('./reports');
const { resolveRate, chain, byId } = require('./rates');

/** Нарушение бизнес-правила: показывается пользователю как объяснение, а не как сбой. */
class RuleError extends Error {
  constructor(message, rule) {
    super(message);
    this.name = 'RuleError';
    this.rule = rule || null;
    this.expected = true;
  }
}

/** Операция требует явного подтверждения с показом объёма последствий (БП-12). */
class ConfirmRequired extends Error {
  constructor(message, impact) {
    super(message);
    this.name = 'ConfirmRequired';
    this.impact = impact;
    this.expected = true;
    this.requiresConfirmation = true;
  }
}

// ─────────────────────────────────────────────────────────────── вспомогательное

function requireTask(state, taskId) {
  const task = byId(state.tasks, taskId);
  if (!task) throw new RuleError('Задача не найдена');
  if (task.archivedAt) throw new RuleError('Задача в архиве — сначала верните её из архива');
  return task;
}

function recalcAmount(entry) {
  entry.minutes = time.minutesBetween(entry.startedAt, entry.endedAt);
  entry.amountMinor = money.amountMinor(entry.minutes, entry.rateMinorPerHour);
  return entry;
}

function finalizeEntry(state, entry, endedAt) {
  entry.endedAt = endedAt;
  const rate = resolveRate(state, entry.taskId);
  entry.rateMinorPerHour = rate.rateMinorPerHour;
  entry.rateSource = rate.source;
  entry.currency = state.settings.currency;
  return recalcAmount(entry);
}

/**
 * БП-3. Пересекающихся во времени интервалов не существует: один и тот же час
 * физически не может быть выставлен двум клиентам.
 */
function findOverlap(state, { startedAt, endedAt, ignoreId = null }) {
  const end = endedAt == null ? Date.now() : endedAt;
  for (const e of state.entries) {
    if (e.id === ignoreId) continue;
    const eEnd = e.endedAt == null ? Date.now() : e.endedAt;
    if (startedAt < eEnd && e.startedAt < end) return e;
  }
  return null;
}

function assertEditable(entry) {
  // БП-5: интервал, вошедший в выданный отчёт, неизменен.
  if (entry.state === 'invoiced') {
    throw new RuleError(
      'Интервал уже включён в выданный клиенту отчёт и не может быть изменён. ' +
        'Чтобы исправить данные, разблокируйте отчёт (будет выпущена новая версия).',
      'БП-5'
    );
  }
}

function toTrash(state, kind, payload, reason = '') {
  state.trash.push({ id: id('trash'), at: Date.now(), kind, payload: JSON.parse(JSON.stringify(payload)), reason });
}

function describeEntry(state, entry) {
  const { task } = chain(state, entry.taskId);
  return `${task ? task.title : 'задача удалена'} · ${time.formatMinutes(entry.minutes || 0)}`;
}

/**
 * Интервал, округлившийся до нуля минут, не учитывается: учитывать в нём нечего,
 * а в списке дня и в отчёте клиенту он был бы мусором. Противоречия с БП-2 нет —
 * потерянного времени тут ровно ноль, а факт удаления попадает в журнал (БП-4).
 */
function dropIfEmpty(state, entry) {
  if (entry.minutes > 0) return false;
  state.entries = state.entries.filter((e) => e.id !== entry.id);
  audit.record(state, {
    action: 'timer.dropEmpty',
    entity: 'entry',
    entityId: entry.id,
    before: audit.entrySnapshot(entry),
    note: 'Интервал короче минуты — не учтён'
  });
  return true;
}

// ─────────────────────────────────────────────────────────────── запуск и восстановление

/**
 * БП-2. При старте проверяем, не оборвалась ли прошлая сессия с активным таймером.
 * Учтённое время не выбрасывается: пользователю предлагается подтвердить или
 * скорректировать окончание интервала.
 */
function bootstrap(state) {
  if (!state.activeTimer) return { recovered: false };
  const entry = byId(state.entries, state.activeTimer.entryId);
  if (!entry || entry.endedAt != null) {
    state.activeTimer = null;
    return { recovered: false };
  }
  state.recovery = {
    entryId: entry.id,
    startedAt: entry.startedAt,
    lastHeartbeatAt: state.activeTimer.heartbeatAt || entry.startedAt,
    detectedAt: Date.now()
  };
  state.activeTimer = null;
  audit.record(state, {
    action: 'recovery.detected',
    entity: 'entry',
    entityId: entry.id,
    before: audit.entrySnapshot(entry),
    note: 'Аварийное завершение работы: найден незакрытый интервал'
  });
  return { recovered: true, recovery: state.recovery };
}

// ─────────────────────────────────────────────────────────────── команды

const commands = {
  // ── настройки
  'settings.update'({ state, args }) {
    const before = JSON.parse(JSON.stringify(state.settings));
    const patch = args.patch || {};
    if (patch.defaultRate !== undefined) {
      state.settings.defaultRateMinorPerHour = money.parseMinor(patch.defaultRate, state.settings.currency);
    }
    if (patch.currency) state.settings.currency = money.currency(patch.currency).code;
    if (patch.workdayStartHour !== undefined) state.settings.workdayStartHour = Number(patch.workdayStartHour);
    if (patch.workdayEndHour !== undefined) state.settings.workdayEndHour = Number(patch.workdayEndHour);
    if (patch.reminders) Object.assign(state.settings.reminders, patch.reminders);
    audit.record(state, { action: 'settings.update', entity: 'settings', entityId: 'settings', before, after: state.settings });
    return { settings: state.settings };
  },

  // ── клиенты
  'client.create'({ state, args }) {
    const name = String(args.name || '').trim();
    if (!name) throw new RuleError('Название клиента не может быть пустым');
    const client = {
      id: id('cli'),
      code: clientCode(name, state.clients.map((c) => c.code)),
      name,
      contact: String(args.contact || '').trim(),
      note: String(args.note || '').trim(),
      rateMinorPerHour: args.rate ? money.parseMinor(args.rate, state.settings.currency) : null,
      reportSeq: 0,
      createdAt: Date.now(),
      archivedAt: null
    };
    state.clients.push(client);
    audit.record(state, { action: 'client.create', entity: 'client', entityId: client.id, after: client });
    return { client };
  },

  'client.update'({ state, args }) {
    const client = byId(state.clients, args.id);
    if (!client) throw new RuleError('Клиент не найден');
    const before = JSON.parse(JSON.stringify(client));
    const p = args.patch || {};
    if (p.name !== undefined) client.name = String(p.name).trim() || client.name;
    if (p.contact !== undefined) client.contact = String(p.contact);
    if (p.note !== undefined) client.note = String(p.note);
    if (p.rate !== undefined) {
      client.rateMinorPerHour = p.rate === '' || p.rate === null ? null : money.parseMinor(p.rate, state.settings.currency);
    }
    if (p.archived !== undefined) client.archivedAt = p.archived ? Date.now() : null;
    audit.record(state, { action: 'client.update', entity: 'client', entityId: client.id, before, after: client });
    return { client };
  },

  // БП-12: удаление показывает объём последствий, требует подтверждения и обратимо
  'client.delete'({ state, args }) {
    const client = byId(state.clients, args.id);
    if (!client) throw new RuleError('Клиент не найден');
    const projects = state.projects.filter((p) => p.clientId === client.id);
    const projectIds = new Set(projects.map((p) => p.id));
    const tasks = state.tasks.filter((t) => projectIds.has(t.projectId));
    const taskIds = new Set(tasks.map((t) => t.id));
    const entries = state.entries.filter((e) => taskIds.has(e.taskId));
    const invoiced = entries.filter((e) => e.state === 'invoiced');
    if (invoiced.length) {
      throw new RuleError(
        `У клиента ${invoiced.length} интервал(ов) в выданных отчётах — доказательная база по прошлым расчётам. Удаление запрещено, используйте архивирование.`,
        'БП-5 / БП-12'
      );
    }
    const impact = {
      projects: projects.length,
      tasks: tasks.length,
      entries: entries.length,
      minutes: entries.reduce((s, e) => s + (e.minutes || 0), 0)
    };
    if (!args.confirm) {
      throw new ConfirmRequired(
        `Будут удалены: проектов — ${impact.projects}, задач — ${impact.tasks}, интервалов — ${impact.entries} (${time.formatMinutes(impact.minutes)}). Данные попадут в корзину.`,
        impact
      );
    }
    if (state.activeTimer && taskIds.has(byId(state.entries, state.activeTimer.entryId)?.taskId)) {
      throw new RuleError('Сначала остановите активный таймер по этому клиенту');
    }
    toTrash(state, 'client', { client, projects, tasks, entries }, args.reason || '');
    state.entries = state.entries.filter((e) => !taskIds.has(e.taskId));
    state.tasks = state.tasks.filter((t) => !projectIds.has(t.projectId));
    state.projects = state.projects.filter((p) => p.clientId !== client.id);
    state.clients = state.clients.filter((c) => c.id !== client.id);
    audit.record(state, { action: 'client.delete', entity: 'client', entityId: client.id, before: client, note: `в корзину: ${JSON.stringify(impact)}` });
    return { impact };
  },

  // ── проекты
  'project.create'({ state, args }) {
    const client = byId(state.clients, args.clientId);
    if (!client) throw new RuleError('Сначала выберите клиента');
    const name = String(args.name || '').trim();
    if (!name) throw new RuleError('Название проекта не может быть пустым');
    const project = {
      id: id('prj'),
      clientId: client.id,
      name,
      note: String(args.note || ''),
      rateMinorPerHour: args.rate ? money.parseMinor(args.rate, state.settings.currency) : null,
      status: 'active',
      createdAt: Date.now(),
      archivedAt: null
    };
    state.projects.push(project);
    audit.record(state, { action: 'project.create', entity: 'project', entityId: project.id, after: project });
    return { project };
  },

  'project.update'({ state, args }) {
    const project = byId(state.projects, args.id);
    if (!project) throw new RuleError('Проект не найден');
    const before = JSON.parse(JSON.stringify(project));
    const p = args.patch || {};
    if (p.name !== undefined) project.name = String(p.name).trim() || project.name;
    if (p.note !== undefined) project.note = String(p.note);
    if (p.status !== undefined) project.status = p.status;
    if (p.rate !== undefined) {
      project.rateMinorPerHour = p.rate === '' || p.rate === null ? null : money.parseMinor(p.rate, state.settings.currency);
    }
    if (p.archived !== undefined) project.archivedAt = p.archived ? Date.now() : null;
    audit.record(state, { action: 'project.update', entity: 'project', entityId: project.id, before, after: project });
    return { project };
  },

  // ── задачи
  'task.create'({ state, args }) {
    const project = byId(state.projects, args.projectId);
    if (!project) throw new RuleError('Сначала выберите проект');
    const title = String(args.title || '').trim();
    if (!title) throw new RuleError('Название задачи не может быть пустым');
    const task = {
      id: id('tsk'),
      projectId: project.id,
      title,
      note: String(args.note || ''),
      status: 'todo',
      estimateMinutes: args.estimateMinutes ? Number(args.estimateMinutes) : null,
      rateMinorPerHour: args.rate ? money.parseMinor(args.rate, state.settings.currency) : null,
      createdAt: Date.now(),
      archivedAt: null
    };
    state.tasks.push(task);
    audit.record(state, { action: 'task.create', entity: 'task', entityId: task.id, after: task });
    return { task };
  },

  'task.update'({ state, args }) {
    const task = byId(state.tasks, args.id);
    if (!task) throw new RuleError('Задача не найдена');
    const before = JSON.parse(JSON.stringify(task));
    const p = args.patch || {};
    if (p.title !== undefined) task.title = String(p.title).trim() || task.title;
    if (p.note !== undefined) task.note = String(p.note);
    if (p.status !== undefined) task.status = p.status;
    if (p.estimateMinutes !== undefined) {
      task.estimateMinutes = p.estimateMinutes === '' || p.estimateMinutes === null ? null : Number(p.estimateMinutes);
    }
    if (p.rate !== undefined) {
      task.rateMinorPerHour = p.rate === '' || p.rate === null ? null : money.parseMinor(p.rate, state.settings.currency);
    }
    if (p.archived !== undefined) task.archivedAt = p.archived ? Date.now() : null;
    audit.record(state, { action: 'task.update', entity: 'task', entityId: task.id, before, after: task });
    return { task };
  },

  'task.delete'({ state, args }) {
    const task = byId(state.tasks, args.id);
    if (!task) throw new RuleError('Задача не найдена');
    const entries = state.entries.filter((e) => e.taskId === task.id);
    if (entries.some((e) => e.state === 'invoiced')) {
      throw new RuleError('По задаче есть интервалы в выданных отчётах — удаление запрещено, используйте архив', 'БП-5');
    }
    const impact = { entries: entries.length, minutes: entries.reduce((s, e) => s + (e.minutes || 0), 0) };
    if (!args.confirm) {
      throw new ConfirmRequired(
        `Будет удалена задача и ${impact.entries} интервал(ов) (${time.formatMinutes(impact.minutes)}). Данные попадут в корзину.`,
        impact
      );
    }
    toTrash(state, 'task', { task, entries }, args.reason || '');
    state.entries = state.entries.filter((e) => e.taskId !== task.id);
    state.tasks = state.tasks.filter((t) => t.id !== task.id);
    audit.record(state, { action: 'task.delete', entity: 'task', entityId: task.id, before: task });
    return { impact };
  },

  // ── таймер
  'timer.start'({ state, args }) {
    const task = requireTask(state, args.taskId);
    const warnings = [];
    // БП-3: одновременно активен не более одного таймера
    if (state.activeTimer) {
      const prev = byId(state.entries, state.activeTimer.entryId);
      if (prev && prev.endedAt == null) {
        finalizeEntry(state, prev, Date.now());
        prev.stopReason = 'auto';
        audit.record(state, {
          action: 'timer.autostop',
          entity: 'entry',
          entityId: prev.id,
          after: audit.entrySnapshot(prev),
          note: 'Остановлен автоматически при запуске другого таймера (БП-3)'
        });
        const description = describeEntry(state, prev);
        warnings.push(dropIfEmpty(state, prev)
          ? `Предыдущий таймер остановлен: «${byId(state.tasks, prev.taskId) ? byId(state.tasks, prev.taskId).title : '—'}» шёл меньше минуты и не учтён`
          : `Предыдущий таймер остановлен: ${description}`);
      }
      state.activeTimer = null;
    }
    const startedAt = Date.now();
    const { project, client } = chain(state, task.id);
    const entry = {
      id: id('ent'),
      taskId: task.id,
      projectId: project ? project.id : null,
      clientId: client ? client.id : null,
      startedAt,
      endedAt: null,
      minutes: 0,
      rateMinorPerHour: resolveRate(state, task.id).rateMinorPerHour,
      rateSource: resolveRate(state, task.id).source,
      amountMinor: 0,
      currency: state.settings.currency,
      note: String(args.note || ''),
      source: 'timer',
      state: 'draft', // БП-8: черновик -> подтверждён -> включён в отчёт
      edited: false,
      createdAt: startedAt
    };
    state.entries.push(entry);
    state.activeTimer = { entryId: entry.id, startedAt, heartbeatAt: startedAt };
    if (task.status === 'todo') task.status = 'doing';
    audit.record(state, { action: 'timer.start', entity: 'entry', entityId: entry.id, after: audit.entrySnapshot(entry) });
    return { entry, warnings };
  },

  'timer.stop'({ state, args }) {
    if (!state.activeTimer) throw new RuleError('Активного таймера нет');
    const entry = byId(state.entries, state.activeTimer.entryId);
    if (!entry) {
      state.activeTimer = null;
      throw new RuleError('Активный интервал не найден');
    }
    finalizeEntry(state, entry, Date.now());
    if (args.note !== undefined) entry.note = String(args.note);
    entry.stopReason = 'manual';
    state.activeTimer = null;
    audit.record(state, { action: 'timer.stop', entity: 'entry', entityId: entry.id, after: audit.entrySnapshot(entry) });
    if (dropIfEmpty(state, entry)) {
      return { entry, dropped: true, warnings: ['Таймер шёл меньше минуты — интервал не учтён'] };
    }
    return { entry };
  },

  'timer.heartbeat'({ state }) {
    if (!state.activeTimer) return { active: false };
    state.activeTimer.heartbeatAt = Date.now();
    return { active: true, heartbeatAt: state.activeTimer.heartbeatAt };
  },

  'timer.discard'({ state, args }) {
    if (!state.activeTimer) throw new RuleError('Активного таймера нет');
    const entry = byId(state.entries, state.activeTimer.entryId);
    if (!args.confirm) throw new ConfirmRequired('Текущий интервал будет отброшен и попадёт в корзину.', { entries: 1 });
    if (entry) {
      finalizeEntry(state, entry, Date.now());
      toTrash(state, 'entry', entry, 'отброшен пользователем');
      state.entries = state.entries.filter((e) => e.id !== entry.id);
      audit.record(state, { action: 'timer.discard', entity: 'entry', entityId: entry.id, before: audit.entrySnapshot(entry) });
    }
    state.activeTimer = null;
    return { discarded: true };
  },

  // ── восстановление после сбоя (БП-2)
  'recovery.accept'({ state, args }) {
    if (!state.recovery) throw new RuleError('Нечего восстанавливать');
    const entry = byId(state.entries, state.recovery.entryId);
    if (!entry) {
      state.recovery = null;
      throw new RuleError('Интервал не найден');
    }
    const endedAt = args.endedAt ? time.fromLocalInput(args.endedAt) : state.recovery.lastHeartbeatAt;
    if (endedAt < entry.startedAt) throw new RuleError('Окончание раньше начала');
    finalizeEntry(state, entry, endedAt);
    entry.recovered = true;
    entry.edited = args.endedAt ? true : false;
    audit.record(state, {
      action: 'recovery.accept',
      entity: 'entry',
      entityId: entry.id,
      after: audit.entrySnapshot(entry),
      note: args.endedAt ? 'Восстановлен со скорректированным окончанием' : 'Восстановлен по последнему автосохранению'
    });
    state.recovery = null;
    return { entry };
  },

  'recovery.discard'({ state, args }) {
    if (!state.recovery) throw new RuleError('Нечего восстанавливать');
    if (!args.confirm) throw new ConfirmRequired('Незавершённый интервал будет отброшен и попадёт в корзину.', { entries: 1 });
    const entry = byId(state.entries, state.recovery.entryId);
    if (entry) {
      toTrash(state, 'entry', entry, 'восстановление отклонено');
      state.entries = state.entries.filter((e) => e.id !== entry.id);
      audit.record(state, { action: 'recovery.discard', entity: 'entry', entityId: entry.id, before: audit.entrySnapshot(entry) });
    }
    state.recovery = null;
    return { discarded: true };
  },

  // ── интервалы
  'entry.createManual'({ state, args }) {
    const task = requireTask(state, args.taskId);
    const startedAt = time.fromLocalInput(args.startedAt);
    const endedAt = time.fromLocalInput(args.endedAt);
    // Границы задаются с точностью до минуты, поэтому «окончание позже начала»
    // уже означает интервал не меньше одной минуты.
    if (endedAt <= startedAt) throw new RuleError('Окончание должно быть позже начала');
    const overlap = findOverlap(state, { startedAt, endedAt });
    if (overlap) {
      throw new RuleError(
        `Интервал пересекается с уже учтённым (${time.formatClock(overlap.startedAt)}–${
          overlap.endedAt ? time.formatClock(overlap.endedAt) : 'сейчас'
        }). Один и тот же час нельзя выставить дважды.`,
        'БП-3'
      );
    }
    const { project, client } = chain(state, task.id);
    const entry = {
      id: id('ent'),
      taskId: task.id,
      projectId: project ? project.id : null,
      clientId: client ? client.id : null,
      startedAt,
      endedAt: null,
      minutes: 0,
      rateMinorPerHour: 0,
      rateSource: null,
      amountMinor: 0,
      currency: state.settings.currency,
      note: String(args.note || ''),
      source: 'manual', // БП-4: ручной ввод помечен явно и виден в отчёте
      manualReason: String(args.reason || ''),
      state: 'draft',
      edited: false,
      createdAt: Date.now()
    };
    finalizeEntry(state, entry, endedAt);
    state.entries.push(entry);
    audit.record(state, {
      action: 'entry.createManual',
      entity: 'entry',
      entityId: entry.id,
      after: audit.entrySnapshot(entry),
      note: entry.manualReason
    });
    return { entry };
  },

  'entry.update'({ state, args }) {
    const entry = byId(state.entries, args.id);
    if (!entry) throw new RuleError('Интервал не найден');
    assertEditable(entry); // БП-5
    if (state.activeTimer && state.activeTimer.entryId === entry.id) {
      throw new RuleError('Сначала остановите таймер по этому интервалу');
    }
    const before = audit.entrySnapshot(entry);
    const p = args.patch || {};
    if (p.startedAt !== undefined) entry.startedAt = time.fromLocalInput(p.startedAt);
    if (p.endedAt !== undefined) entry.endedAt = time.fromLocalInput(p.endedAt);
    if (entry.endedAt <= entry.startedAt) throw new RuleError('Окончание должно быть позже начала');
    const overlap = findOverlap(state, { startedAt: entry.startedAt, endedAt: entry.endedAt, ignoreId: entry.id });
    if (overlap) {
      Object.assign(entry, { startedAt: before.startedAt, endedAt: before.endedAt });
      throw new RuleError('Новые границы пересекаются с другим учтённым интервалом', 'БП-3');
    }
    if (p.note !== undefined) entry.note = String(p.note);
    if (p.taskId !== undefined && p.taskId !== entry.taskId) {
      const task = requireTask(state, p.taskId);
      const { project, client } = chain(state, task.id);
      entry.taskId = task.id;
      entry.projectId = project ? project.id : null;
      entry.clientId = client ? client.id : null;
      const rate = resolveRate(state, task.id);
      entry.rateMinorPerHour = rate.rateMinorPerHour;
      entry.rateSource = rate.source;
    }
    recalcAmount(entry);
    // БП-4: правка задним числом возможна, но не бесследна
    entry.edited = true;
    entry.editedAt = Date.now();
    audit.record(state, {
      action: 'entry.update',
      entity: 'entry',
      entityId: entry.id,
      before,
      after: audit.entrySnapshot(entry),
      note: String(args.reason || '')
    });
    return { entry };
  },

  // БП-8: черновик -> подтверждён -> включён в отчёт
  'entry.setState'({ state, args }) {
    const ids = Array.isArray(args.ids) ? args.ids : [args.id];
    const target = args.state;
    if (!['draft', 'confirmed'].includes(target)) throw new RuleError('Недопустимое состояние интервала');
    const changed = [];
    for (const entryId of ids) {
      const entry = byId(state.entries, entryId);
      if (!entry) continue;
      if (entry.state === 'invoiced') {
        throw new RuleError('Интервал уже включён в выданный отчёт — состояние менять нельзя', 'БП-5');
      }
      if (target === 'confirmed' && entry.endedAt == null) {
        throw new RuleError('Нельзя подтвердить незавершённый интервал', 'БП-8');
      }
      const before = audit.entrySnapshot(entry);
      entry.state = target;
      changed.push(entry.id);
      audit.record(state, { action: 'entry.setState', entity: 'entry', entityId: entry.id, before, after: audit.entrySnapshot(entry) });
    }
    return { changed };
  },

  'entry.delete'({ state, args }) {
    const entry = byId(state.entries, args.id);
    if (!entry) throw new RuleError('Интервал не найден');
    if (entry.state === 'invoiced') throw new RuleError('Интервал включён в выданный отчёт — удаление запрещено', 'БП-5');
    if (state.activeTimer && state.activeTimer.entryId === entry.id) throw new RuleError('Сначала остановите таймер');
    if (!args.confirm) {
      throw new ConfirmRequired(
        `Будет удалён интервал ${describeEntry(state, entry)}. Попадёт в корзину, откуда его можно восстановить.`,
        { entries: 1, minutes: entry.minutes }
      );
    }
    toTrash(state, 'entry', entry, args.reason || '');
    state.entries = state.entries.filter((e) => e.id !== entry.id);
    audit.record(state, { action: 'entry.delete', entity: 'entry', entityId: entry.id, before: audit.entrySnapshot(entry), note: String(args.reason || '') });
    return { deleted: entry.id };
  },

  // ── план на день (БТ-4)
  'plan.create'({ state, args }) {
    const date = String(args.date || time.dayKey(Date.now()));
    const title = String(args.title || '').trim();
    const task = args.taskId ? byId(state.tasks, args.taskId) : null;
    if (!title && !task) throw new RuleError('Укажите задачу или название плана');
    const plan = {
      id: id('pln'),
      date,
      taskId: task ? task.id : null,
      title: title || task.title,
      plannedMinutes: Number(args.plannedMinutes || 60),
      done: false,
      createdAt: Date.now()
    };
    state.plans.push(plan);
    audit.record(state, { action: 'plan.create', entity: 'plan', entityId: plan.id, after: plan });
    return { plan };
  },

  'plan.update'({ state, args }) {
    const plan = byId(state.plans, args.id);
    if (!plan) throw new RuleError('План не найден');
    const before = JSON.parse(JSON.stringify(plan));
    Object.assign(plan, args.patch || {});
    plan.plannedMinutes = Number(plan.plannedMinutes) || 0;
    audit.record(state, { action: 'plan.update', entity: 'plan', entityId: plan.id, before, after: plan });
    return { plan };
  },

  'plan.delete'({ state, args }) {
    const plan = byId(state.plans, args.id);
    if (!plan) throw new RuleError('План не найден');
    state.plans = state.plans.filter((p) => p.id !== plan.id);
    audit.record(state, { action: 'plan.delete', entity: 'plan', entityId: plan.id, before: plan });
    return { deleted: plan.id };
  },

  // ── отчёты
  'report.preview'({ state, args }) {
    const entries = reportsCore.eligibleEntries(state, {
      clientId: args.clientId,
      projectId: args.projectId || null,
      fromKey: args.from,
      toKey: args.to
    });
    return {
      count: entries.length,
      minutes: entries.reduce((s, e) => s + e.minutes, 0),
      amountMinor: entries.reduce((s, e) => s + e.amountMinor, 0)
    };
  },

  'report.create'({ state, args }) {
    let report;
    try {
      report = reportsCore.build(state, {
        clientId: args.clientId,
        projectId: args.projectId || null,
        fromKey: args.from,
        toKey: args.to,
        title: args.title,
        supersedesId: args.supersedesId || null
      });
    } catch (err) {
      // Причины отказа здесь всегда объяснимы пользователю (нет подходящих
      // интервалов, не найден клиент) — показываем их как нарушение правила.
      throw new RuleError(err.message, 'БП-8');
    }
    // БП-8: интервалы помечаются как выставленные и больше не могут попасть в другой отчёт
    for (const entryId of report.entryIds) {
      const entry = byId(state.entries, entryId);
      if (entry) {
        entry.state = 'invoiced';
        entry.reportId = report.id;
      }
    }
    if (report.supersedesId) {
      const prev = byId(state.reports, report.supersedesId);
      if (prev) prev.supersededById = report.id;
    }
    state.reports.push(report);
    audit.record(state, {
      action: 'report.create',
      entity: 'report',
      entityId: report.id,
      after: { number: report.number, totalMinor: report.totalMinor, totalMinutes: report.totalMinutes, entries: report.entryIds.length }
    });
    return { report };
  },

  /**
   * БП-5. Сам отчёт остаётся неизменным навсегда. «Разблокировка» лишь
   * освобождает интервалы для исправления, чтобы затем выпустить новую версию
   * с явной ссылкой на предыдущую.
   */
  'report.unlock'({ state, args }) {
    const report = byId(state.reports, args.id);
    if (!report) throw new RuleError('Отчёт не найден');
    if (report.unlockedAt) throw new RuleError('Отчёт уже разблокирован для исправления');
    const reason = String(args.reason || '').trim();
    if (!reason) throw new RuleError('Укажите причину исправления — она попадёт в журнал изменений (БП-4)');
    for (const entryId of report.entryIds) {
      const entry = byId(state.entries, entryId);
      if (entry && entry.reportId === report.id) {
        entry.state = 'confirmed';
        entry.reportId = null;
      }
    }
    report.unlockedAt = Date.now();
    report.unlockReason = reason;
    audit.record(state, { action: 'report.unlock', entity: 'report', entityId: report.id, note: reason });
    return { report };
  },

  'report.delete'({ state, args }) {
    const report = byId(state.reports, args.id);
    if (!report) throw new RuleError('Отчёт не найден');
    if (!report.unlockedAt) {
      throw new RuleError('Выданный отчёт удалить нельзя — это документ, на который мог сослаться клиент. Сначала разблокируйте его.', 'БП-5');
    }
    if (!args.confirm) throw new ConfirmRequired(`Отчёт № ${report.number} будет перемещён в корзину.`, { reports: 1 });
    toTrash(state, 'report', report, args.reason || '');
    state.reports = state.reports.filter((r) => r.id !== report.id);
    audit.record(state, { action: 'report.delete', entity: 'report', entityId: report.id, before: { number: report.number } });
    return { deleted: report.id };
  },

  // ── плагины (БП-9: включение = явная выдача разрешений)
  'plugin.setEnabled'({ state, args, plugins }) {
    const plugin = plugins.get(args.id);
    if (!plugin) throw new RuleError('Плагин не найден');
    const enabled = !!args.enabled;
    state.settings.plugins[args.id] = {
      enabled,
      grantedPermissions: enabled ? plugin.permissions : [],
      grantedAt: enabled ? Date.now() : null
    };
    audit.record(state, {
      action: 'plugin.setEnabled',
      entity: 'plugin',
      entityId: args.id,
      after: state.settings.plugins[args.id],
      note: enabled ? `Выданы разрешения: ${plugin.permissions.join(', ') || 'нет'}` : 'Плагин отключён'
    });
    return { plugin: args.id, enabled };
  },

  // ── корзина (БП-12)
  'trash.restore'({ state, args }) {
    const item = state.trash.find((t) => t.id === args.id);
    if (!item) throw new RuleError('Запись в корзине не найдена');
    const p = item.payload;
    if (item.kind === 'entry') {
      state.entries.push(p);
    } else if (item.kind === 'task') {
      state.tasks.push(p.task);
      state.entries.push(...p.entries);
    } else if (item.kind === 'client') {
      state.clients.push(p.client);
      state.projects.push(...p.projects);
      state.tasks.push(...p.tasks);
      state.entries.push(...p.entries);
    } else if (item.kind === 'report') {
      state.reports.push(p);
    }
    state.trash = state.trash.filter((t) => t.id !== item.id);
    audit.record(state, { action: 'trash.restore', entity: item.kind, entityId: args.id });
    return { restored: item.kind };
  },

  'trash.purge'({ state, args }) {
    const item = state.trash.find((t) => t.id === args.id);
    if (!item) throw new RuleError('Запись в корзине не найдена');
    if (!args.confirm) throw new ConfirmRequired('Запись будет удалена окончательно и безвозвратно.', { kind: item.kind });
    state.trash = state.trash.filter((t) => t.id !== item.id);
    audit.record(state, { action: 'trash.purge', entity: item.kind, entityId: args.id, before: item.payload });
    return { purged: args.id };
  }
};

function run(name, ctx) {
  const fn = commands[name];
  if (!fn) throw new RuleError('Неизвестная команда: ' + name);
  return fn(ctx);
}

module.exports = { commands, run, bootstrap, RuleError, ConfirmRequired, findOverlap, finalizeEntry };
