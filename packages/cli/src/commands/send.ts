import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Address, FeeBumpTransaction, Keypair, Networks, StrKey, TransactionBuilder, rpc, scValToNative, type Operation, type xdr } from '@stellar/stellar-sdk';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  AnchorCCTPError,
  AttestationClient,
  FileOutboundStore,
  convert7to6,
  createEventEmitter,
  createEvmMinter,
  createLogger,
  evmDomainForChainId,
  createSorobanTransport,
  encodeHookData,
  fetchTransferFee,
  parseStellarUnits,
  planSend,
  resolveOutboundContracts,
  resolveMaxFee,
  send,
  type DestinationMinter,
  type EvmMinterOptions,
  type HookMetadata,
  type OutboundContracts,
  type SendParams,
  type SendResult,
  type SorobanTransport,
} from '@anchor-cctp/core-sdk';
import { parseCommandArgs, parseIntegerStrict, failNotInteger, type ArgSpec } from '../args.js';
import { redactUrls } from '../redact.js';
import { reportFatal } from '../report.js';

const SENDER_ENV = 'ANCHOR_CCTP_SENDER_SECRET';
const EVM_KEY_ENV = 'ANCHOR_CCTP_EVM_MINTER_KEY';
const STELLAR_DOMAIN = 27;
const DEFAULT_SOROBAN_TESTNET = 'https://soroban-testnet.stellar.org';
const DEFAULT_IRIS_TESTNET = 'https://iris-api-sandbox.circle.com';
const DEFAULT_MAX_XLM_FEE = '10';
const UNEXPECTED_TX_REMEDIATION = 'Check --soroban-rpc-url points at a trusted Soroban RPC.';
const DEFAULT_STORE = '.anchor-cctp/outbound.json';

const SEND_SPEC: ArgSpec = {
  command: 'send',
  positionals: [],
  flags: {
    '--amount': 'value',
    '--to-domain': 'value',
    '--recipient': 'value',
    '--idempotency-key': 'value',
    '--network': 'value',
    '--max-fee': 'value',
    '--fee-buffer-bps': 'value',
    '--memo': 'value',
    '--anchor-tx-id': 'value',
    '--route-id': 'value',
    '--mint': 'boolean',
    '--rpc-url': 'value',
    '--soroban-rpc-url': 'value',
    '--base-url': 'value',
    '--store': 'value',
    '--max-xlm-fee': 'value',
    '--dry-run': 'boolean',
  },
};

const SECRET_FLAGS = ['--secret', '--sender-secret', '--private-key', '--key', '--minter-key', '--evm-key'];
const STELLAR_SEED = /^S[A-Z2-7]{55}$/;

export type EvmClients = EvmMinterOptions;

/** Side-effecting pieces of `send`, injectable so tests never touch the network. */
export interface SendCommandDeps {
  send: (params: SendParams, ctx: Parameters<typeof send>[1]) => Promise<SendResult>;
  fetchTransferFee: typeof fetchTransferFee;
  createTransport: (sorobanUrl: string, passphrase: string) => SorobanTransport;
  createEvmClients: (rpcUrl: string, privateKey: string) => Promise<EvmClients>;
}

export const defaultDeps: SendCommandDeps = {
  send,
  fetchTransferFee,
  createTransport: (url, passphrase) => createSorobanTransport(new rpc.Server(url), passphrase),
  createEvmClients: async (rpcUrl, privateKey) => {
    const account = privateKeyToAccount(privateKey as `0x${string}`);
    const publicClient = createPublicClient({ transport: http(rpcUrl) });
    const walletClient = createWalletClient({ account, transport: http(rpcUrl) });
    const chainId = await publicClient.getChainId();
    return { walletClient, publicClient, chainId };
  },
};

/** Raised by the signer guard when the assembled transaction is not the planned burn or approve. */
export class UnexpectedTransactionError extends Error {
  readonly code = 'UNEXPECTED_TRANSACTION';
  readonly remediation: string;
  constructor(reason: string, remediation: string = UNEXPECTED_TX_REMEDIATION) {
    super(`Refusing to sign an unexpected transaction: ${reason}.`);
    this.remediation = remediation;
    this.name = 'UnexpectedTransactionError';
  }
}

