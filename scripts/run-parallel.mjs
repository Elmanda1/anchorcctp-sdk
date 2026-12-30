#!/usr/bin/env node
// Runs npm scripts in parallel: node scripts/run-parallel.mjs [--jobs N] script1 script2 ...
// Every script runs to completion; exit 1 if any failed, 2 on bad usage.
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';

const windows = process.platform === 'win32';

function usage(message) {
  console.error(`run-parallel: ${message}\nusage: node scripts/run-parallel.mjs [--jobs N] script1 script2 ...`);
  process.exit(2);
}

const names = [];
let jobs = Math.max(2, Math.min(4, Math.floor(os.availableParallelism() / 2)));
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--jobs') {
    jobs = Number(args[++i]);
    if (!Number.isInteger(jobs) || jobs < 1) usage('--jobs needs a positive integer');
  } else if (args[i].startsWith('-')) usage(`unknown option ${args[i]}`);
  else names.push(args[i]);
}
if (names.length === 0) usage('no scripts given');

const running = new Set();
const queue = [...names];
const results = [];
let interrupted;

// On POSIX each script gets its own process group, so the whole tree
// (npm, its shell, the tool) can be signalled at once.
function startNpm(name) {
  const options = { stdio: ['ignore', 'pipe', 'pipe'], detached: !windows };
  const npm = process.env.npm_execpath;
  return npm
    ? spawn(process.execPath, [npm, 'run', name], options)
    : spawn(`npm run ${JSON.stringify(name)}`, { ...options, shell: true });
}

function killTree(child, signal) {
  if (child.pid === undefined) return;
  if (windows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

// Writing to a closed terminal fails (EPIPE, EIO); without a listener that
// would end the runner while its scripts are still being stopped.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    // A second signal forces the issue.
    const forward = interrupted ? 'SIGKILL' : signal;
    interrupted = signal;
    queue.length = 0;
    for (const child of running) killTree(child, forward);
  });
}

function runTask(name) {
  const started = Date.now();
  const output = [];
  return new Promise((resolve) => {
    let failure;
    const child = startNpm(name);
    running.add(child);
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => output.push(chunk));
    child.on('error', (error) => (failure = `could not start: ${error.message}`));
    child.on('close', (code, signal) => {
      running.delete(child);
      if (!failure && signal) failure = `killed by ${signal}`;
      if (!failure && code !== 0) failure = `exit ${code}`;
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      const status = failure ? `FAIL (${seconds}s, ${failure})` : `PASS (${seconds}s)`;
      process.stdout.write(`\n===== ${name}: ${status} =====\n`);
      process.stdout.write(Buffer.concat(output));
      results.push({ name, failure, status });
      resolve();
    });
  });
}

async function worker() {
  while (queue.length > 0) await runTask(queue.shift());
}

await Promise.all(Array.from({ length: Math.min(jobs, names.length) }, worker));

process.stdout.write('\n===== summary =====\n');
for (const { name, status } of results) process.stdout.write(`${name}: ${status}\n`);
if (interrupted) process.exitCode = 128 + os.constants.signals[interrupted];
else process.exitCode = results.some((r) => r.failure) ? 1 : 0;
