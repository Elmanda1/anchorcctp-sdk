import { runCli } from './helpers.js';
import { createServer, Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runVerifyCommand } from '../src/commands/verify.js';

const COMPLETE_HASH = '0x' + 'ab'.repeat(32);
const PENDING_HASH = '0x' + 'cd'.repeat(32);
const VALID_HASH_1 = '0x' + 'aa'.repeat(32);

describe('anchor-cctp verify', () => {
  let server: Server;
  let port: number;

  beforeAll((done) => {
    server = createServer((req, res) => {
      const url = req.url ?? '';
      if (url.includes('/v2/messages/') && url.includes(COMPLETE_HASH)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            messages: [
              {
                message: '0x' + 'ab'.repeat(40),
                attestation: '0x' + 'cd'.repeat(70),
                status: 'complete',
              },
            ],
          })
        );
      } else if (req.url?.includes('/v1/attestations/' + COMPLETE_HASH)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'complete',
            attestation: '0x' + 'cd'.repeat(70),
            message: '0x' + 'ab'.repeat(40),
          })
        );
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'pending' }));
      }
    });

    server.listen(0, () => {
      const addr = server.address();
      if (typeof addr === 'object' && addr !== null) {
        port = addr.port;
      }
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  test('verify returns attestation complete JSON via CLI execution', async () => {
    const { stdout, code } = await runCli(
      ['verify', COMPLETE_HASH, '--source-domain', '0'],
      { CIRCLE_ATTESTATION_BASE_URL: `http://127.0.0.1:${String(port)}` }
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.txHash).toBe(COMPLETE_HASH);
    expect(parsed.attested).toBe(true);
    expect(parsed.status).toBe('complete');
    expect(parsed.destinationDomain).toBeNull();
    expect(parsed.finality).toBeNull();
    expect(parsed.fee).toBeNull();
    expect(parsed.hook).toBeNull();
  });

  test('verify fails with error when txHash is missing via CLI', async () => {
    const { stdout, code } = await runCli(['verify']);
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout);
    expect(parsed.error).toBeDefined();
    expect(parsed.code).toBe('MISSING_ARGUMENT');
    expect(parsed.remediation).toBeDefined();
  });

  test('verify rejects NaN source-domain', async () => {
    const { stdout, code } = await runCli([
      'verify', '0x' + 'aa'.repeat(32), '--source-domain', 'abc'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_DOMAIN');
  });

  test('verify says --source-domain must be an integer, echoing the input', async () => {
    const { stdout, code } = await runCli([
      'verify', '0x' + 'aa'.repeat(32), '--source-domain', 'abc'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_DOMAIN');
    expect(o.error).toBe('--source-domain must be an integer, got "abc".');
    expect(o.remediation).toContain('integer');
  });

  test.each([['--max-retries', '-1'], ['--max-retries', '0'], ['--max-retries', 'abc'], ['--max-retries', '1.5'], ['--poll-interval', '0'], ['--poll-interval', 'abc']])(
    'verify rejects %s %s before any network call',
    async (flag, value) => {
      const started = Date.now();
      const { stdout, code } = await runCli([
        'verify', '0x' + 'aa'.repeat(32), flag, value, '--testnet'
      ]);
      expect(Date.now() - started).toBeLessThan(2000);
      expect(code).toBe(1);
      const o = JSON.parse(stdout);
      expect(o.code).toBe('INVALID_OPTION_VALUE');
      expect(o.error).toContain(flag);
      expect(o.remediation).toContain(flag);
      expect(o.remediation).toContain('positive integer');
    }
  );

  test('verify rejects unsupported source-domain', async () => {
    const { stdout, code } = await runCli([
      'verify', '0x' + 'aa'.repeat(32), '--source-domain', '9999'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_DOMAIN');
  });

  test('verify rejects non-https base-url', async () => {
    const { stdout, code } = await runCli([
      'verify', '0x' + 'aa'.repeat(32), '--base-url', 'http://evil.example.com'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_CONFIG');
  });

  test('verify rejects an insecure base-url without echoing it', async () => {
    const { stdout, stderr, code } = await runCli([
      'verify', '0x' + 'aa'.repeat(32), '--base-url', 'http://iris.example.com/key/SECRETKEY123'
    ]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('INVALID_CONFIG');
    expect(stdout + stderr).not.toContain('SECRETKEY123');
    expect(stdout + stderr).not.toContain('iris.example.com');
  });

  test('verify allows http localhost base-url', async () => {
    // http://127.0.0.1 is allowed for local testing — should fail with network error, not INVALID_CONFIG
    let stdoutData = '';
    const writeStdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((str) => {
      stdoutData += String(str);
      return true;
    });
    const writeStderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const code = await runVerifyCommand([
      '0x' + 'aa'.repeat(32),
      '--base-url', 'http://127.0.0.1:9999',
      '--max-retries', '1',
      '--poll-interval', '10'
    ]);
    writeStdoutSpy.mockRestore();
    writeStderrSpy.mockRestore();
    expect(code).toBe(1);
    // Fails with network error (VERIFY_FAILED or ATTESTATION_TIMEOUT), NOT INVALID_CONFIG
    const o = JSON.parse(stdoutData);
    expect(o.code).not.toBe('INVALID_CONFIG');
  });

  test('verify rejects malformed txHash (no 0x prefix)', async () => {
    const { stdout, code } = await runCli([
      'verify', 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      '--max-retries', '1', '--poll-interval', '10'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_HASH');
  });

  test('verify rejects short txHash', async () => {
    const { stdout, code } = await runCli([
      'verify', '0xabc',
      '--max-retries', '1', '--poll-interval', '10'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_HASH');
  });

  test('runVerifyCommand direct function execution and error handling', async () => {
    let stdoutData = '';
    const writeStdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((str) => {
      stdoutData += String(str);
      return true;
    });
    const writeStderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    // Direct missing txHash
    const code1 = await runVerifyCommand([]);
    expect(code1).toBe(1);
    expect(JSON.parse(stdoutData).code).toBe('MISSING_ARGUMENT');

    stdoutData = '';
    // Direct success with source domain flag
    const code2 = await runVerifyCommand([
       '--tx-hash', COMPLETE_HASH,
       '--source-domain', '0',
       '--base-url', `http://127.0.0.1:${String(port)}`,
       '--max-retries', '2',
       '--poll-interval', '10'
    ]);
    expect(code2).toBe(0);
    expect(JSON.parse(stdoutData).status).toBe('complete');

    stdoutData = '';
    // Direct timeout / not found
    const code3 = await runVerifyCommand([
      PENDING_HASH,
      '--base-url', `http://127.0.0.1:${String(port)}`,
      '--max-retries', '1',
      '--poll-interval', '10'
    ]);
    expect(code3).toBe(1);
    expect(JSON.parse(stdoutData).code).toBe('ATTESTATION_TIMEOUT');

    stdoutData = '';
    // Direct generic error (e.g. invalid URL)
    const code4 = await runVerifyCommand([
      VALID_HASH_1,
      '--base-url', 'http://127.0.0.1:1', // invalid port -> connection refused
      '--max-retries', '1',
      '--poll-interval', '1'
    ]);
    expect(code4).toBe(1);
    expect(JSON.parse(stdoutData).code).toBe('ATTESTATION_TIMEOUT');

    writeStdoutSpy.mockRestore();
    writeStderrSpy.mockRestore();
  });
});

describe('anchor-cctp verify argument and config handling', () => {
  const HASH = '0x' + 'ab'.repeat(32);

  test('--help prints usage to stderr, exits 0, no stdout', async () => {
    const { stdout, stderr, code } = await runCli(['verify', '--help']);
    expect(code).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('anchor-cctp verify');
    expect(stderr).toContain('--source-domain');
  });

  test('unknown option -> UNKNOWN_OPTION', async () => {
    const { stdout, code } = await runCli(['verify', HASH, '--bogus']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNKNOWN_OPTION');
  });

  test('--source-domain without a value -> MISSING_OPTION_VALUE', async () => {
    const { stdout, code } = await runCli(['verify', HASH, '--source-domain']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('MISSING_OPTION_VALUE');
  });

  test('second positional -> UNEXPECTED_ARGUMENT', async () => {
    const { stdout, code } = await runCli(['verify', HASH, HASH]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNEXPECTED_ARGUMENT');
  });

  test('without an attestation base URL prints a JSON config error on stdout, fast and offline', async () => {
    const started = Date.now();
    const { stdout, code } = await runCli(['verify', HASH], { CIRCLE_ATTESTATION_BASE_URL: '' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o).toHaveProperty('code');
    expect(o.code).not.toBe('INTERNAL_ERROR');
    expect(o.error).toContain('attestationBaseUrl');
    expect(o).toHaveProperty('remediation');
  });

  test('--help shows the required positional as <txHash>', async () => {
    const { stderr } = await runCli(['verify', '--help']);
    expect(stderr).toContain('verify <txHash>');
  });
});

describe('anchor-cctp verify non-EVM sources', () => {
  const irisFixture = (name: string): { response: unknown; sig: string } => {
    const raw = JSON.parse(
      readFileSync(join(__dirname, '../../core/test/fixtures/iris/', name), 'utf8')
    ) as { response: unknown; _recorded: { request: string } };
    const sig = /transactionHash=(.+)$/.exec(raw._recorded.request)?.[1] ?? '';
    return { response: raw.response, sig };
  };
  const solana = irisFixture('messages-solana-to-stellar.json');
  const sui = irisFixture('messages-sui.json');
  const degraded = irisFixture('messages-solana-fast-degraded.json');
  const FAST_SIG = '1'.repeat(64);
  const fastResponse = (() => {
    const copy = JSON.parse(JSON.stringify(solana.response)) as { messages: [{ message: string }] };
    const m = copy.messages[0].message;
    // finalityThresholdExecuted is the big-endian uint32 at byte 144; set it to 1000 (0x3e8)
    const at = 2 + 144 * 2;
    copy.messages[0].message = m.slice(0, at) + '000003e8' + m.slice(at + 8);
    return copy;
  })();
  const paths: string[] = [];
  let server: Server;
  let base: string;

  beforeAll((done) => {
    server = createServer((req, res) => {
      const url = req.url ?? '';
      paths.push(url);
      const body = url.includes(FAST_SIG) ? fastResponse : url.includes(degraded.sig) ? degraded.response : url.startsWith('/v2/messages/5?') ? solana.response : url.startsWith('/v2/messages/8?') ? sui.response : null;
      res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body ?? { status: 'pending' }));
    });
    server.listen(0, () => {
      const addr = server.address();
      if (typeof addr === 'object' && addr !== null) base = `http://127.0.0.1:${String(addr.port)}`;
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  async function run(args: string[]): Promise<{ code: number; out: string }> {
    let out = '';
    const so = jest.spyOn(process.stdout, 'write').mockImplementation((s) => {
      out += String(s);
      return true;
    });
    const se = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const code = await runVerifyCommand([...args, '--base-url', base, '--max-retries', '1', '--poll-interval', '10']);
      return { code, out };
    } finally {
      so.mockRestore();
      se.mockRestore();
    }
  }

  test('verify accepts a Solana signature and prints finality fee and hook', async () => {
    paths.length = 0;
    const { code, out } = await run([solana.sig, '--source-domain', '5']);
    expect(code).toBe(0);
    expect(paths).toEqual([`/v2/messages/5?transactionHash=${solana.sig}`]);
    const o = JSON.parse(out);
    expect(o.txHash).toBe(solana.sig);
    expect(o.sourceDomain).toBe(5);
    expect(o.destinationDomain).toBe(27);
    expect(o.finality).toEqual({ requested: 2000, executed: 2000, mode: 'standard' });
    expect(o.fee).toEqual({ max: '0', executed: '0' });
    expect(o.hook.forwardRecipient).toBe('GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD');
    expect(o.delayReason).toBeNull();
  });

  test('verify reports a fast request executed as standard with the delay reason', async () => {
    const { code, out } = await run([degraded.sig, '--source-domain', '5']);
    expect(code).toBe(0);
    const o = JSON.parse(out);
    expect(o.finality).toEqual({ requested: 1000, executed: 2000, mode: 'standard' });
    expect(o.delayReason).toBe('insufficient_fee');
    expect(o.fee.max).toMatch(/^\d+$/);
  });

  test('verify reports the destination domain from the attested message', async () => {
    const { code, out } = await run([degraded.sig, '--source-domain', '5']);
    expect(code).toBe(0);
    expect(JSON.parse(out).destinationDomain).toBe(0);
  });

  test('verify labels executed finality of 1000 as fast', async () => {
    const { code, out } = await run([FAST_SIG, '--source-domain', '5']);
    expect(code).toBe(0);
    expect(JSON.parse(out).finality.mode).toBe('fast');
  });

  test('verify rejects an EVM hash for a Solana source without contacting Iris', async () => {
    paths.length = 0;
    const { code, out } = await run(['0x' + 'ab'.repeat(32), '--source-domain', '5']);
    expect(code).toBe(1);
    const o = JSON.parse(out);
    expect(o.code).toBe('INVALID_HASH');
    expect(o.remediation).toEqual(expect.stringContaining('base58'));
    expect(paths).toEqual([]);
  });

  test('verify accepts a Sui digest with --source-domain 8', async () => {
    paths.length = 0;
    const { code, out } = await run([sui.sig, '--source-domain', '8']);
    expect(code).toBe(0);
    expect(paths).toEqual([`/v2/messages/8?transactionHash=${sui.sig}`]);
    expect(JSON.parse(out).txHash).toBe(sui.sig);
  });
});
