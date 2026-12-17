import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Account, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal } from '@stellar/stellar-sdk';
import { IdempotencyConflictError, resolveOutboundContracts, type SendParams, type SendResult } from '@anchor-cctp/core-sdk';
import { createServer } from 'node:http';
import { assertExpectedSendTx, defaultDeps, runSendCommand, type SendCommandDeps } from '../src/commands/send.js';
import { runCli } from './helpers.js';

const RECIPIENT = '0x000000000000000000000000000000000000dEaD';
const SECRET = Keypair.random().secret();
const BASE = ['--amount', '1.5', '--to-domain', '6', '--recipient', RECIPIENT, '--idempotency-key', 'k1'];


const TESTNET = resolveOutboundContracts('testnet');
function buildTx(o: { source: string; contract?: string; fn?: string; fee?: string }): ReturnType<TransactionBuilder['build']> {
  const op = new Contract(o.contract ?? TESTNET.tokenMessengerMinterV2).call(o.fn ?? 'deposit_for_burn', nativeToScVal(1, { type: 'u32' }));
  return new TransactionBuilder(new Account(o.source, '1'), { fee: o.fee ?? '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(op)
    .setTimeout(30)
    .build();
}

function result(over: Partial<SendResult> = {}): SendResult {
  return {
    idempotencyKey: 'k1',
    status: 'attested',
    burnTxHash: 'ab'.repeat(32),
    cctpAmount: 1_500_000n,
    dustStroops: 0n,
    maxFee: 10_000n,
    destinationDomain: 6,
    message: '0x01',
    attestation: '0x02',
    ...over,
  };
}

function fakes() {
  const calls: SendParams[] = [];
  const sendFn = jest.fn((p: SendParams) => {
    calls.push(p);
    return Promise.resolve(result());
  });
  const feeFn = jest.fn(() => Promise.resolve({ minimumFeeBps: 1.3, finalityThreshold: 2000 }));
  const deps = {
    send: sendFn,
    fetchTransferFee: feeFn,
    createTransport: jest.fn(() => ({}) as never),
    createEvmClients: jest.fn(),
  } as unknown as SendCommandDeps;
  return { deps, sendFn, feeFn, calls };
}

describe('send command (in-process)', () => {
  let out: string;
  let err: string;
  const savedEnv = { ...process.env };
  beforeEach(() => {
    out = '';
    err = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => ((out += String(c)), true));
    jest.spyOn(process.stderr, 'write').mockImplementation((c) => ((err += String(c)), true));
    process.env.ANCHOR_CCTP_SENDER_SECRET = SECRET;
    delete process.env.ANCHOR_CCTP_EVM_MINTER_KEY;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...savedEnv };
  });
  const store = () => ['--store', join(mkdtempSync(join(tmpdir(), 'send-')), 'o.json')];

  test('send prints SendResult JSON on stdout', async () => {
    const { deps, calls } = fakes();
    const code = await runSendCommand([...BASE, '--max-fee', '0.01', '--memo', 'hi', ...store()], deps);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({
      idempotencyKey: 'k1',
      status: 'attested',
      burnTxHash: 'ab'.repeat(32),
      cctpAmount: '1500000',
      dustStroops: '0',
      maxFee: '10000',
      destinationDomain: 6,
      message: '0x01',
      attestation: '0x02',
    });
    expect(err).toContain('[INFO]');
    expect(err).not.toContain(SECRET);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.amountStroops).toBe(15_000_000n);
    expect(calls[0]?.destinationDomain).toBe(6);
    expect(calls[0]?.maxFee).toBe(10_000n);
    expect(calls[0]?.sourceAccount).toBe(Keypair.fromSecret(SECRET).publicKey());
    expect(calls[0]?.hookData?.length).toBeGreaterThan(0);
  });

  test('the signer signs the transaction XDR with the env key', async () => {
    const { deps, calls } = fakes();
    await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps);
    const kp = Keypair.fromSecret(SECRET);
    const tx = buildTx({ source: kp.publicKey() });
    const first = calls[0];
    if (!first) throw new Error('send was not called');
    const signed = await first.signer(tx.toXDR());
    expect(TransactionBuilder.fromXDR(signed, Networks.TESTNET).signatures).toHaveLength(1);
  });

  test('fee buffer, anchor tx id and route id are honoured', async () => {
    const { deps, calls } = fakes();
    const code = await runSendCommand(
      [...BASE, '--fee-buffer-bps', '2', '--anchor-tx-id', 'tx1', '--route-id', 'r-1', '--dry-run'],
      deps
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(0);
    // ceil(1_500_000 * 3.3 / 10000) = 495
    expect(JSON.parse(out).maxFee).toBe('495');
  });

  test('missing sender secret is reported in-process', async () => {
    delete process.env.ANCHOR_CCTP_SENDER_SECRET;
    const { deps } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01'], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_SENDER_SECRET');
  });

  test('send omits hookData without metadata flags', async () => {
    const { deps, calls } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(0);
    expect(calls[0]?.hookData).toBeUndefined();
  });

  test('dry-run never calls send and needs no secret', async () => {
    delete process.env.ANCHOR_CCTP_SENDER_SECRET;
    const { deps, sendFn } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--dry-run'], deps)).toBe(0);
    expect(sendFn).not.toHaveBeenCalled();
    expect(deps.createTransport).not.toHaveBeenCalled();
    const o = JSON.parse(out);
    expect(o.dryRun).toBe(true);
    expect(o.cctpAmount).toBe('1500000');
    expect(o.maxFee).toBe('10000');
    expect(o.mintRecipient).toBe('0x' + '00'.repeat(12) + '0'.repeat(0) + RECIPIENT.slice(2).toLowerCase().padStart(40, '0'));
    expect(o.hookData).toBe('0x');
  });

  test('maxFee falls back to the fee API plus buffer', async () => {
    const { deps, feeFn, calls } = fakes();
    expect(await runSendCommand([...BASE, ...store()], deps)).toBe(0);
    expect(feeFn).toHaveBeenCalledWith(27, 6, expect.objectContaining({ mode: 'standard' }));
    // ceil(1_500_000 * (1.3 + 1) / 10000) = 345
    expect(calls[0]?.maxFee).toBe(345n);
  });

  test('a typed core error maps to its code', async () => {
    const { deps, sendFn } = fakes();
    sendFn.mockRejectedValueOnce(new IdempotencyConflictError('k1'));
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(1);
    const o = JSON.parse(out);
    expect(o.code).toBe(new IdempotencyConflictError('k1').code);
    expect(o.remediation).toEqual(expect.any(String));
    expect(err).toContain('[ERROR]');
  });

  test('an unexpected error goes to the fatal reporter', async () => {
    const { deps, sendFn } = fakes();
    sendFn.mockRejectedValueOnce(new Error('boom'));
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('INTERNAL_ERROR');
  });

  test.each([
    ['0', 'INVALID_AMOUNT'],
    ['-1', 'INVALID_AMOUNT'],
    ['abc', 'INVALID_AMOUNT'],
  ])('amount %s is rejected', async (amt, code) => {
    const { deps } = fakes();
    const args = [...BASE];
    args[1] = amt;
    expect(await runSendCommand(args, deps)).toBe(1);
    expect(JSON.parse(out).code).toBe(code);
  });

  test('invalid max-fee, buffer, domain, key, urls and network are rejected', async () => {
    const cases: [string[], string][] = [
      [['--max-fee', 'x'], 'INVALID_AMOUNT'],
      [['--fee-buffer-bps', 'x'], 'INVALID_OPTION_VALUE'],
      [['--to-domain', 'x'], 'INVALID_DOMAIN'],
      [['--idempotency-key', ''], 'MISSING_IDEMPOTENCY_KEY'],
      [['--soroban-rpc-url', 'http://evil.example'], 'INVALID_CONFIG'],
      [['--base-url', 'http://evil.example'], 'INVALID_CONFIG'],
      [['--network', 'devnet'], 'INVALID_OPTION_VALUE'],
    ];
    for (const [extra, code] of cases) {
      out = '';
      const { deps } = fakes();
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...extra], deps)).toBe(1);
      expect(JSON.parse(out).code).toBe(code);
    }
  });

  test('missing required flags are reported', async () => {
    const { deps } = fakes();
    expect(await runSendCommand(['--to-domain', '6', '--recipient', RECIPIENT, '--idempotency-key', 'k'], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_ARGUMENT');
    out = '';
    expect(await runSendCommand(['--amount', '1', '--to-domain', '6', '--idempotency-key', 'k'], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_ARGUMENT');
    out = '';
    expect(await runSendCommand(['--amount', '1', '--recipient', RECIPIENT, '--idempotency-key', 'k'], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_ARGUMENT');
  });

  test('mainnet needs a soroban rpc url', async () => {
    delete process.env.SOROBAN_RPC_URL;
    const { deps } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--network', 'mainnet', ...store()], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_SOROBAN_RPC_URL');
  });

  test('a malformed sender secret is rejected without echo', async () => {
    process.env.ANCHOR_CCTP_SENDER_SECRET = 'not-a-secret-value';
    const { deps } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('INVALID_SENDER_SECRET');
    expect(out + err).not.toContain('not-a-secret-value');
  });

  test('--mint requires an rpc url and the evm key', async () => {
    const { deps } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--mint', ...store()], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_RPC_URL');
    out = '';
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--mint', '--rpc-url', 'https://rpc.example', ...store()], deps)).toBe(1);
    expect(JSON.parse(out).code).toBe('MISSING_EVM_MINTER_KEY');
  });

  test('--mint passes a destination minter built from injected clients', async () => {
    process.env.ANCHOR_CCTP_EVM_MINTER_KEY = '0x' + '11'.repeat(32);
    const { deps, calls } = fakes();
    (deps.createEvmClients as jest.Mock).mockResolvedValue({
      walletClient: { writeContract: jest.fn() },
      publicClient: { simulateContract: jest.fn(), waitForTransactionReceipt: jest.fn() },
      chainId: 84532,
    });
    const code = await runSendCommand(
      [...BASE, '--max-fee', '0.01', '--mint', '--rpc-url', 'https://rpc.example', ...store()],
      deps
    );
    expect(code).toBe(0);
    expect(calls[0]?.destinationMinter).toBeDefined();
    expect(err).not.toContain('11'.repeat(32));
  });

  test('flag-borne secrets are refused in-process', async () => {
    const { deps, sendFn } = fakes();
    for (const a of [['--secret', 'x'], ['--private-key=0xabc'], ['--minter-key', 'y']]) {
      out = '';
      expect(await runSendCommand([...BASE, ...a], deps)).toBe(1);
      expect(JSON.parse(out).code).toBe('SECRET_FLAG_REFUSED');
    }
    expect(sendFn).not.toHaveBeenCalled();
  });

  test('--help prints usage and returns 0', async () => {
    expect(await runSendCommand(['--help'], fakes().deps)).toBe(0);
    expect(out).toBe('');
  });
  describe('signer refuses unexpected transactions', () => {
    const kp = Keypair.fromSecret(SECRET);
    const signerOf = async (extra: string[] = []) => {
      const { deps, calls } = fakes();
      await runSendCommand([...BASE, '--max-fee', '0.01', ...extra, ...store()], deps);
      const first = calls[0];
      if (!first) throw new Error('send was not called');
      return first.signer;
    };
    const other = Keypair.random().publicKey();
    test.each([
      ['a foreign contract', { source: kp.publicKey(), contract: TESTNET.messageTransmitterV2 }],
      ['a wrong function', { source: kp.publicKey(), fn: 'transfer' }],
      ['a different source', { source: other }],
      ['a fee over the cap', { source: kp.publicKey(), fee: '100000001' }],
    ])('refuses %s', async (_n, o) => {
      const signer = await signerOf();
      await expect(signer(buildTx(o).toXDR())).rejects.toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    });
    test('accepts approve on the USDC SAC and a fee at the cap', async () => {
      const signer = await signerOf();
      const xdr = buildTx({ source: kp.publicKey(), contract: TESTNET.usdcSac, fn: 'approve', fee: '100000000' }).toXDR();
      expect(TransactionBuilder.fromXDR(await signer(xdr), Networks.TESTNET).signatures).toHaveLength(1);
    });
    test('--max-xlm-fee lowers the cap', async () => {
      const signer = await signerOf(['--max-xlm-fee', '0.001']);
      await expect(signer(buildTx({ source: kp.publicKey() }).toXDR())).rejects.toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    });
    test('invalid --max-xlm-fee is INVALID_OPTION_VALUE', async () => {
      const { deps } = fakes();
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--max-xlm-fee', 'abc'], deps)).toBe(1);
      expect(JSON.parse(out).code).toBe('INVALID_OPTION_VALUE');
    });
    test('command reports UNEXPECTED_TRANSACTION without the XDR', async () => {
      const { deps } = fakes();
      const bad = buildTx({ source: other }).toXDR();
      (deps.send as jest.Mock).mockImplementationOnce((p: SendParams) => p.signer(bad).then(() => result()));
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(1);
      const o = JSON.parse(out);
      expect(o.code).toBe('UNEXPECTED_TRANSACTION');
      expect(o.remediation).toContain('trusted Soroban RPC');
      expect(out + err).not.toContain(bad);
    });
  });

  describe('URL redaction', () => {
    const KEYED = 'https://base-sepolia.g.alchemy.com/v2/SECRETKEY123';
    test('an insecure --rpc-url is rejected without echoing the key', async () => {
      const { deps } = fakes();
      const bad = KEYED.replace('https', 'http');
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--dry-run', '--rpc-url', bad], deps)).toBe(1);
      expect(JSON.parse(out).code).toBe('INVALID_CONFIG');
      expect(out + err).not.toContain('SECRETKEY123');
      expect(out).toContain('http://base-sepolia.g.alchemy.com');
    });
    test('an error from send containing the URL is redacted', async () => {
      const { deps } = fakes();
      (deps.send as jest.Mock).mockRejectedValueOnce(new Error(`connect failed: ${KEYED}`));
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(1);
      expect(out + err).not.toContain('SECRETKEY123');
    });
    test('a typed core error containing the URL is redacted', async () => {
      const { deps } = fakes();
      (deps.send as jest.Mock).mockRejectedValueOnce(new IdempotencyConflictError(`k1 via ${KEYED}`));
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(1);
      expect(out + err).not.toContain('SECRETKEY123');
    });
  });

  describe('assertExpectedSendTx', () => {
    const kp = Keypair.random();
    const opts = { passphrase: Networks.TESTNET, source: kp.publicKey(), contracts: TESTNET, maxFeeStroops: 100_000_000n };
    test('passes for a planned burn', () => {
      expect(() => { assertExpectedSendTx(buildTx({ source: kp.publicKey() }).toXDR(), opts); }).not.toThrow();
    });
    test('rejects a non-invokeHostFunction operation', () => {
      const tx = new TransactionBuilder(new Account(kp.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.bumpSequence({ bumpTo: '10' }))
        .setTimeout(30)
        .build();
      expect(() => { assertExpectedSendTx(tx.toXDR(), opts); }).toThrow(/UNEXPECTED|unexpected/i);
    });
    test('rejects a fee-bump transaction', () => {
      const inner = buildTx({ source: kp.publicKey() });
      inner.sign(kp);
      const fb = TransactionBuilder.buildFeeBumpTransaction(kp, '200000', inner, Networks.TESTNET);
      expect(() => { assertExpectedSendTx(fb.toXDR(), opts); }).toThrow(/fee-bump/i);
    });
  });
});

describe('send command (spawned binary)', () => {
  test('send refuses a secret passed as a flag', async () => {
    const { stdout, stderr, code } = await runCli(['send', ...BASE, '--sender-secret', SECRET]);
    expect(code).not.toBe(0);
    expect(JSON.parse(stdout).code).toBe('SECRET_FLAG_REFUSED');
    expect(stdout).not.toContain(SECRET);
    expect(stderr).not.toContain(SECRET);
  });

  test('send refuses a bare seed value under any flag', async () => {
    const { stdout, stderr, code } = await runCli(['send', ...BASE, '--memo', SECRET]);
    expect(code).not.toBe(0);
    expect(JSON.parse(stdout).code).toBe('SECRET_FLAG_REFUSED');
    expect(stdout + stderr).not.toContain(SECRET);
  });

  test('missing ANCHOR_CCTP_SENDER_SECRET is reported', async () => {
    const { stdout, stderr, code } = await runCli(['send', ...BASE, '--max-fee', '0.01'], { ANCHOR_CCTP_SENDER_SECRET: '' });
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('MISSING_SENDER_SECRET');
    expect(stderr).toContain('[ERROR]');
  });

  test('--mint without the key is reported', async () => {
    const { stdout, code } = await runCli(
      ['send', ...BASE, '--max-fee', '0.01', '--mint', '--rpc-url', 'https://rpc.example'],
      { ANCHOR_CCTP_SENDER_SECRET: SECRET, ANCHOR_CCTP_EVM_MINTER_KEY: '' }
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('MISSING_EVM_MINTER_KEY');
  });

  test('bad amount is reported', async () => {
    const args = [...BASE];
    args[1] = 'abc';
    const { stdout, code } = await runCli(['send', ...args]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).code).toBe('INVALID_AMOUNT');
  });
});

describe('send default deps', () => {
  test('createTransport builds a Soroban transport without network access', () => {
    const t = defaultDeps.createTransport('https://soroban-testnet.stellar.org', 'Test SDF Network ; September 2015');
    expect(typeof t.simulateTransaction).toBe('function');
  });

  test('createEvmClients reads the chain id from the RPC', async () => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += String(d)));
      req.on('end', () => {
        const id = (JSON.parse(body) as { id: number }).id;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result: '0x14a34' }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    try {
      const c = await defaultDeps.createEvmClients(`http://127.0.0.1:${String(port)}`, '0x' + '11'.repeat(32));
      expect(c.chainId).toBe(84532);
    } finally {
      server.close();
    }
  });

});
