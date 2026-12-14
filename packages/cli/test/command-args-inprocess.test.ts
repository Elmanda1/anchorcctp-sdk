import { runDomainsCommand } from '../src/commands/domains.js';
import { runInitCommand } from '../src/commands/init.js';
import { runListenCommand } from '../src/commands/listen.js';
import { runVerifyCommand } from '../src/commands/verify.js';

// In-process twins of the spawned argument-handling tests, so coverage sees them.
describe('command argument handling (in-process)', () => {
  let out: string;
  beforeEach(() => {
    out = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true));
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => jest.restoreAllMocks());

  const runners: [string, (a: string[]) => Promise<number>][] = [
    ['init', runInitCommand],
    ['verify', runVerifyCommand],
    ['listen', runListenCommand],
    ['domains', runDomainsCommand],
  ];

  test.each(runners)('%s --help returns 0 with no stdout', async (_n, run) => {
    expect(await run(['--help'])).toBe(0);
    expect(out).toBe('');
  });

  test.each(runners)('%s rejects an unknown option', async (_n, run) => {
    expect(await run(['--bogus'])).toBe(1);
    expect(JSON.parse(out).code).toBe('UNKNOWN_OPTION');
  });

  test('domains with no args still lists domains', async () => {
    expect(await runDomainsCommand()).toBe(0);
    expect(Array.isArray(JSON.parse(out))).toBe(true);
  });
});
