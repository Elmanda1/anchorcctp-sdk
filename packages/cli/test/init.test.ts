import { runCli } from './helpers.js';
import { readFileSync, writeFileSync, unlinkSync, existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInitCommand } from '../src/commands/init.js';

describe('init in-process', () => {
  test('non-integer --domain exits 1 with INVALID_DOMAIN', async () => {
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await runInitCommand(['--domain', '6x'])).toBe(1);
      expect(String(spy.mock.calls[0]?.[0])).toContain('--domain must be an integer, got \\"6x\\".');
    } finally {
      spy.mockRestore();
      err.mockRestore();
    }
  });
});

describe('anchor-cctp init', () => {
  const out = '/tmp/cctp-test-stellar.toml';

  afterEach(() => {
    if (existsSync(out)) {
      unlinkSync(out);
    }
  });

  test('init writes stellar.toml CCTP block with custom params via CLI', async () => {
    const { stdout, code } = await runCli([
      'init',
      '--domain', '27',
      '--usdc-issuer', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
      '--forwarder', 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      '--dust-collector', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
      '--output', out
    ]);
    expect(code).toBe(0);
    const o = JSON.parse(stdout);
    expect(o.success).toBe(true);
    expect(o.writtenPath).toBe(out);
    expect(o.configBlock).toContain('CURRENCIES');
    expect(readFileSync(out, 'utf8')).toContain('cctp_domain = 27');
    expect(readFileSync(out, 'utf8')).toContain('FORWARDER_ADDRESS');
  });

  test('init fails with invalid domain ID via CLI', async () => {
    const { stdout, code } = await runCli([
      'init',
      '--domain', '9999',
      '--output', out
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.error).toBeDefined();
    expect(o.code).toBe('INVALID_DOMAIN');
    expect(o.remediation).toBeDefined();
  });

  test('init says --domain must be an integer, echoing the input', async () => {
    const { stdout, code } = await runCli(['init', '--domain', 'abc', '--output', out]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_DOMAIN');
    expect(o.error).toBe('--domain must be an integer, got "abc".');
    expect(o.remediation).toContain('integer');
  });

  test('init rejects invalid dust collector StrKey', async () => {
    const { stdout, code } = await runCli([
      'init',
      '--dust-collector', 'GDDUSTCOLLECTOR00000000000000000000000000000000000000000000',
      '--output', out
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_CONFIG');
  });

  test('init rejects invalid usdc-issuer StrKey', async () => {
    const { stdout, code } = await runCli([
      'init',
      '--usdc-issuer', 'INVALIDISSUER',
      '--output', out
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_CONFIG');
  });

  test('init rejects invalid forwarder StrKey', async () => {
    const { stdout, code } = await runCli([
      'init',
      '--forwarder', 'NOT_A_FORWARDER',
      '--output', out
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_CONFIG');
  });

  test('init rejects quotes and newlines in address values', async () => {
    const { code: code1 } = await runCli(['init', '--usdc-issuer', 'G"INJECT', '--output', out]);
    expect(code1).toBe(1);
    const { code: code2 } = await runCli(['init', '--usdc-issuer', "G'INJECT", '--output', out]);
    expect(code2).toBe(1);
  });

  test('init blocks path traversal without --force', async () => {
    const { stdout, code } = await runCli([
      'init',
      '--output', '../../tmp/evil.toml'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('PATH_SECURITY');
  });

  test('init refuses to overwrite existing file without --force', async () => {
    writeFileSync(out, 'existing', 'utf8');
    const { stdout, code } = await runCli(['init', '--output', out]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('FILE_EXISTS');
    unlinkSync(out);
  });

  test('init uses testnet forwarder default (CA66... not CDLZ...)', async () => {
    const { stdout, code } = await runCli(['init', '--output', out]);
    expect(code).toBe(0);
    const o = JSON.parse(stdout);
    expect(o.configBlock).toContain('CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ');
    expect(o.configBlock).not.toContain('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC');
    unlinkSync(out);
  });

  test('runInitCommand direct function execution with flags and error branches', async () => {
    let stdoutData = '';
    let stderrData = '';
    const writeStdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((str) => {
      stdoutData += String(str);
      return true;
    });
    const writeStderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation((str) => {
      stderrData += String(str);
      return true;
    });

    // All flags with valid StrKeys
    const code = await runInitCommand([
      '--domain', '27',
      '--usdc-issuer', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
      '--forwarder', 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      '--dust-collector', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
      '--output', out,
    ]);
    expect(code).toBe(0);
    const o = JSON.parse(stdoutData);
    expect(o.success).toBe(true);
    expect(o.writtenPath).toBe(out);
    expect(stderrData).toContain('[INFO] stellar.toml CCTP block generated');

    stdoutData = '';
    // Direct invalid domain
    const invalidDomainCode = await runInitCommand(['--domain', '9999']);
    expect(invalidDomainCode).toBe(1);
    expect(JSON.parse(stdoutData).code).toBe('INVALID_DOMAIN');

    stdoutData = '';
    // Test write error on invalid file path containing null character
    const errCode = await runInitCommand(['--output', '\0illegal_path.toml']);
    expect(errCode).toBe(1);
    const errObj = JSON.parse(stdoutData);
    expect(errObj.code).toBe('WRITE_ERROR');

    writeStdoutSpy.mockRestore();
    writeStderrSpy.mockRestore();
  });
});

describe('anchor-cctp init argument handling', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'anchorcctp-init-args-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('init --help prints init usage to stderr and writes nothing', async () => {
    const { stdout, stderr, code } = await runCli(['init', '--help'], {}, { cwd: dir });
    expect(code).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('anchor-cctp init');
    expect(stderr).toContain('--output');
    expect(existsSync(join(dir, 'stellar.toml'))).toBe(false);
  });

  test('unknown option is rejected with UNKNOWN_OPTION and writes nothing', async () => {
    const { stdout, code } = await runCli(['init', '--forse'], {}, { cwd: dir });
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ code: 'UNKNOWN_OPTION', error: 'Unknown option "--forse" for init.' });
    expect(existsSync(join(dir, 'stellar.toml'))).toBe(false);
  });

  test('value flag without a value is rejected with MISSING_OPTION_VALUE and writes nothing', async () => {
    const { stdout, code } = await runCli(['init', '--domain'], {}, { cwd: dir });
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('MISSING_OPTION_VALUE');
    expect(existsSync(join(dir, 'stellar.toml'))).toBe(false);
  });

  test('extra positional is rejected with UNEXPECTED_ARGUMENT', async () => {
    const { stdout, code } = await runCli(['init', 'extra'], {}, { cwd: dir });
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNEXPECTED_ARGUMENT');
    expect(existsSync(join(dir, 'stellar.toml'))).toBe(false);
  });

  test('--output followed by another flag is a missing value and writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cctp-init-'));
    try {
      const { stdout, code } = await runCli(['init', '--output', '--force'], {}, { cwd: dir });
      expect(code).toBe(1);
      expect(JSON.parse(stdout).code).toBe('MISSING_OPTION_VALUE');
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
