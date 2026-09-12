'use strict';
// БП-4. Журнал изменений: любая правка учётных данных задним числом фиксируется
// с исходным и новым значением. Записи журнала не редактируются и не удаляются
// (БП-12: автоматическая очистка истории не выполняется).

const { id } = require('./ids');

function record(state, { action, entity, entityId, before = null, after = null, note = '' }) {
  const item = {
    id: id('log'),
    at: Date.now(),
    action,
    entity,
    entityId,
    before: before === null ? null : JSON.parse(JSON.stringify(before)),
    after: after === null ? null : JSON.parse(JSON.stringify(after)),
    note
  };
  state.audit.push(item);
  return item;
}

/** Снимок интервала для журнала — только значимые поля. */
function entrySnapshot(entry) {
  if (!entry) return null;
  return {
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    taskId: entry.taskId,
    minutes: entry.minutes,
    amountMinor: entry.amountMinor,
    rateMinorPerHour: entry.rateMinorPerHour,
    state: entry.state,
    note: entry.note,
    source: entry.source
  };
}

function history(state, entityId) {
  return state.audit.filter((x) => x.entityId === entityId).sort((a, b) => b.at - a.at);
}

module.exports = { record, entrySnapshot, history };
