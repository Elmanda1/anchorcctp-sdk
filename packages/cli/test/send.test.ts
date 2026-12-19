import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Account, Address, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  IdempotencyConflictError,
  buildApproveXdr,
  buildDepositForBurnXdr,
  encodeHookData,
  planSend,
  resolveOutboundContracts,
  type SendParams,
  type SendResult,
} from '@anchor-cctp/core-sdk';
import { createServer } from 'node:http';
import { assertExpectedSendTx, defaultDeps, runSendCommand, type ExpectedSendTx, type SendCommandDeps } from '../src/commands/send.js';
import { runCli } from './helpers.js';

const RECIPIENT = '0x000000000000000000000000000000000000dEaD';
const SECRET = Keypair.random().secret();
const BASE = ['--amount', '1.5', '--to-domain', '6', '--recipient', RECIPIENT, '--idempotency-key', 'k1'];


const TESTNET = resolveOutboundContracts('testnet');
const PASSPHRASE = Networks.TESTNET;
const SENDER = Keypair.fromSecret(SECRET).publicKey();
const HOOK = Buffer.from('aabbcc', 'hex');

function planFor(over: { hookData?: Buffer; maxFee?: bigint; amountStroops?: bigint; recipient?: string; domain?: number } = {}) {
  return planSend({
    amountStroops: over.amountStroops ?? 15_000_000n,
    destinationDomain: over.domain ?? 6,
    mintRecipient: over.recipient ?? RECIPIENT,
    maxFee: over.maxFee ?? 10_000n,
    ...(over.hookData ? { hookData: over.hookData } : {}),
    sourceAccount: SENDER,
    network: 'testnet',
  });
}

function expectedFor(plan = planFor(), source = SENDER): ExpectedSendTx {
  return {
    passphrase: PASSPHRASE,
    source,
    contracts: TESTNET,
    xlmFeeCapStroops: 100_000_000n,
    burnAmountStroops: plan.cctpAmount * 10n,
    destinationDomain: plan.destinationDomain,
    mintRecipient: plan.mintRecipient,
    destinationCaller: plan.destinationCaller,
    maxFeeStroops: plan.maxFee * 10n,
    minFinalityThreshold: plan.minFinalityThreshold,
    hookData: plan.hookData.length > 0 ? plan.hookData : undefined,
    burnToken: plan.burnToken,
  };
}

function depositXdr(plan = planFor(), source = SENDER): string {
  return buildDepositForBurnXdr({ plan, sourceAccount: source, sourceSequence: '1', networkPassphrase: PASSPHRASE });
}
function approveXdr(plan = planFor(), source = SENDER): string {
  return buildApproveXdr({ plan, sourceAccount: source, sourceSequence: '1', networkPassphrase: PASSPHRASE, expirationLedger: 1000 });
}

/** Builds a real invokeHostFunction tx from raw parts, optionally with auth entries and extra ops. */
function rawTx(o: {
  source?: string;
  contract?: string;
  fn?: string;
  args?: xdr.ScVal[];
  auth?: xdr.SorobanAuthorizationEntry[];
  fee?: string;
  extraOps?: number;
}): string {
  const base = new Contract(o.contract ?? TESTNET.tokenMessengerMinterV2).call(o.fn ?? 'deposit_for_burn', ...(o.args ?? []));
  const func = base.body().invokeHostFunctionOp().hostFunction();
  const b = new TransactionBuilder(new Account(o.source ?? SENDER, '1'), { fee: o.fee ?? '100000', networkPassphrase: PASSPHRASE });
  b.addOperation(Operation.invokeHostFunction({ func, auth: o.auth ?? [] }));
  for (let i = 0; i < (o.extraOps ?? 0); i++) b.addOperation(Operation.invokeHostFunction({ func, auth: [] }));
  return b.setTimeout(30).build().toXDR();
}

