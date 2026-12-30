import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runCli } from './helpers.js';

describe('anchor-cctp usage', () => {
  test('prints usage diagnostics to stderr on unknown or empty command', async () => {
    const { stderr, code } = await runCli([]);
    expect(code).toBe(0);
    expect(stderr).toContain('Usage: anchor-cctp');
  });

  test('banner version matches package.json', async () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { version: string };
    const { stderr } = await runCli([]);
    expect(stderr).toContain(`AnchorCCTP CLI v${pkg.version}`);
  });

  test.each([['--help'], ['-h'], ['help']])('%s prints usage to stderr and exits 0', async (flag) => {
    const { stdout, stderr, code } = await runCli([flag]);
    expect(code).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('Usage: anchor-cctp');
  });

  test('unknown command exits 1 with a JSON UNKNOWN_COMMAND error on stdout and usage on stderr', async () => {
    const { stdout, stderr, code } = await runCli(['bogus']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toEqual({
      error: 'Unknown command: "bogus".',
      code: 'UNKNOWN_COMMAND',
      remediation: 'Run one of: init, listen, verify, domains, hook, send. See anchor-cctp --help.',
    });
    expect(stderr).toContain('Usage: anchor-cctp');
  });

  test('prints the version as JSON', async () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { version: string };
    for (const flag of ['--version', '-v']) {
      const { stdout, code } = await runCli([flag]);
      expect(code).toBe(0);
      expect(stdout).toBe(`${JSON.stringify({ version: pkg.version }, null, 2)}\n`);
    }
  });
});
