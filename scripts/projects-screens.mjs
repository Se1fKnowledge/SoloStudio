import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.platform !== 'win32') throw new Error('Снимки этого задания снимаются в Windows');
const { productName, version } = JSON.parse(readFileSync('package.json', 'utf8'));
const exe = resolve('release', version, 'win-unpacked', productName + '.exe');
const profile = mkdtempSync(join(tmpdir(), 'solostudio-projects-screens-'));
const output = resolve('project-screens');
mkdirSync(output, { recursive: true });
const report = join(profile, 'report.json');
const prefix = join(output, 'SoloStudio');
const r = spawnSync(
  exe,
  [
    '--user-data-dir=' + profile,
    '--solostudio-demo',
    '--smoke-demo=' + report,
    '--smoke-shot=' + prefix
  ],
  {
    stdio: 'inherit',
    timeout: 160000
  }
);
let status;
try {
  status = JSON.parse(readFileSync(report, 'utf8'));
} catch {
  throw new Error('Демо не сформировало отчет: ' + String(r.error ?? r.status));
}
if (r.status !== 0 || !status.ok) throw new Error('Демо: ' + JSON.stringify(status));
for (const screen of ['flat', 'grouped', 'filter', 'header']) {
  const file = prefix + '.project-' + screen + '.png';
  if (statSync(file).size < 4000) throw new Error('Нет снимка ' + screen);
  console.log(file);
}
