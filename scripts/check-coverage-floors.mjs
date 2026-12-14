#!/usr/bin/env node
// Enforces per-folder coverage floors for money-moving core modules.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const summaryPath = resolve(root, 'packages/core/coverage/coverage-summary.json');
const floorsPath = resolve(root, 'scripts/coverage-floors.json');

if (!existsSync(summaryPath)) {
  console.error(`FAIL: ${summaryPath} missing. Run core tests with coverage first (npm run test --workspace=@anchor-cctp/core-sdk).`);
  process.exit(1);
}

const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
const floors = JSON.parse(readFileSync(floorsPath, 'utf8'));
const metrics = ['lines', 'branches', 'functions', 'statements'];
let failed = false;

for (const [folder, folderFloors] of Object.entries(floors)) {
  if (folder.startsWith('_')) continue;
  const needle = `/packages/core/src/${folder}/`;
  const agg = Object.fromEntries(metrics.map((m) => [m, { covered: 0, total: 0 }]));
  for (const [file, data] of Object.entries(summary)) {
    if (file === 'total' || !file.replaceAll('\\', '/').includes(needle)) continue;
    for (const m of metrics) {
      agg[m].covered += data[m].covered;
      agg[m].total += data[m].total;
    }
  }
  for (const m of metrics) {
    const { covered, total } = agg[m];
    const pct = total === 0 ? 100 : (covered / total) * 100;
    const floor = folderFloors[m];
    const ok = pct >= floor;
    if (!ok) failed = true;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${folder} ${m} ${pct.toFixed(2)} (floor ${floor})`);
  }
}
process.exit(failed ? 1 : 0);
