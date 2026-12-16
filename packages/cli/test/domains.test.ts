import { runCli } from './helpers.js';
import { runDomainsCommand } from '../src/commands/domains.js';

describe('anchor-cctp domains', () => {
  test('domains command emits valid JSON array to stdout via CLI execution', async () => {
    const { stdout, code } = await runCli(['domains']);
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed.find((d: any) => d.domainId === 27)).toBeDefined();
    expect(parsed[0]).toHaveProperty('domainId');
    expect(parsed[0]).toHaveProperty('chain');
    expect(parsed[0]).toHaveProperty('name');
  });

  test('domains lists fastSource and networkType per entry, Stellar not a fast source', async () => {
    const { stdout } = await runCli(['domains']);
    const parsed = JSON.parse(stdout);
    for (const d of parsed) {
      expect(typeof d.fastSource).toBe('boolean');
      expect(typeof d.networkType).toBe('string');
    }
    expect(parsed.find((d: any) => d.domainId === 27).fastSource).toBe(false);
  });

  test('runDomainsCommand direct function execution', async () => {
    let stdoutData = '';
    const writeSpy = jest.spyOn(process.stdout, 'write').mockImplementation((str) => {
      stdoutData += String(str);
      return true;
    });

    const code = await runDomainsCommand();
    expect(code).toBe(0);
    const parsed = JSON.parse(stdoutData);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBeGreaterThan(0);

    writeSpy.mockRestore();
  });
});

describe('anchor-cctp domains argument handling', () => {
  test('--help prints usage to stderr, exits 0, no stdout', async () => {
    const { stdout, stderr, code } = await runCli(['domains', '--help']);
    expect(code).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('anchor-cctp domains');
  });

  test('unknown option -> UNKNOWN_OPTION', async () => {
    const { stdout, code } = await runCli(['domains', '--bogus']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNKNOWN_OPTION');
  });

  test('extra positional -> UNEXPECTED_ARGUMENT', async () => {
    const { stdout, code } = await runCli(['domains', 'a', 'b']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNEXPECTED_ARGUMENT');
  });
});
