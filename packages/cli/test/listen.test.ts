import { runCli } from './helpers.js';
import { runListenCommand } from '../src/commands/listen.js';
import { createServer } from 'node:http';

describe('anchor-cctp listen', () => {
  const validAddress = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

  test('listen fails when address is missing via CLI', async () => {
    const { stdout, code } = await runCli(['listen']);
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout);
    expect(parsed.error).toBeDefined();
    expect(parsed.code).toBe('MISSING_ARGUMENT');
    expect(parsed.remediation).toBeDefined();
  });

  test('listen outputs NDJSON events stream for a valid address via CLI', async () => {
    const { stdout, code } = await runCli([
      'listen',
      validAddress,
      '--limit', '2',
      '--simulate',
      '--rate-limit', '10'
    ]);
    expect(code).toBe(0);
    const lines = stdout.trim().split('\n').filter((l) => l.trim().length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(2);

    const event1 = JSON.parse(lines[0] ?? '');
    expect(event1.event).toBe('inbound_burn_detected');
    expect(event1.sourceChain).toBeDefined();
    expect(event1.sourceDomain).toBeDefined();
    expect(event1.amount).toBeDefined();

    const event2 = JSON.parse(lines[1] ?? '');
    expect(event2.event).toBe('settled');
    expect(event2.destination).toBe(validAddress);
    expect(event2.txHash).toBeDefined();
  });

  test('live mode polls Horizon endpoint and exits 0 with --limit 1', async () => {
    const server = createServer((req, res) => {
      if (req.url?.includes(`/accounts/${validAddress}/effects`)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ _embedded: { records: [{ type: 'payment' }] } }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({}));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;

    let stdoutData = '';
    const writeStdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((str) => {
      stdoutData += String(str);
      return true;
    });
    const writeStderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    try {
      const code = await runListenCommand([
        validAddress,
        '--limit', '1',
        '--horizon-url', `http://127.0.0.1:${String(port)}`,
      ]);

      expect(code).toBe(0);
      const lines = stdoutData.trim().split('\n').filter((l) => l.trim().length > 0);
      expect(lines).toHaveLength(1);
      const event = JSON.parse(lines[0] ?? '');
      expect(event.event).toBe('horizon_effect');
      expect(event.type).toBe('payment');
      expect(event.account).toBe(validAddress);
    } finally {
      writeStdoutSpy.mockRestore();
      writeStderrSpy.mockRestore();
      await new Promise<void>((resolve) => server.close(() => { resolve(); }));
    }
  }, 15000);

  test('listen rejects NaN limit', async () => {
    const { stdout, code } = await runCli([
      'listen', validAddress, '--limit', 'abc'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_ARGUMENT');
  });

  test('listen rejects NaN poll-interval', async () => {
    const { stdout, code } = await runCli([
      'listen', validAddress, '--poll-interval', 'abc'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_ARGUMENT');
  });

  test('listen rejects NaN rate-limit', async () => {
    const { stdout, code } = await runCli([
      'listen', validAddress, '--rate-limit', 'abc'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_ARGUMENT');
  });

  test.each([
    ['--limit', '-5'], ['--limit', '0'], ['--limit', '1.5'],
    ['--poll-interval', '0'], ['--poll-interval', '-1'], ['--rate-limit', '0'], ['--rate-limit', '2.5'],
  ])('listen rejects %s %s as a non-positive-integer', async (flag, value) => {
    const { stdout, stderr, code } = await runCli(['listen', validAddress, flag, value, '--simulate']);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_ARGUMENT');
    expect(o.error).toContain(flag);
    expect(o.remediation).toContain(flag);
    expect(o.remediation).toContain('positive integer');
    expect(stderr).toContain('[ERROR]');
  });

  test('listen rejects non-localhost http horizon-url', async () => {
    const { stdout, code } = await runCli([
      'listen', validAddress, '--horizon-url', 'http://evil.example.com'
    ]);
    expect(code).toBe(1);
    const o = JSON.parse(stdout);
    expect(o.code).toBe('INVALID_CONFIG');
  });

  test('listen rejects an insecure horizon-url without echoing it', async () => {
    const { stdout, stderr, code } = await runCli([
      'listen', validAddress, '--horizon-url', 'http://horizon.example.com/key/SECRETKEY123'
    ]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('INVALID_CONFIG');
    expect(stdout + stderr).not.toContain('SECRETKEY123');
    expect(stdout + stderr).not.toContain('horizon.example.com');
  });

  test('listen allows http localhost horizon-url', async () => {
    const { stdout, code } = await runCli([
      'listen', validAddress, '--simulate', '--horizon-url', 'http://127.0.0.1:8080'
    ]);
    expect(code).toBe(0);
    const lines = stdout.trim().split('\n').filter((l) => l.trim().length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(1);
  });

  test('listen simulate marks sentinel txHash + simulate:true', async () => {
    const { stdout, code } = await runCli([
      'listen', validAddress, '--simulate', '--limit', '2'
    ]);
    expect(code).toBe(0);
    const lines = stdout.trim().split('\n').filter((l) => l.trim().length > 0);
    const event2 = JSON.parse(lines[1] ?? '');
    expect(event2.txHash).toMatch(/^0xSIM[0-9a-f]{59}$/);
    expect(event2.simulate).toBe(true);
    expect(event2.amount).toBe('100.0000000');
  });

  test('runListenCommand direct function execution and address validation', async () => {
    let stdoutData = '';
    const writeStdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((str) => {
      stdoutData += String(str);
      return true;
    });
    const writeStderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    // Direct missing address
    const code1 = await runListenCommand([]);
    expect(code1).toBe(1);
    expect(JSON.parse(stdoutData).code).toBe('MISSING_ARGUMENT');

    stdoutData = '';
    // Direct invalid address
    const code2 = await runListenCommand(['invalid_addr']);
    expect(code2).toBe(1);
    expect(JSON.parse(stdoutData).code).toBe('INVALID_ADDRESS');

    stdoutData = '';
    // Direct simulate stream with rate-limit and poll-interval
    const code3 = await runListenCommand([
      '--address', validAddress,
      '--simulate',
      '--limit', '2',
      '--poll-interval', '10',
      '--rate-limit', '50'
    ]);
    expect(code3).toBe(0);
    const lines = stdoutData.trim().split('\n');
    expect(lines.length).toBe(2);

    stdoutData = '';
    // Deliberate change (KB-6): --limit 0 is no longer accepted; --limit must be a positive integer.
    const code4 = await runListenCommand([
      '--address', validAddress,
      '--limit', '0'
    ]);
    expect(code4).toBe(1);

    // Direct non-simulate live loop with limit 1
    const code5 = await runListenCommand([
      '--address', validAddress,
      '--limit', '1',
      '--poll-interval', '10'
    ]);
    expect(code5).toBe(0);

    writeStdoutSpy.mockRestore();
    writeStderrSpy.mockRestore();
  });
});

describe('anchor-cctp listen argument handling', () => {
  test('--help prints usage to stderr, exits 0, no stdout', async () => {
    const { stdout, stderr, code } = await runCli(['listen', '--help']);
    expect(code).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('anchor-cctp listen');
  });

  test('unknown option -> UNKNOWN_OPTION', async () => {
    const { stdout, code } = await runCli(['listen', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', '--bogus']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNKNOWN_OPTION');
  });

  test('extra positional -> UNEXPECTED_ARGUMENT', async () => {
    const { stdout, code } = await runCli(['listen', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', 'a', 'b']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('UNEXPECTED_ARGUMENT');
  });

  test('--limit without a value -> MISSING_OPTION_VALUE', async () => {
    const { stdout, code } = await runCli(['listen', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', '--limit']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('MISSING_OPTION_VALUE');
  });

  test('--help shows the required positional as <address>', async () => {
    const { stderr } = await runCli(['listen', '--help']);
    expect(stderr).toContain('listen <address>');
  });
});