export interface ExpectedSendTx {
  passphrase: string;
  source: string;
  contracts: OutboundContracts;
  /** Cap on the transaction's XLM fee, in stroops. */
  xlmFeeCapStroops: bigint;
  /** Planned burn amount in local 7-dp units (cctpAmount * 10); also the approve amount. */
  burnAmountStroops: bigint;
  destinationDomain: number;
  mintRecipient: Buffer;
  destinationCaller: Buffer;
  /** Planned USDC max fee in local 7-dp units (maxFee * 10). */
  maxFeeStroops: bigint;
  /** True when maxFeeStroops is the CLI's own Iris quote (no --max-fee), which core re-quotes. */
  maxFeeQuoted?: boolean;
  minFinalityThreshold: number;
  hookData: Buffer | undefined;
  burnToken: string;
}

const DEPOSIT_ARG_COUNT = 8;
const APPROVE_ARG_COUNT = 4;

function bad(reason: string): never {
  throw new UnexpectedTransactionError(reason);
}

function sameBytes(v: unknown, expected: Buffer): boolean {
  return v instanceof Uint8Array && Buffer.from(v).equals(expected);
}

function assertDepositArgs(native: unknown[], exp: ExpectedSendTx, hook: boolean): void {
  if (native.length !== DEPOSIT_ARG_COUNT + (hook ? 1 : 0)) bad(`deposit call must have ${String(DEPOSIT_ARG_COUNT + (hook ? 1 : 0))} arguments`);
  if (native[0] !== exp.source) bad('argument caller account does not match the sender');
  if (native[1] !== exp.burnAmountStroops) bad('argument amount does not match the planned burn');
  if (native[2] !== exp.destinationDomain) bad('argument destination domain does not match the plan');
  if (!sameBytes(native[3], exp.mintRecipient)) bad('argument mint recipient does not match the plan');
  if (native[4] !== exp.burnToken) bad('argument burn token is not the USDC token');
  if (!sameBytes(native[5], exp.destinationCaller)) bad('argument destination caller does not match the plan');
  if (native[6] !== exp.maxFeeStroops) {
    if (exp.maxFeeQuoted === true) {
      throw new UnexpectedTransactionError(
        'the fee quote changed during the send, so the max fee argument no longer matches the CLI quote',
        'Nothing was signed. Retry the same command with the same --idempotency-key, or pass --max-fee to fix the fee.'
      );
    }
    bad('argument max fee does not match the plan');
  }
  if (native[7] !== exp.minFinalityThreshold) bad('argument finality threshold does not match the plan');
  if (hook && (exp.hookData === undefined || !sameBytes(native[8], exp.hookData))) bad('argument hook data does not match the plan');
}

function assertApproveArgs(native: unknown[], exp: ExpectedSendTx): void {
  if (native.length !== APPROVE_ARG_COUNT) bad(`approve call must have ${String(APPROVE_ARG_COUNT)} arguments`);
  if (native[0] !== exp.source) bad('argument from does not match the sender');
  if (native[1] !== exp.contracts.tokenMessengerMinterV2) bad('argument spender is not the CCTP messenger');
  if (native[2] !== exp.burnAmountStroops) bad('argument amount does not match the planned burn');
  if (typeof native[3] !== 'number') bad('argument expiration ledger is not a number');
}

function assertAuthEntries(op: Operation.InvokeHostFunction, invoke: xdr.InvokeContractArgs): void {
  const own = invoke.toXDR('base64');
  for (const entry of op.auth ?? []) {
    if (entry.credentials().switch().name !== 'sorobanCredentialsSourceAccount') {
      bad('authorization entry uses address credentials');
    }
    const root = entry.rootInvocation();
    if (root.subInvocations().length > 0) bad('authorization entry has a sub-invocation');
    const fn = root.function();
    if (fn.switch().name !== 'sorobanAuthorizedFunctionTypeContractFn') bad('authorization entry is not a contract call');
    if (fn.contractFn().toXDR('base64') !== own) bad('authorization entry is for a different invocation');
  }
}

