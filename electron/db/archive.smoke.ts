import assert from 'node:assert/strict';
import { groupMoney, parseMinor } from '../../src/shared/money';
import { formatPhone } from '../../src/shared/client-profile';
import {
  createClient,
  createProject,
  createTask,
  listAllTasks,
  listClients,
  setClientArchived,
  setProjectArchived,
  setTaskArchived
} from '../services/catalog';
import { projectDetail, setProjectStatus } from '../services/overview';
import { archivedItems, deleteItem } from '../services/archive';
import { moveTask } from '../services/board';

export function archiveChecks() {
  assert.equal(groupMoney('1000000.25'), '1 000 000,25');
  assert.equal(groupMoney('100000.00'), '100 000');
  assert.equal(parseMinor(groupMoney('1000,25')), 100025);
  assert.equal(formatPhone('89001002030'), '+7 (900) 100-20-30');
  assert.equal(formatPhone('+49 1234 567890'), '+49 1234 567890');
  const client = createClient({
    name: 'Архив',
    contact: '',
    links: '',
    note: '',
    avatar: null,
    tagIds: []
  });
  const job = createProject({
    name: 'Макеты',
    clientId: client.id,
    currency: 'RUB',
    billingMode: 'mixed',
    rate: '2000',
    budget: '',
    fixedFee: '3000',
    startsOn: null,
    endsOn: null,
    note: ''
  });
  const task = createTask({
    projectId: job.id,
    title: 'Иконки',
    description: '',
    status: 'done',
    priority: 'normal',
    estimateMinutes: null,
    isBillable: true,
    fixedPrice: '5000',
    plannedFrom: null,
    plannedTo: null
  });
  assert.ok(setProjectStatus(job.id, 'paused').pausedAt);
  const earned = () => projectDetail(job.id, 'all').earnedMinor;
  assert.equal(earned(), 500000);
  assert.ok(setProjectStatus(job.id, 'complete').completedAt);
  assert.equal(earned(), 800000);
  for (const [kind, id] of [
    ['task', task.id],
    ['project', job.id],
    ['client', client.id]
  ] as const)
    assert.throws(() => deleteItem(kind, id));
  setTaskArchived(task.id, true);
  assert.equal(earned(), 800000);
  setProjectArchived(job.id, true);
  setClientArchived(client.id, true);
  assert.throws(() => setTaskArchived(task.id, false));
  assert.throws(() => setProjectArchived(job.id, false));
  assert.ok(archivedItems().find((item) => item.id === client.id));
  setClientArchived(client.id, false);
  setProjectArchived(job.id, false);
  assert.equal(
    listAllTasks().some((t) => t.id === task.id),
    false
  );
  setTaskArchived(task.id, false);
  assert.equal(earned(), 800000);
  setProjectStatus(job.id, 'active');
  moveTask(task.id, 'todo', 0);
  deleteItem('task', task.id);
  deleteItem('project', job.id);
  deleteItem('client', client.id);
  assert.ok(!listClients().some((c) => c.id === client.id));
  return { removal: true, archive: true, status: true, inputs: true };
}
