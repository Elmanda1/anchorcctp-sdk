import { runCli } from './helpers.js';
import { runHookCommand } from '../src/commands/hook.js';

const G = 'GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD';

describe('anchor-cctp hook', () => {
  test('hook decode prints metadata as JSON', async () => {
    const { stdout, code } = await runCli(['hook', 'decode', '0x414354500103000464656d6f']);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).metadata.routeId).toBe('demo');
  });

  test('encode --route-id demo yields the hand-computed hookData', async () => {
    const { stdout, code } = await runCli(['hook', 'encode', '--route-id', 'demo']);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ hookData: '0x414354500103000464656d6f' });
  });

  test('round trips recipient, text memo and anchor tx id', async () => {
    const enc = await runCli(['hook', 'encode', '--forward-recipient', G, '--memo', 'hi', '--anchor-tx-id', 'tx-1']);
    expect(enc.code).toBe(0);
    const { hookData } = JSON.parse(enc.stdout) as { hookData: string };
    const dec = await runCli(['hook', 'decode', hookData]);
    expect(dec.code).toBe(0);
    const out = JSON.parse(dec.stdout);
    expect(out.forwardRecipient).toBe(G);
    expect(out.metadata.memo).toEqual({ type: 'text', value: 'hi' });
    expect(out.metadata.anchorTransactionId).toBe('tx-1');
  });

  test('max u64 memo id round-trips as a decimal string', async () => {
    const enc = await runCli(['hook', 'encode', '--memo-id', '18446744073709551615']);
    const dec = await runCli(['hook', 'decode', JSON.parse(enc.stdout).hookData]);
    expect(JSON.parse(dec.stdout).metadata.memo).toEqual({ type: 'id', value: '18446744073709551615' });
  });

  test('hash memo and opaque render as 0x hex', async () => {
    const hash = 'ab'.repeat(32);
    const enc = await runCli(['hook', 'encode', '--memo-hash', hash, '--opaque', '0xdead']);
    const dec = await runCli(['hook', 'decode', JSON.parse(enc.stdout).hookData]);
    const out = JSON.parse(dec.stdout);
    expect(out.metadata.memo).toEqual({ type: 'hash', value: '0x' + hash });
    expect(out.metadata.opaque).toBe('0xdead');
    expect(out.unknownEntries).toEqual([]);
  });

  test('rejects more than one memo flag', async () => {
    const { stdout, code } = await runCli(['hook', 'encode', '--memo', 'a', '--memo-id', '1']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('INVALID_ARGS');
  });

  test('rejects non-decimal memo id', async () => {
    const { stdout, code } = await runCli(['hook', 'encode', '--memo-id', '1x']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('INVALID_ARGS');
  });

  test('surfaces core INVALID_HOOK_DATA for bad route id', async () => {
    const { stdout, code } = await runCli(['hook', 'encode', '--route-id', 'Demo']);
    expect(code).toBe(1);
    const out = JSON.parse(stdout);
    expect(out.code).toBe('INVALID_HOOK_DATA');
    expect(out.remediation).toContain('routeId');
  });

  test('decode of malformed hex gives INVALID_HOOK_DATA', async () => {
    const { stdout, code } = await runCli(['hook', 'decode', '0xzz']);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('INVALID_HOOK_DATA');
  });

  test.each([[['hook']], [['hook', 'bogus']], [['hook', 'decode']]])('bad subcommand %j errors', async (argv) => {
    const { stdout, code } = await runCli(argv);
    expect(code).toBe(1);
    const out = JSON.parse(stdout);
    expect(out.code).toBe('INVALID_ARGS');
    expect(out.remediation).toContain('hook encode|decode');
  });
});

// In-process twins so coverage sees the command.
describe('anchor-cctp hook (in-process)', () => {
  let out: string;
  beforeEach(() => {
    out = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true));
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => jest.restoreAllMocks());

  test('encode then decode round trips every field', async () => {
    expect(
      await runHookCommand(['encode', '--forward-recipient', G, '--memo-hash', 'ab'.repeat(32), '--anchor-tx-id', 't', '--route-id', 'r-1', '--opaque', 'dead'])
    ).toBe(0);
    const { hookData } = JSON.parse(out) as { hookData: string };
    out = '';
    expect(await runHookCommand(['decode', hookData])).toBe(0);
    const d = JSON.parse(out);
    expect(d.forwardRecipient).toBe(G);
    expect(d.metadata).toEqual({ memo: { type: 'hash', value: '0x' + 'ab'.repeat(32) }, anchorTransactionId: 't', routeId: 'r-1', opaque: '0xdead' });
    expect(d.raw).toBe(hookData);
  });

  test('memo id and text', async () => {
    await runHookCommand(['encode', '--memo-id', '7']);
    const id = JSON.parse(out).hookData as string;
    out = '';
    await runHookCommand(['decode', id]);
    expect(JSON.parse(out).metadata.memo).toEqual({ type: 'id', value: '7' });
  });

  test('decode of recipient-only data omits metadata', async () => {
    await runHookCommand(['encode', '--forward-recipient', G]);
    const hd = JSON.parse(out).hookData as string;
    out = '';
    await runHookCommand(['decode', hd]);
    expect(JSON.parse(out).metadata).toBeUndefined();
  });

  test.each([
    [['encode', '--memo', 'a', '--memo-hash', 'ab']],
    [['encode', '--memo-id', '-1']],
    [['encode', '--opaque', 'xyz']],
    [['encode', '--opaque', 'abc']],
    [['encode', '--memo-hash', 'zz']],
    [[]],
    [['nope']],
    [['decode']],
  ])('args error %j', async (argv) => {
    expect(await runHookCommand(argv)).toBe(1);
    expect(JSON.parse(out).code).toBe('INVALID_ARGS');
  });

  test('core errors surface with their code', async () => {
    expect(await runHookCommand(['encode', '--route-id', 'Demo'])).toBe(1);
    expect(JSON.parse(out).code).toBe('INVALID_HOOK_DATA');
    out = '';
    expect(await runHookCommand(['decode', '0xzz'])).toBe(1);
    expect(JSON.parse(out).code).toBe('INVALID_HOOK_DATA');
  });

  test.each([[['--help']], [['encode', '--help']], [['decode', '-h']], [['encode', '--bogus']]])('help/options %j', async (argv) => {
    const code = await runHookCommand(argv);
    expect(code).toBe(argv.includes('--bogus') ? 1 : 0);
  });

  test('rethrows unexpected errors', async () => {
    jest.spyOn(Buffer, 'from').mockImplementation(() => {
      throw new TypeError('boom');
    });
    await expect(runHookCommand(['encode', '--opaque', 'aa'])).rejects.toThrow('boom');
  });
});