/** Throws UnexpectedTransactionError unless the XDR is a plain tx with exactly the planned burn or approve call, no extra authorizations, within the fee cap. */
export function assertExpectedSendTx(xdrString: string, exp: ExpectedSendTx): void {
  const tx = TransactionBuilder.fromXDR(xdrString, exp.passphrase);
  if (tx instanceof FeeBumpTransaction) bad('fee-bump transactions are not accepted');
  if (tx.source !== exp.source) bad('source account differs from the sender');
  if (BigInt(tx.fee) > exp.xlmFeeCapStroops) bad('fee exceeds --max-xlm-fee');
  if (tx.operations.length !== 1) bad('transaction must contain exactly one operation');
  const op = tx.operations[0];
  if (op?.type !== 'invokeHostFunction') bad(`operation ${op?.type ?? 'unknown'} is not allowed`);
  if (op.func.switch().name !== 'hostFunctionTypeInvokeContract') bad('host function is not a contract invocation');
  const invoke = op.func.invokeContract();
  const contract = Address.fromScAddress(invoke.contractAddress()).toString();
  const fn = invoke.functionName().toString();
  const native: unknown[] = invoke.args().map((a): unknown => scValToNative(a));
  const { tokenMessengerMinterV2, usdcSac } = exp.contracts;
  const planned = exp.hookData !== undefined;
  if (fn === 'deposit_for_burn' || fn === 'deposit_for_burn_with_hook') {
    if (contract !== tokenMessengerMinterV2) bad('deposit call is not on the CCTP messenger');
    if ((fn === 'deposit_for_burn_with_hook') !== planned) bad('hook usage does not match the plan');
    assertDepositArgs(native, exp, planned);
  } else if (fn === 'approve') {
    if (contract !== usdcSac) bad('approve call is not on the USDC token');
    assertApproveArgs(native, exp);
  } else {
    bad(`function ${fn} is not allowed`);
  }
  assertAuthEntries(op, invoke);
}

function fail(rawError: string, code: string, rawRemediation: string): number {
  const error = redactUrls(rawError);
  const remediation = redactUrls(rawRemediation);
  process.stdout.write(JSON.stringify({ error, code, remediation }, null, 2) + '\n');
  process.stderr.write(`[ERROR] ${error}\n`);
  return 1;
}

function findUnexpected(err: unknown): UnexpectedTransactionError | undefined {
  for (let e: unknown = err, i = 0; e instanceof Error && i < 5; e = (e as { cause?: unknown }).cause, i++) {
    if (e instanceof UnexpectedTransactionError) return e;
  }
  return undefined;
}

function secretFlagUsed(args: string[]): boolean {
  return args.some((a) => {
    const name = a.startsWith('--') ? (a.split('=')[0] ?? a) : '';
    return SECRET_FLAGS.includes(name) || STELLAR_SEED.test(a);
  });
}

function isAllowedUrl(url: string): boolean {
  return url.startsWith('https://') || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url);
}

function parseUsdc6(raw: string): bigint | undefined {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(raw);
  if (!m) return undefined;
  return BigInt(m[1] ?? '0') * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0');
}

const jsonReplacer = (_k: string, v: unknown): unknown => (typeof v === 'bigint' ? v.toString() : v);

function print(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj, jsonReplacer, 2) + '\n');
}

