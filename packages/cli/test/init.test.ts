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

describe('anchor-cctp init network matching', () => {
  const TESTNET_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
  const TESTNET_FWD = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
  const MAINNET_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
  const MAINNET_FWD = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
  const CUSTOM_ISSUER = 'GAM2LT4MNPTLO6ODP5UEB2OTNJTEDSZRGVQG4354AUSFI27YOO5KHVES';
  const CUSTOM_FWD = 'CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR';

  let dir: string;
  let out: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'anchorcctp-init-net-'));
    out = join(dir, 'stellar.toml');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function init(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    let stdout = '';
    let stderr = '';
    const o = jest.spyOn(process.stdout, 'write').mockImplementation((s) => {
      stdout += String(s);
      return true;
    });
    const e = jest.spyOn(process.stderr, 'write').mockImplementation((s) => {
      stderr += String(s);
      return true;
    });
    try {
      const code = await runInitCommand([...args, '--output', out]);
      return { code, stdout, stderr };
    } finally {
      o.mockRestore();
      e.mockRestore();
    }
  }

  test("init picks the mainnet forwarder for Circle's mainnet issuer", async () => {
    const { stdout, stderr, code } = await runCli(['init', '--usdc-issuer', MAINNET_ISSUER, '--output', out]);
    expect(code).toBe(0);
    expect(Object.keys(JSON.parse(stdout))).toEqual(['success', 'configBlock', 'writtenPath']);
    const toml = readFileSync(out, 'utf8');
    expect(toml).toContain(`issuer = "${MAINNET_ISSUER}"`);
    expect(toml).toContain(`cctp_forwarder = "${MAINNET_FWD}"`);
    expect(toml).toContain(`FORWARDER_ADDRESS = "${MAINNET_FWD}"`);
    expect(toml).not.toContain(TESTNET_FWD);
    expect(stderr).toContain('[INFO] stellar.toml CCTP block generated');
    expect(stderr).toContain('mainnet');
  });

  test("init picks the mainnet issuer for Circle's mainnet forwarder", async () => {
    const { code } = await init(['--forwarder', MAINNET_FWD]);
    expect(code).toBe(0);
    const toml = readFileSync(out, 'utf8');
    expect(toml).toContain(`issuer = "${MAINNET_ISSUER}"`);
    expect(toml).toContain(`FORWARDER_ADDRESS = "${MAINNET_FWD}"`);
  });

  test('init refuses an issuer and forwarder from different networks', async () => {
    const cases = [
      [MAINNET_ISSUER, TESTNET_FWD, MAINNET_FWD],
      [TESTNET_ISSUER, MAINNET_FWD, TESTNET_FWD],
    ] as const;
    for (const [issuer, forwarder, right] of cases) {
      const { code, stdout, stderr } = await init(['--usdc-issuer', issuer, '--forwarder', forwarder]);
      expect(code).toBe(1);
      const body = JSON.parse(stdout);
      expect(body.code).toBe('INVALID_CONFIG');
      expect(body.error).toBeDefined();
      expect(body.remediation).toContain(right);
      expect(stderr).toContain('[ERROR]');
      expect(existsSync(out)).toBe(false);
    }
  });

  test('init refuses an unknown issuer without a forwarder', async () => {
    const { code, stdout, stderr } = await init(['--usdc-issuer', CUSTOM_ISSUER]);
    expect(code).toBe(1);
    const body = JSON.parse(stdout);
    expect(body.code).toBe('INVALID_CONFIG');
    expect(body.remediation).toContain('--forwarder');
    expect(body.remediation).toContain(MAINNET_FWD);
    expect(body.remediation).toContain(TESTNET_FWD);
    expect(stderr).toContain('[ERROR]');
    expect(existsSync(out)).toBe(false);
  });

  test('init accepts a custom issuer and forwarder pair', async () => {
    const { code, stderr } = await init(['--usdc-issuer', CUSTOM_ISSUER, '--forwarder', CUSTOM_FWD]);
    expect(code).toBe(0);
    const toml = readFileSync(out, 'utf8');
    expect(toml).toContain(`issuer = "${CUSTOM_ISSUER}"`);
    expect(toml).toContain(`FORWARDER_ADDRESS = "${CUSTOM_FWD}"`);
    expect(stderr).not.toContain('[WARN]');
  });

  test('init warns when it assumes the testnet issuer for a custom forwarder', async () => {
    const { code, stdout, stderr } = await init(['--forwarder', CUSTOM_FWD]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).success).toBe(true);
    expect(readFileSync(out, 'utf8')).toContain(`issuer = "${TESTNET_ISSUER}"`);
    expect(stderr).toMatch(/\[WARN\].*testnet.*--usdc-issuer.*mainnet/);
  });

  test('init refuses a forwarder with a bad checksum', async () => {
    const typo = `${MAINNET_FWD.slice(0, -1)}A`;
    const { code, stdout, stderr } = await init(['--usdc-issuer', MAINNET_ISSUER, '--forwarder', typo]);
    expect(code).toBe(1);
    const body = JSON.parse(stdout);
    expect(body.code).toBe('INVALID_CONFIG');
    expect(body.remediation).toContain('C...');
    expect(body.remediation).toContain('checksum');
    expect(stderr).toContain('[ERROR]');
    expect(existsSync(out)).toBe(false);
  });

  test('init refuses an account as forwarder and a contract as issuer', async () => {
    const cases = [
      ['--forwarder', CUSTOM_ISSUER, 'forwarder'],
      ['--usdc-issuer', CUSTOM_FWD, 'usdc-issuer'],
      ['--dust-collector', CUSTOM_FWD, 'dust-collector'],
    ] as const;
    for (const [flag, address, name] of cases) {
      const { code, stdout } = await init([flag, address]);
      expect(code).toBe(1);
      const body = JSON.parse(stdout);
      expect(body.code).toBe('INVALID_CONFIG');
      expect(body.error).toContain(`Invalid ${name} address`);
      expect(existsSync(out)).toBe(false);
    }
  });

  test('init warns when a known issuer is paired with an unknown forwarder', async () => {
    const cases = [
      [MAINNET_ISSUER, MAINNET_FWD, 'mainnet'],
      [TESTNET_ISSUER, TESTNET_FWD, 'testnet'],
    ] as const;
    for (const [issuer, expected, network] of cases) {
      const { code, stdout, stderr } = await init(['--usdc-issuer', issuer, '--forwarder', CUSTOM_FWD, '--force']);
      expect(code).toBe(0);
      expect(JSON.parse(stdout).success).toBe(true);
      expect(stderr).toContain(`[WARN] ${CUSTOM_FWD} is not Circle's ${network} forwarder (${expected})`);
      expect(stderr).toContain('stuck');
    }
  });

  test('init warns when --domain is not the Stellar domain', async () => {
    const { code, stdout, stderr } = await init(['--domain', '6']);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).success).toBe(true);
    expect(stderr).toMatch(/\[WARN\].*Stellar's CCTP domain is 27.*advertise domain 6.*Stellar forwarder/);
  });
});
