#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDomainsCommand } from './commands/domains.js';
import { runHookCommand } from './commands/hook.js';
import { runInitCommand } from './commands/init.js';
import { runListenCommand } from './commands/listen.js';
import { runSendCommand } from './commands/send.js';
import { runVerifyCommand } from './commands/verify.js';
import { reportFatal } from './report.js';

// Read the version from the package manifest so the banner can never drift from
// what was published. Resolves to packages/cli/package.json both in the repo
// (dist/../package.json) and in the published tarball, which always ships it.
function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const command = args[0];
  const commandArgs = args.slice(1);

  if (command === 'domains') return runDomainsCommand(commandArgs);
  if (command === 'init') return runInitCommand(commandArgs);
  if (command === 'verify') return runVerifyCommand(commandArgs);
  if (command === 'hook') return runHookCommand(commandArgs);
  if (command === 'listen') return runListenCommand(commandArgs);
  if (command === 'send') return runSendCommand(commandArgs);

  // Diagnostics to stderr
  process.stderr.write(`AnchorCCTP CLI v${readVersion()}\nUsage: anchor-cctp <init|listen|verify|domains|hook|send>\n`);
  if (args.length === 0 || command === '--help' || command === '-h' || command === 'help') return 0;

  process.stdout.write(
    JSON.stringify(
      {
        error: `Unknown command: "${String(command)}".`,
        code: 'UNKNOWN_COMMAND',
        remediation: 'Run one of: init, listen, verify, domains, hook, send. See anchor-cctp --help.',
      },
      null,
      2
    ) + '\n'
  );
  return 1;
}

// Set exitCode and let the loop drain instead of calling process.exit().
// Commands that hit the network leave an AbortSignal.timeout() timer pending;
// force-exiting with that handle open trips a libuv assertion on Windows
// ("!(handle->flags & UV_HANDLE_CLOSING), src\win\async.c") and yields exit 127.
main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    process.exitCode = reportFatal(err);
  });