/** Burns USDC on Stellar via core send(), waits for attestation and optionally mints on EVM. */
export async function runSendCommand(args: string[], deps: SendCommandDeps = defaultDeps): Promise<number> {
  if (secretFlagUsed(args)) {
    return fail(
      'Secrets must not be passed as command-line arguments.',
      'SECRET_FLAG_REFUSED',
      `Set ${SENDER_ENV} (Stellar secret) and ${EVM_KEY_ENV} (EVM key, for --mint) in the environment instead.`
    );
  }
  const outcome = parseCommandArgs(SEND_SPEC, args);
  if ('exitCode' in outcome) return outcome.exitCode;
  const f = outcome.parsed.flags;
  const str = (k: string): string | undefined => {
    const v = f[k];
    return typeof v === 'string' ? v : undefined;
  };

  try {
    const rawAmount = str('--amount');
    if (rawAmount === undefined) return fail('Missing required option --amount.', 'MISSING_ARGUMENT', 'Pass --amount <usdc>, e.g. --amount 1.5');
    let amountStroops: bigint;
    try {
      amountStroops = parseStellarUnits(rawAmount);
    } catch {
      amountStroops = -1n;
    }
    if (amountStroops <= 0n) {
      return fail(`Invalid --amount "${rawAmount}".`, 'INVALID_AMOUNT', 'Pass a positive decimal USDC amount with at most 7 decimal places.');
    }

    const rawDomain = str('--to-domain');
    if (rawDomain === undefined) return fail('Missing required option --to-domain.', 'MISSING_ARGUMENT', 'Pass --to-domain <int>, e.g. 6 for Base.');
    const destinationDomain = parseIntegerStrict(rawDomain);
    if (destinationDomain === undefined) return failNotInteger('--to-domain', rawDomain);

    const recipient = str('--recipient');
    if (recipient === undefined) return fail('Missing required option --recipient.', 'MISSING_ARGUMENT', 'Pass --recipient <address> in the destination chain format (0x hex for EVM, base58 for Solana).');
    const idempotencyKey = str('--idempotency-key');
    if (idempotencyKey === undefined || idempotencyKey.trim() === '') {
      return fail('Missing required option --idempotency-key.', 'MISSING_IDEMPOTENCY_KEY', 'Pass a unique non-empty --idempotency-key; reuse it to resume the same transfer.');
    }

    const network = str('--network') ?? 'testnet';
    if (network !== 'testnet' && network !== 'mainnet') {
      return fail(`Invalid --network "${network}".`, 'INVALID_OPTION_VALUE', 'Use --network testnet or --network mainnet.');
    }
    const passphrase = network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

    const sorobanUrl =
      str('--soroban-rpc-url') ?? (network === 'testnet' ? DEFAULT_SOROBAN_TESTNET : process.env.SOROBAN_RPC_URL);
    if (sorobanUrl === undefined || sorobanUrl === '') {
      return fail('No Soroban RPC URL for mainnet.', 'MISSING_SOROBAN_RPC_URL', 'Pass --soroban-rpc-url <https url> or set SOROBAN_RPC_URL.');
    }
    const baseUrl = str('--base-url') ?? (network === 'testnet' ? DEFAULT_IRIS_TESTNET : undefined);
    const rpcUrl = str('--rpc-url');
    for (const [flag, url] of [['--soroban-rpc-url', sorobanUrl], ['--base-url', baseUrl], ['--rpc-url', rpcUrl]] as const) {
      if (url !== undefined && !isAllowedUrl(url)) {
        // Never echo the value: a malformed URL can dodge redaction and still carry an API key.
        return fail(`${flag} must use HTTPS (value not shown).`, 'INVALID_CONFIG', 'Use https:// URLs. http:// is only allowed for localhost.');
      }
    }

    const rawXlmFee = str('--max-xlm-fee') ?? DEFAULT_MAX_XLM_FEE;
    let maxFeeStroops: bigint;
    try {
      maxFeeStroops = parseStellarUnits(rawXlmFee);
    } catch {
      maxFeeStroops = -1n;
    }
    if (maxFeeStroops <= 0n) {
      return fail(`Invalid --max-xlm-fee "${rawXlmFee}".`, 'INVALID_OPTION_VALUE', 'Pass a positive decimal XLM amount with at most 7 decimal places, e.g. 10.');
    }

    let bufferBps: number | undefined;
    const rawBuffer = str('--fee-buffer-bps');
    if (rawBuffer !== undefined) {
      if (!/^\d+(\.\d+)?$/.test(rawBuffer)) {
        return fail(`Invalid --fee-buffer-bps "${rawBuffer}".`, 'INVALID_OPTION_VALUE', 'Pass a non-negative number of basis points, e.g. 1.');
      }
      bufferBps = Number(rawBuffer);
    }

    const dryRun = f['--dry-run'] === true;
    const mint = f['--mint'] === true;

    // Secrets come only from the environment and are never printed.
    let keypair: Keypair | undefined;
    const senderSecret = process.env[SENDER_ENV];
    if (!dryRun) {
      if (senderSecret === undefined || senderSecret === '') {
        return fail(`${SENDER_ENV} is not set.`, 'MISSING_SENDER_SECRET', `Export ${SENDER_ENV}=<Stellar secret seed> (never pass it as a flag).`);
      }
      try {
        keypair = Keypair.fromSecret(senderSecret);
      } catch {
        return fail(`${SENDER_ENV} is not a valid Stellar secret seed.`, 'INVALID_SENDER_SECRET', `Set ${SENDER_ENV} to a valid S... secret seed.`);
      }
    }
    if (mint && rpcUrl === undefined) {
      return fail('--mint requires --rpc-url.', 'MISSING_RPC_URL', 'Pass --rpc-url <https url> of the destination EVM chain.');
    }
    const evmKey = process.env[EVM_KEY_ENV];
    if (mint && !dryRun && (evmKey === undefined || evmKey === '')) {
      return fail(`${EVM_KEY_ENV} is not set.`, 'MISSING_EVM_MINTER_KEY', `Export ${EVM_KEY_ENV}=<0x private key> to mint on the destination (never pass it as a flag).`);
    }

    const sourceAccount = keypair?.publicKey() ?? StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));

    const cctpAmount = convert7to6(amountStroops).cctpAmount;
    let maxFee: bigint;
    let fixedMaxFee: bigint | undefined;
    const rawMaxFee = str('--max-fee');
    if (rawMaxFee !== undefined) {
      const parsed = parseUsdc6(rawMaxFee);
      if (parsed === undefined) {
        return fail(`Invalid --max-fee "${rawMaxFee}".`, 'INVALID_AMOUNT', 'Pass a decimal USDC fee with at most 6 decimal places.');
      }
      maxFee = parsed;
      fixedMaxFee = parsed;
    } else {
      const fee = await deps.fetchTransferFee(STELLAR_DOMAIN, destinationDomain, { mode: 'standard', baseUrl });
      maxFee = resolveMaxFee(cctpAmount, fee.minimumFeeBps, bufferBps === undefined ? {} : { bufferBps });
    }

    const metadata: HookMetadata = {};
    const memo = str('--memo');
    const anchorTx = str('--anchor-tx-id');
    const routeId = str('--route-id');
    if (memo !== undefined) metadata.memo = { type: 'text', value: memo };
    if (anchorTx !== undefined) metadata.anchorTransactionId = anchorTx;
    if (routeId !== undefined) metadata.routeId = routeId;
    const hasMetadata = Object.keys(metadata).length > 0;
    // Same encoding core send() applies to params.metadata; the signing guard pins these bytes.
    const hookData = hasMetadata ? Buffer.from(encodeHookData({ metadata }).slice(2), 'hex') : undefined;

    if (dryRun) {
      const plan = planSend({
        amountStroops,
        destinationDomain,
        mintRecipient: recipient,
        maxFee,
        ...(hookData ? { hookData } : {}),
        sourceAccount,
        network,
      });
      const hex = (b: Buffer): string => '0x' + b.toString('hex');
      print({
        dryRun: true,
        ...plan,
        mintRecipient: hex(plan.mintRecipient),
        destinationCaller: hex(plan.destinationCaller),
        hookData: hex(plan.hookData),
        maxFee,
      });
      return 0;
    }

    /* istanbul ignore next -- keypair is always set when not dry-run */
    if (!keypair) throw new Error('unreachable: missing keypair');
    const signer = keypair;
    let destinationMinter: DestinationMinter | undefined;
    if (mint && rpcUrl !== undefined && evmKey !== undefined) {
      const clients = await deps.createEvmClients(rpcUrl, evmKey);
      const chain = evmDomainForChainId(clients.chainId);
      if (chain === undefined) {
        return fail(
          `The --rpc-url is on chain ${String(clients.chainId)}, which is not a supported mint chain.`,
          'UNSUPPORTED_MINT_CHAIN',
          'Nothing was burned. Point --rpc-url at a supported EVM chain for the destination domain (see `anchor-cctp domains`).'
        );
      }
      if (chain.domain !== destinationDomain) {
        return fail(
          `The --rpc-url is on chain ${String(clients.chainId)} (domain ${String(chain.domain)}), not --to-domain ${String(destinationDomain)}.`,
          'MINT_CHAIN_MISMATCH',
          `Nothing was burned. Point --rpc-url at the EVM chain for domain ${String(destinationDomain)} on ${network}.`
        );
      }
      if (chain.network !== network) {
        return fail(
          `The --rpc-url is on a ${chain.network} chain (${String(clients.chainId)}) but --network is ${network}.`,
          'MINT_NETWORK_MISMATCH',
          `Nothing was burned. Point --rpc-url at the ${network} chain for domain ${String(destinationDomain)}, or change --network.`
        );
      }
      destinationMinter = createEvmMinter(clients);
    }

    const storePath = resolve(process.cwd(), str('--store') ?? DEFAULT_STORE);
    mkdirSync(dirname(storePath), { recursive: true });

    const plan = planSend({
      amountStroops,
      destinationDomain,
      mintRecipient: recipient,
      maxFee,
      ...(hookData ? { hookData } : {}),
      sourceAccount,
      network,
    });
    const contracts = resolveOutboundContracts(network);
    const params: SendParams = {
      amountStroops,
      destinationDomain,
      mintRecipient: recipient,
      // Omitted --max-fee: core quotes at send time so retries keep one fingerprint.
      ...(fixedMaxFee !== undefined ? { maxFee: fixedMaxFee } : bufferBps !== undefined ? { feeBufferBps: bufferBps } : {}),
      ...(hasMetadata ? { metadata } : {}),
      idempotencyKey,
      sourceAccount,
      signer: (xdr: string) => {
        try {
          assertExpectedSendTx(xdr, {
            passphrase,
            source: signer.publicKey(),
            contracts,
            xlmFeeCapStroops: maxFeeStroops,
            burnAmountStroops: plan.cctpAmount * 10n,
            destinationDomain: plan.destinationDomain,
            mintRecipient: plan.mintRecipient,
            destinationCaller: plan.destinationCaller,
            maxFeeStroops: plan.maxFee * 10n,
            maxFeeQuoted: fixedMaxFee === undefined,
            minFinalityThreshold: plan.minFinalityThreshold,
            hookData: plan.hookData.length > 0 ? plan.hookData : undefined,
            burnToken: plan.burnToken,
          });
        } catch (e) {
          return Promise.reject(e instanceof Error ? e : new Error(String(e)));
        }
        const tx = TransactionBuilder.fromXDR(xdr, passphrase);
        tx.sign(signer);
        return Promise.resolve(tx.toXDR());
      },
      ...(destinationMinter ? { destinationMinter } : {}),
    };
    process.stderr.write(`[INFO] Burning ${rawAmount} USDC to domain ${String(destinationDomain)}...\n`);
    const result = await deps.send(params, {
      network,
      networkPassphrase: passphrase,
      rpc: deps.createTransport(sorobanUrl, passphrase),
      ...(baseUrl ? { irisBaseUrl: baseUrl } : {}),
      attestationClient: new AttestationClient({ network, ...(baseUrl ? { baseUrl } : {}) }),
      outboundStore: new FileOutboundStore(storePath),
      emitter: createEventEmitter(),
      logger: createLogger('send'),
    });
    print(result);
    process.stderr.write(`[INFO] Transfer ${result.status}: burn ${result.burnTxHash}\n`);
    return 0;
  } catch (err: unknown) {
    const unexpected = findUnexpected(err);
    if (unexpected) return fail(unexpected.message, unexpected.code, unexpected.remediation);
    if (err instanceof AnchorCCTPError) {
      return fail(err.message, err.code, err.remediation);
    }
    return reportFatal(err);
  }
}
