'use strict';
// Разрешение ставки: задача -> проект -> клиент -> ставка по умолчанию.
// Ставка фиксируется снимком в момент закрытия интервала (БТ-2): последующее
// изменение ставки не переписывает уже учтённое время.

function byId(list, id) {
  return list.find((x) => x.id === id) || null;
}

function resolveRate(state, taskId) {
  const task = byId(state.tasks, taskId);
  const project = task ? byId(state.projects, task.projectId) : null;
  const client = project ? byId(state.clients, project.clientId) : null;

  if (task && Number.isInteger(task.rateMinorPerHour)) {
    return { rateMinorPerHour: task.rateMinorPerHour, source: 'task', label: 'ставка задачи' };
  }
  if (project && Number.isInteger(project.rateMinorPerHour)) {
    return { rateMinorPerHour: project.rateMinorPerHour, source: 'project', label: 'ставка проекта' };
  }
  if (client && Number.isInteger(client.rateMinorPerHour)) {
    return { rateMinorPerHour: client.rateMinorPerHour, source: 'client', label: 'ставка клиента' };
  }
  return {
    rateMinorPerHour: state.settings.defaultRateMinorPerHour,
    source: 'default',
    label: 'ставка по умолчанию'
  };
}

/** Цепочка задача -> проект -> клиент, нужна почти каждой команде. */
function chain(state, taskId) {
  const task = byId(state.tasks, taskId);
  if (!task) return { task: null, project: null, client: null };
  const project = byId(state.projects, task.projectId);
  const client = project ? byId(state.clients, project.clientId) : null;
  return { task, project, client };
}

module.exports = { resolveRate, chain, byId };
