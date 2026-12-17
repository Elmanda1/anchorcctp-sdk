import { redactUrls } from './redact.js';

/**
 * Last-line-of-defense reporter: keeps the stdout-JSON / non-zero-exit contract
 * even for unexpected throws. Returns the exit code.
 */
export function reportFatal(err: unknown): number {
  const message = redactUrls(err instanceof Error ? err.message : String(err));
  process.stdout.write(
    JSON.stringify(
      {
        error: message,
        code: 'INTERNAL_ERROR',
        remediation: 'This is a bug in anchor-cctp; please report it with the command you ran.',
      },
      null,
      2
    ) + '\n'
  );
  process.stderr.write(`Fatal error: ${message}\n`);
  return 1;
}
