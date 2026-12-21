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
import { rawConnection } from './index';
import { archivedItems, deleteItem, previewDelete } from '../services/archive';
import { moveTask } from '../services/board';

function remove(kind: 'task' | 'client' | 'project', id: string) {
  const preview = previewDelete(kind, id);
  deleteItem(kind, id, preview.name, preview.revision);
}

function cascadeChecks() {
  const db = rawConnection();
  // The test runs only against the smoke runner's temporary database.
  const client = (id: string) =>
    db.prepare('INSERT INTO clients(id,name,created_at) VALUES (?, ?, 1)').run(id, id);
  const project = (id: string, parent: string) =>
    db
      .prepare('INSERT INTO projects(id,client_id,name,created_at) VALUES (?,?,?,1)')
      .run(id, parent, id);
  const task = (id: string, parent: string) =>
    db
      .prepare('INSERT INTO tasks(id,project_id,title,created_at) VALUES (?,?,?,1)')
      .run(id, parent, id);
  const session = (
    id: string,
    parent: string | null,
    work: string | null,
    end: number | null = 2
  ) =>
    db
      .prepare(
        'INSERT INTO work_sessions(id,project_id,task_id,started_at,ended_at,created_at) VALUES (?,?,?,1,?,1)'
      )
      .run(id, parent, work, end);
  const exists = (table: string, id: string) =>
    !!db.prepare('SELECT 1 FROM ' + table + ' WHERE id=?').get(id);
  client('cas-client');
  client('cas-other');
  project('cas-a', 'cas-client');
  project('cas-b', 'cas-client');
  project('cas-safe', 'cas-other');
  task('cas-a1', 'cas-a');
  task('cas-safe1', 'cas-safe');
  session('cas-direct', 'cas-a', null);
  session('cas-taskonly', null, 'cas-a1');
  session('cas-otherlog', 'cas-safe', 'cas-safe1');
  const first = previewDelete('project', 'cas-a');
  assert.deepEqual([first.projects, first.tasks, first.sessions], [1, 1, 2]);
  assert.throws(() => deleteItem('project', 'cas-a', 'cas-a ', first.revision));
  task('cas-late', 'cas-a');
  assert.throws(() => deleteItem('project', 'cas-a', first.name, first.revision));
  session('cas-running', 'cas-a', null, null);
  assert.throws(() => remove('client', 'cas-client'), /таймер/);
  db.prepare("UPDATE work_sessions SET ended_at=2 WHERE id='cas-running'").run();
  db.prepare(
    "INSERT INTO payments(id,project_id,amount_minor,paid_on,created_at) VALUES ('cas-payment','cas-a',500,'2026-01-01',1)"
  ).run();
  assert.throws(() => remove('client', 'cas-client'), /Поступления/);
  assert.ok(exists('payments', 'cas-payment'));
  assert.ok(exists('tasks', 'cas-late'));
  db.prepare("DELETE FROM payments WHERE id='cas-payment'").run();
  db.prepare(
    "INSERT INTO reports(id,project_id,client_id,number,period_from,period_to,issued_at,snapshot,created_at) VALUES ('cas-report','cas-a','cas-client',1,'2026-01-01','2026-01-02',1,'{}',1)"
  ).run();
  assert.throws(() => remove('project', 'cas-a'), /отчеты/);
  db.prepare("DELETE FROM reports WHERE id='cas-report'").run();
  db.exec(
    "CREATE TEMP TRIGGER cas_stop BEFORE DELETE ON tasks WHEN OLD.id='cas-a1' BEGIN SELECT RAISE(ABORT,'smoke rollback'); END;"
  );
  assert.throws(() => remove('project', 'cas-a'), /smoke rollback/);
  assert.ok(exists('work_sessions', 'cas-direct'));
  assert.ok(exists('work_sessions', 'cas-taskonly'));
  db.exec('DROP TRIGGER cas_stop');
  remove('project', 'cas-a');
  assert.ok(
    !exists('tasks', 'cas-a1') &&
      !exists('work_sessions', 'cas-direct') &&
      !exists('work_sessions', 'cas-taskonly')
  );
  assert.ok(exists('clients', 'cas-client') && exists('projects', 'cas-b'));
  task('cas-b1', 'cas-b');
  session('cas-b-log', 'cas-b', 'cas-b1');
  remove('client', 'cas-client');
  assert.ok(
    !exists('clients', 'cas-client') &&
      !exists('projects', 'cas-b') &&
      !exists('tasks', 'cas-b1') &&
      !exists('work_sessions', 'cas-b-log')
  );
  assert.ok(
    exists('clients', 'cas-other') &&
      exists('tasks', 'cas-safe1') &&
      exists('work_sessions', 'cas-otherlog')
  );
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  remove('client', 'cas-other');
}

export function archiveChecks() {
  cascadeChecks();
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
    assert.throws(() => remove(kind, id));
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
  remove('task', task.id);
  remove('project', job.id);
  remove('client', client.id);
  assert.ok(!listClients().some((c) => c.id === client.id));
  return { removal: true, archive: true, status: true, inputs: true };
}
