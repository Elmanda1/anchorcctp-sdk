import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runner = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run-parallel.mjs');

// The outer `npm run` exports npm_config_local_prefix and friends, which would
// point the nested npm back at this repo instead of the fixture.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^npm_(config|package|lifecycle)_/i.test(k)),
);

// A temp package whose npm scripts each run one small node file.
function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-parallel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const scripts = {};
  for (const [name, source] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, `${name}.cjs`), source);
    scripts[name] = `node ${name}.cjs`;
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', scripts }));
  return dir;
}

function start(dir, args) {
  const child = spawn(process.execPath, [runner, ...args], { cwd: dir, env });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, out })));
  return { child, done };
}

const run = (dir, ...args) => start(dir, args).done;

const ok = (text) => `console.log('${text}');`;

test('exits 0 and prints every output when all scripts pass', async (t) => {
  const dir = fixture(t, { a: ok('out-a'), b: ok('out-b') });
  const { code, out } = await run(dir, 'a', 'b');
  assert.equal(code, 0, out);
  assert.match(out, /out-a/);
  assert.match(out, /out-b/);
  assert.match(out, /a: PASS \(\d+\.\ds\)/);
});

test('exits 1 on a failure, still finishes the other scripts and shows the failing output', async (t) => {
  const dir = fixture(t, {
    bad: "console.error('boom-detail'); process.exit(3);",
    slow: "setTimeout(() => require('fs').writeFileSync('slow.done', ''), 1500);",
  });
  const { code, out } = await run(dir, 'bad', 'slow');
  assert.equal(code, 1, out);
  assert.match(out, /boom-detail/);
  assert.match(out, /bad: FAIL/);
  assert.match(out, /slow: PASS/);
  assert.ok(fs.existsSync(path.join(dir, 'slow.done')), out);
});

test('exits 1 for a script that does not exist', async (t) => {
  const dir = fixture(t, { a: ok('out-a') });
  const { code, out } = await run(dir, 'a', 'nope');
  assert.equal(code, 1, out);
  assert.match(out, /nope: FAIL/);
});

test('exits 2 without scripts, on an unknown option and on a bad --jobs', async (t) => {
  const dir = fixture(t, { a: ok('out-a') });
  for (const args of [[], ['--nope', 'a'], ['--jobs', '0', 'a'], ['--jobs', 'x', 'a'], ['--jobs']]) {
    const { code, out } = await run(dir, ...args);
    assert.equal(code, 2, `${args.join(' ')}: ${out}`);
    assert.doesNotMatch(out, /out-a/);
  }
});

test('runs scripts concurrently', async (t) => {
  // Each script only finishes once it has seen the file the other one wrote.
  const waitFor = (mine, theirs) => `
    const fs = require('fs');
    fs.writeFileSync('${mine}', '');
    const end = Date.now() + 60000;
    const timer = setInterval(() => {
      if (fs.existsSync('${theirs}')) clearInterval(timer);
      else if (Date.now() > end) process.exit(1);
    }, 20);`;
  const dir = fixture(t, { a: waitFor('a.flag', 'b.flag'), b: waitFor('b.flag', 'a.flag') });
  const { code, out } = await run(dir, '--jobs', '2', 'a', 'b');
  assert.equal(code, 0, out);
});

test('kills its scripts when it is terminated', { skip: process.platform === 'win32' }, async (t) => {
  const dir = fixture(t, {
    a: "require('fs').writeFileSync('a.pid', String(process.pid)); setInterval(() => {}, 1000);",
  });
  const { child, done } = start(dir, ['a']);
  const pidFile = path.join(dir, 'a.pid');
  const waitUntil = async (check) => {
    const end = Date.now() + 30000;
    while (!check()) {
      assert.ok(Date.now() < end, 'timed out');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await waitUntil(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8') !== '');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  child.kill('SIGTERM');
  const { code } = await done;
  assert.notEqual(code, 0);
  await waitUntil(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  });
});

async function waitUntil(check) {
  const end = Date.now() + 30000;
  while (!check()) {
    assert.ok(Date.now() < end, 'timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

test('kills its scripts and exits 129 when its terminal closes', { skip: process.platform === 'win32' }, async (t) => {
  // b outlives a, so the runner reports a into the closed terminal while b is still running.
  const script = (name, delay) => `
    process.on('SIGHUP', () => setTimeout(() => process.exit(0), ${delay}));
    require('fs').writeFileSync('${name}.pid', String(process.pid));
    setInterval(() => {}, 1000);`;
  const dir = fixture(t, { a: script('a', 0), b: script('b', 1000) });
  const { child, done } = start(dir, ['--jobs', '2', 'a', 'b']);
  const pidFiles = ['a.pid', 'b.pid'].map((f) => path.join(dir, f));
  await waitUntil(() => pidFiles.every((f) => fs.existsSync(f) && fs.readFileSync(f, 'utf8') !== ''));
  const pids = pidFiles.map((f) => Number(fs.readFileSync(f, 'utf8')));
  child.stdout.destroy();
  child.stderr.destroy();
  child.kill('SIGHUP');
  const { code } = await done;
  assert.equal(code, 129);
  await waitUntil(() => pids.every(gone));
});
