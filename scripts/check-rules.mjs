#!/usr/bin/env node
// Mechanical enforcement of AGENTS.md rules. Prints PASS|FAIL <check>: <detail>; exit 1 on any FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => path.relative(root, p).split(path.sep).join('/');

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === 'coverage') continue;
      walk(p, out);
    } else if (/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const results = [];
const report = (check, problems, okDetail) =>
  results.push(
    problems.length
      ? { ok: false, line: `FAIL ${check}: ${problems.join('; ')}` }
      : { ok: true, line: `PASS ${check}: ${okDetail}` },
  );

// 1. core-imports
{
  const files = [...walk(path.join(root, 'packages/core/src')), ...walk(path.join(root, 'packages/core/test'))];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
  const problems = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) {
      const spec = m[1];
      let bad = spec === '@anchor-cctp/cli' || spec.startsWith('@anchor-cctp/cli/');
      if (!bad && spec.startsWith('.')) {
        const target = rel(path.resolve(path.dirname(f), spec));
        bad = target.startsWith('packages/cli') || target.startsWith('apps/') || target === 'apps';
      }
      if (bad) problems.push(`${rel(f)} imports ${spec}`);
    }
  }
  report('core-imports', problems, `${files.length} files scanned`);
}

// 2. no-console
{
  const files = [...walk(path.join(root, 'packages/core/src')), ...walk(path.join(root, 'packages/cli/src')), ...walk(path.join(root, 'packages/relay/src'))];
  const problems = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/\bconsole\./.test(line)) problems.push(`${rel(f)}:${i + 1}`);
    });
  }
  report('no-console', problems, `${files.length} files scanned`);
}

// 3. pinned-deps
{
  const pkgs = ['packages/core/package.json', 'packages/cli/package.json', 'packages/relay/package.json', 'package.json', 'apps/demo/package.json'];
  const sensitive = (n) =>
    /^@stellar\//.test(n) || /^@noble\//.test(n) || /^@scure\//.test(n) ||
    ['viem', 'ethers', 'tweetnacl'].includes(n) || /crypto/.test(n);
  const exact = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;
  const problems = [];
  let n = 0;
  for (const p of pkgs) {
    const file = path.join(root, p);
    if (!fs.existsSync(file)) continue;
    const deps = JSON.parse(fs.readFileSync(file, 'utf8')).dependencies ?? {};
    for (const [name, ver] of Object.entries(deps)) {
      if (name.startsWith('@anchor-cctp/') || !sensitive(name)) continue;
      n++;
      if (!exact.test(ver)) problems.push(`${p}: ${name}@${ver}`);
    }
  }
  report('pinned-deps', problems, `${n} sensitive deps pinned`);
}

// 4. test-mirror
{
  const allowFile = path.join(root, 'scripts/check-rules.allowlist.json');
  const allow = JSON.parse(fs.readFileSync(allowFile, 'utf8')).testMirror ?? [];
  const srcDir = path.join(root, 'packages/core/src');
  const sources = walk(srcDir)
    .map((f) => path.relative(srcDir, f).split(path.sep).join('/'))
    .filter((r) => r.endsWith('.ts') && path.basename(r) !== 'index.ts');
  const mirror = (r) => r.replace(/\.ts$/, '.test.ts');
  const hasTest = (r) => fs.existsSync(path.join(root, 'packages/core/test', mirror(r)));
  const problems = [];
  for (const r of sources) {
    if (!hasTest(r) && !allow.includes(r)) problems.push(`missing test/${mirror(r)} for src/${r}`);
  }
  for (const r of allow) {
    if (!sources.includes(r)) problems.push(`stale allowlist entry (source gone): ${r}`);
    else if (hasTest(r)) problems.push(`stale allowlist entry (mirrored test exists): ${r}`);
  }
  report('test-mirror', problems, `${sources.length} sources, ${allow.length} allowlisted`);
}

for (const r of results) console.log(r.line);
process.exit(results.every((r) => r.ok) ? 0 : 1);