function invocationFor(xdrStr: string, subs: xdr.SorobanAuthorizedInvocation[] = []): xdr.SorobanAuthorizedInvocation {
  const tx = TransactionBuilder.fromXDR(xdrStr, PASSPHRASE);
  const op = tx.operations[0];
  if (op?.type !== 'invokeHostFunction') throw new Error('test setup');
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(op.func.invokeContract()),
    subInvocations: subs,
  });
}
function authEntry(inv: xdr.SorobanAuthorizedInvocation, kind: 'source' | 'address' = 'source'): xdr.SorobanAuthorizationEntry {
  const credentials =
    kind === 'source'
      ? xdr.SorobanCredentials.sorobanCredentialsSourceAccount()
      : xdr.SorobanCredentials.sorobanCredentialsAddress(
          new xdr.SorobanAddressCredentials({
            address: Address.fromString(Keypair.random().publicKey()).toScAddress(),
            nonce: new xdr.Int64(1),
            signatureExpirationLedger: 100,
            signature: xdr.ScVal.scvVoid(),
          })
        );
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: inv });
}
function withAuth(xdrStr: string, auth: xdr.SorobanAuthorizationEntry[]): string {
  const tx = TransactionBuilder.fromXDR(xdrStr, PASSPHRASE);
  const op = tx.operations[0];
  if (op?.type !== 'invokeHostFunction') throw new Error('test setup');
  return new TransactionBuilder(new Account(SENDER, '1'), { fee: '100000', networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func: op.func, auth }))
    .setTimeout(30)
    .build()
    .toXDR();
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
    expect(calls[0]?.metadata).toEqual({ memo: { type: 'text', value: 'hi' } });
    expect(calls[0]).not.toHaveProperty('hookData');
  });

  test('the signer signs the transaction XDR with the env key', async () => {
    const { deps, calls } = fakes();
    await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps);
    const first = calls[0];
    if (!first) throw new Error('send was not called');
    const signed = await first.signer(depositXdr());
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

  test('send omits metadata without metadata flags', async () => {
    const { deps, calls } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(0);
    expect(calls[0]?.metadata).toBeUndefined();
  });

  test('a base58 recipient for a non-EVM destination flows through to send', async () => {
    const { deps, calls } = fakes();
    const solanaMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const args = BASE.map((a, i, all) => (all[i - 1] === '--recipient' ? solanaMint : all[i - 1] === '--to-domain' ? '5' : a));
    expect(await runSendCommand([...args, '--max-fee', '0.01', ...store()], deps)).toBe(0);
    expect(calls[0]?.destinationDomain).toBe(5);
    expect(calls[0]?.mintRecipient).toBe(solanaMint);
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

  test('without --max-fee send() gets no maxFee so core quotes the fee itself', async () => {
    const { deps, calls } = fakes();
    expect(await runSendCommand([...BASE, ...store()], deps)).toBe(0);
    expect(calls[0]?.maxFee).toBeUndefined();
    expect(calls[0]?.feeBufferBps).toBeUndefined();
  });

  test('--fee-buffer-bps is passed to send() when --max-fee is omitted', async () => {
    const { deps, calls } = fakes();
    expect(await runSendCommand([...BASE, '--fee-buffer-bps', '3', ...store()], deps)).toBe(0);
    expect(calls[0]?.maxFee).toBeUndefined();
    expect(calls[0]?.feeBufferBps).toBe(3);
  });

  test('--max-fee is passed through as a fixed maxFee', async () => {
    const { deps, calls } = fakes();
    expect(await runSendCommand([...BASE, '--max-fee', '0.01', ...store()], deps)).toBe(0);
    expect(calls[0]?.maxFee).toBe(10_000n);
  });

  test('--base-url is the quote endpoint core uses too', async () => {
    const { deps, sendFn } = fakes();
    const sendMock = sendFn as unknown as jest.Mock<Promise<SendResult>, [SendParams, unknown]>;
    expect(await runSendCommand([...BASE, '--base-url', 'https://iris.example.com', ...store()], deps)).toBe(0);
    expect(sendMock.mock.calls[0]?.[1]).toMatchObject({ irisBaseUrl: 'https://iris.example.com' });
  });

  test('retries with the same key keep the same fingerprint inputs while the quote moves', async () => {
    const { deps, feeFn, calls } = fakes();
    const a = store();
    expect(await runSendCommand([...BASE, ...a], deps)).toBe(0);
    feeFn.mockResolvedValue({ minimumFeeBps: 4.2, finalityThreshold: 2000 });
    expect(await runSendCommand([...BASE, ...a], deps)).toBe(0);
    const pick = (p: SendParams | undefined) => ({ maxFee: p?.maxFee, feeBufferBps: p?.feeBufferBps, key: p?.idempotencyKey, amount: p?.amountStroops });
    expect(pick(calls[1])).toEqual(pick(calls[0]));
  });

  test('the signer refuses when the quote moved and says to retry with the same key', async () => {
    const { deps, calls } = fakes();
    const out0 = await runSendCommand([...BASE, ...store()], deps);
    expect(out0).toBe(0);
    const first = calls[0];
    if (!first) throw new Error('send was not called');
    // CLI quote: ceil(1_500_000 * 2.3 / 10000) = 345; core saw a different quote.
    const moved = depositXdr(planFor({ maxFee: 700n }));
    const e = await first.signer(moved).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    expect((e as Error).message).toContain('fee quote changed');
    expect((e as { remediation: string }).remediation).toContain('same --idempotency-key');
    expect((e as Error).message + (e as { remediation: string }).remediation).not.toContain(moved);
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

  describe('--mint chain check', () => {
    async function runWithChain(chainId: number, extra: string[] = []) {
      process.env.ANCHOR_CCTP_EVM_MINTER_KEY = '0x' + '11'.repeat(32);
      const f = fakes();
      (f.deps.createEvmClients as jest.Mock).mockResolvedValue({
        walletClient: { writeContract: jest.fn() },
        publicClient: { simulateContract: jest.fn(), waitForTransactionReceipt: jest.fn() },
        chainId,
      });
      const code = await runSendCommand(
        [...BASE, '--max-fee', '0.01', '--mint', '--rpc-url', 'https://rpc.example/secret-path', ...extra, ...store()],
        f.deps
      );
      return { ...f, code };
    }

    test('burns when the RPC chain is the --to-domain on the --network', async () => {
      const { code, sendFn } = await runWithChain(84532, ['--network', 'testnet']);
      expect(code).toBe(0);
      expect(sendFn).toHaveBeenCalledTimes(1);
    });

    test('refuses an unmapped chain before burning', async () => {
      const { code, sendFn } = await runWithChain(999999);
      expect(code).toBe(1);
      const o = JSON.parse(out);
      expect(o.code).toBe('UNSUPPORTED_MINT_CHAIN');
      expect(o.remediation).toEqual(expect.any(String));
      expect(err).toContain('[ERROR]');
      expect(out + err).not.toContain('secret-path');
      expect(sendFn).not.toHaveBeenCalled();
    });

    test('refuses a chain on another domain before burning', async () => {
      const { code, sendFn } = await runWithChain(421614);
      expect(code).toBe(1);
      const o = JSON.parse(out);
      expect(o.code).toBe('MINT_CHAIN_MISMATCH');
      expect(o.remediation).toContain('6');
      expect(out + err).not.toContain('secret-path');
      expect(sendFn).not.toHaveBeenCalled();
    });

    test('refuses a mainnet chain under --network testnet before burning', async () => {
      const { code, sendFn } = await runWithChain(8453, ['--network', 'testnet']);
      expect(code).toBe(1);
      const o = JSON.parse(out);
      expect(o.code).toBe('MINT_NETWORK_MISMATCH');
      expect(o.remediation).toContain('testnet');
      expect(out + err).not.toContain('secret-path');
      expect(sendFn).not.toHaveBeenCalled();
    });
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
    const signerOf = async (extra: string[] = []) => {
      const { deps, calls } = fakes();
      await runSendCommand([...BASE, '--max-fee', '0.01', ...extra, ...store()], deps);
      const first = calls[0];
      if (!first) throw new Error('send was not called');
      return first.signer;
    };
    const other = Keypair.random().publicKey();
    test.each([
      ['a foreign contract', rawTx({ contract: TESTNET.messageTransmitterV2 })],
      ['a wrong function', rawTx({ fn: 'transfer' })],
      ['a different source', depositXdr(planFor(), other)],
      ['a fee over the cap', rawTx({ fee: '100000001' })],
    ])('refuses %s', async (_n, x) => {
      const signer = await signerOf();
      await expect(signer(x)).rejects.toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    });
    test('accepts the planned deposit and approve from the flags', async () => {
      const signer = await signerOf();
      expect(TransactionBuilder.fromXDR(await signer(depositXdr()), PASSPHRASE).signatures).toHaveLength(1);
      expect(TransactionBuilder.fromXDR(await signer(approveXdr()), PASSPHRASE).signatures).toHaveLength(1);
    });
    test('metadata flags pin the hook deposit end to end', async () => {
      const signer = await signerOf(['--memo', 'hi']);
      const hook = Buffer.from(encodeHookData({ metadata: { memo: { type: 'text', value: 'hi' } } }).slice(2), 'hex');
      expect(TransactionBuilder.fromXDR(await signer(depositXdr(planFor({ hookData: hook }))), PASSPHRASE).signatures).toHaveLength(1);
      await expect(signer(depositXdr())).rejects.toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    });
    test('refuses a deposit whose amount differs from the --amount flag', async () => {
      const signer = await signerOf();
      await expect(signer(depositXdr(planFor({ amountStroops: 20_000_000n })))).rejects.toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    });
    test('--max-xlm-fee lowers the cap', async () => {
      const signer = await signerOf(['--max-xlm-fee', '0.001']);
      await expect(signer(depositXdr())).rejects.toMatchObject({ code: 'UNEXPECTED_TRANSACTION' });
    });
    test('invalid --max-xlm-fee is INVALID_OPTION_VALUE', async () => {
      const { deps } = fakes();
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--max-xlm-fee', 'abc'], deps)).toBe(1);
      expect(JSON.parse(out).code).toBe('INVALID_OPTION_VALUE');
    });
    test('command reports UNEXPECTED_TRANSACTION without the XDR', async () => {
      const { deps } = fakes();
      const bad = depositXdr(planFor(), other);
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
    test.each([
      KEYED.replace('https', 'http'),
      'https:/base-sepolia.g.alchemy.com/v2/SECRETKEY123',
      'https:\\\\base-sepolia.g.alchemy.com\\v2\\SECRETKEY123',
      'base-sepolia.g.alchemy.com/v2/SECRETKEY123',
    ])('an insecure --rpc-url %s is rejected without echoing any of it', async (bad) => {
      const { deps } = fakes();
      expect(await runSendCommand([...BASE, '--max-fee', '0.01', '--dry-run', '--rpc-url', bad], deps)).toBe(1);
      expect(JSON.parse(out).code).toBe('INVALID_CONFIG');
      expect(JSON.parse(out).error).toContain('--rpc-url');
      expect(out + err).not.toContain('SECRETKEY123');
      expect(out + err).not.toContain('alchemy');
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
    const exp = expectedFor();
    const bad = (x: string, e: ExpectedSendTx = exp, re = /unexpected/i) => {
      expect(() => { assertExpectedSendTx(x, e); }).toThrow(re);
    };
    const argsOf = (x: string): xdr.ScVal[] => {
      const op = TransactionBuilder.fromXDR(x, PASSPHRASE).operations[0];
      if (op?.type !== 'invokeHostFunction') throw new Error('test setup');
      return op.func.invokeContract().args();
    };
    const replaceArg = (x: string, i: number, v: xdr.ScVal, fn = 'deposit_for_burn', contract?: string): string => {
      const a = [...argsOf(x)];
      a[i] = v;
      return rawTx({ fn, args: a, ...(contract ? { contract } : {}) });
    };

    test('passes for the planned deposit', () => {
      expect(() => { assertExpectedSendTx(depositXdr(), exp); }).not.toThrow();
    });
    test('passes for the planned hook deposit', () => {
      const plan = planFor({ hookData: HOOK });
      expect(() => { assertExpectedSendTx(depositXdr(plan), expectedFor(plan)); }).not.toThrow();
    });
    test('passes for the planned approve', () => {
      expect(() => { assertExpectedSendTx(approveXdr(), exp); }).not.toThrow();
    });
    test('rejects a non-invokeHostFunction operation', () => {
      const tx = new TransactionBuilder(new Account(SENDER, '1'), { fee: '100', networkPassphrase: PASSPHRASE })
        .addOperation(Operation.bumpSequence({ bumpTo: '10' }))
        .setTimeout(30)
        .build();
      bad(tx.toXDR());
    });
    test('rejects a fee-bump transaction', () => {
      const inner = TransactionBuilder.fromXDR(depositXdr(), PASSPHRASE);
      if ('innerTransaction' in inner) throw new Error('test setup');
      inner.sign(kp);
      const fb = TransactionBuilder.buildFeeBumpTransaction(kp, '200000', inner, PASSPHRASE);
      bad(fb.toXDR(), exp, /fee-bump/i);
    });
    test('rejects two operations', () => {
      bad(rawTx({ args: argsOf(depositXdr()), extraOps: 1 }), exp, /exactly one/i);
    });

    describe('deposit arguments', () => {
      const dep = depositXdr();
      test.each([
        ['amount', replaceArg(dep, 1, nativeToScVal(999n, { type: 'i128' })), /amount/],
        ['destination domain', replaceArg(dep, 2, nativeToScVal(7, { type: 'u32' })), /domain/],
        ['mint recipient', replaceArg(dep, 3, nativeToScVal(Buffer.alloc(32, 9), { type: 'bytes' })), /recipient/],
        ['burn token', replaceArg(dep, 4, Address.fromString(TESTNET.messageTransmitterV2).toScVal()), /token/],
        ['destination caller', replaceArg(dep, 5, nativeToScVal(Buffer.alloc(32, 9), { type: 'bytes' })), /caller/],
        ['max fee', replaceArg(dep, 6, nativeToScVal(999n, { type: 'i128' })), /max fee/],
        ['finality threshold', replaceArg(dep, 7, nativeToScVal(1000, { type: 'u32' })), /finality/],
        ['caller account', replaceArg(dep, 0, Address.fromString(Keypair.random().publicKey()).toScVal()), /caller account/],
      ])('rejects a wrong %s without echoing values', (_n, x, re) => {
        bad(x, exp, re);
      });
      test('rejects a missing argument', () => {
        bad(rawTx({ args: argsOf(dep).slice(0, 7) }), exp, /8 arguments/);
      });
      test('rejects deposit_for_burn on the USDC SAC', () => {
        bad(rawTx({ contract: TESTNET.usdcSac, args: argsOf(dep) }), exp, /messenger/);
      });
      test('rejects the hook variant when no hook was planned', () => {
        const x = rawTx({ fn: 'deposit_for_burn_with_hook', args: [...argsOf(dep), nativeToScVal(HOOK, { type: 'bytes' })] });
        bad(x, exp, /hook/);
      });
      test('rejects plain deposit when a hook was planned', () => {
        bad(dep, expectedFor(planFor({ hookData: HOOK })), /hook/);
      });
      test('rejects a hook deposit with different hook data', () => {
        const plan = planFor({ hookData: HOOK });
        const x = depositXdr(plan);
        const wrong = replaceArg(x, 8, nativeToScVal(Buffer.from('dd', 'hex'), { type: 'bytes' }), 'deposit_for_burn_with_hook');
        bad(wrong, expectedFor(plan), /hook/);
      });
    });

    describe('approve arguments', () => {
      const app = approveXdr();
      test('rejects a wrong spender', () => {
        bad(replaceArg(app, 1, Address.fromString(Keypair.random().publicKey()).toScVal(), 'approve', TESTNET.usdcSac), exp, /spender/);
      });
      test('rejects a wrong amount', () => {
        bad(replaceArg(app, 2, nativeToScVal(1n, { type: 'i128' }), 'approve', TESTNET.usdcSac), exp, /amount/);
      });
      test('rejects a wrong owner', () => {
        bad(replaceArg(app, 0, Address.fromString(Keypair.random().publicKey()).toScVal(), 'approve', TESTNET.usdcSac), exp, /from/);
      });
      test('rejects a non-numeric expiration ledger', () => {
        bad(replaceArg(app, 3, nativeToScVal('x', { type: 'string' }), 'approve', TESTNET.usdcSac), exp, /expiration/);
      });
      test('rejects approve on the messenger contract', () => {
        bad(rawTx({ fn: 'approve', args: argsOf(app) }), exp, /USDC/);
      });
      test('rejects a wrong argument count', () => {
        bad(rawTx({ contract: TESTNET.usdcSac, fn: 'approve', args: argsOf(app).slice(0, 3) }), exp, /4 arguments/);
      });
    });

    describe('auth entries', () => {
      const dep = depositXdr();
      test('accepts an entry matching the op', () => {
        const x = withAuth(dep, [authEntry(invocationFor(dep))]);
        expect(() => { assertExpectedSendTx(x, exp); }).not.toThrow();
      });
      test('rejects an entry for a different invocation', () => {
        const other = rawTx({ contract: TESTNET.usdcSac, fn: 'transfer', args: argsOf(dep) });
        bad(withAuth(dep, [authEntry(invocationFor(other))]), exp, /authorization/);
      });
      test('rejects an entry with a sub-invocation', () => {
        const sub = invocationFor(rawTx({ contract: TESTNET.usdcSac, fn: 'approve', args: argsOf(approveXdr()) }));
        bad(withAuth(dep, [authEntry(invocationFor(dep, [sub]))]), exp, /sub-invocation/);
      });
      test('rejects an entry with address credentials', () => {
        bad(withAuth(dep, [authEntry(invocationFor(dep), 'address')]), exp, /credentials/);
      });
      test('rejects when any one of several entries is bad', () => {
        const other = rawTx({ contract: TESTNET.usdcSac, fn: 'transfer', args: argsOf(dep) });
        bad(withAuth(dep, [authEntry(invocationFor(dep)), authEntry(invocationFor(other))]), exp, /authorization/);
      });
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
