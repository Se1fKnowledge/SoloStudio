import assert from 'node:assert/strict';
import { createClient, createProject, listProjects, updateProject } from '../services/catalog';
import { buildBackup, importBackup } from '../services/backup';
import { listProjectCards, projectDetail } from '../services/overview';
import type { ProjectInput } from '../../src/shared/ipc-api';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
export function projectDirectoryChecks() {
  const client = createClient({
    name: 'Проверка логотипа',
    contact: '',
    links: '',
    avatar: null,
    tagIds: []
  });
  const input: ProjectInput = {
    clientId: client.id,
    name: 'Логотип',
    note: '',
    billingMode: 'hourly',
    currency: 'RUB',
    rate: '1800',
    fixedFee: '',
    budget: '',
    startsOn: '2026-12-01',
    endsOn: '2027-01-03'
  };
  assert.throws(
    () => createProject({ ...input, logo: 'https://example.com/logo.png' }),
    /растровым/
  );
  assert.throws(
    () => createProject({ ...input, logo: 'data:image/png;base64,dGVzdA==' }),
    /повреждён/
  );
  const project = createProject(input);
  assert.equal(project.logo, null);
  assert.equal(updateProject(project.id, { ...input, logo: png }).logo, png);
  assert.equal(updateProject(project.id, { ...input, note: 'Логотип сохранён' }).logo, png);
  assert.equal(projectDetail(project.id, 'all').logo, png);
  assert.equal(listProjectCards('all', client.id)[0]?.logo, png);
  const backup = buildBackup();
  const invalid = structuredClone(backup);
  invalid.tables.projects!.find((row) => row.id === project.id)!.logo =
    'data:image/svg+xml;base64,PHN2Zy8+';
  assert.throws(() => importBackup(invalid), /логотип/);
  assert.equal(updateProject(project.id, { ...input, logo: null }).logo, null);
  importBackup(backup);
  assert.equal(listProjects(client.id)[0]?.logo, png);
  const old = structuredClone(backup);
  for (const row of old.tables.projects ?? []) delete row.logo;
  old.schema--;
  importBackup(old);
  assert.equal(listProjects(client.id)[0]?.logo, null);
  const restored = projectDetail(project.id, 'all');
  assert.equal(restored.hourlyMinor, 180000);
  assert.equal(restored.currency, 'RUB');
  assert.equal(restored.endsOn, '2027-01-03');
  return { localLogo: true, unchangedOnEdit: true, removal: true, backup: true, oldBackup: true };
}
