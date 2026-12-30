#!/usr/bin/env node
import { main } from './cli.js';

const shutdown = (): Promise<void> =>
  new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });

void main(process.argv.slice(2), {
  env: process.env,
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  fetch,
  waitForShutdown: shutdown,
}).then((code) => {
  process.exitCode = code;
});
