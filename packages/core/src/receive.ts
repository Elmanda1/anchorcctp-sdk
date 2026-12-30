import { assertSupportedDomain, CCTP_DOMAINS } from './domains/index.js';
import { normalizeSourceTxHash } from './source-tx.js';
import { translateToStellar, submitMint, SignerCallback, SorobanTransport } from './forwarder/index.js';
import { convert6to7 } from './decimals/index.js';
import { ensureTrustline, TESTNET_USDC_ISSUER, TrustlineProvider, isClassicAccount } from './trustline/index.js';
import { ReplayStore, SettlementRecord } from './replay/index.js';
import { AttestationClient, AttestationResult } from './attestation/index.js';
import { decodeCctpMessage, DecodedCctpMessage } from './cctp-message.js';
import { decodeHookData, DecodedHookData } from './hooks/index.js';
import { contractStrkeyToBytes32 } from './evm/hook.js';
import { AnchorCCTPEventEmitter } from './events/index.js';
import { Logger } from './logger/index.js';
import { Networks, StrKey } from '@stellar/stellar-sdk';
import {
  ReplayTransferError,
  InvalidAmountError,
  AttestationVerificationError,
  MintFailedError,
  TrustlineCreationError,
  InvalidBurnHashError,
  InvalidConfigError,
  InvalidAddressError,
} from './errors/index.js';

export interface ReceiveParams {
  sourceDomain: number;
  burnTxHash: string;
  destinationAddress: string;
  /**
   * Gross burn amount from the source-chain burn. Caller MUST pass the attested value.
   * `receive()` cross-checks it against the parsed message amount (uint256 at absolute
   * offset 216) and throws `InvalidAmountError` on mismatch. Note this is the **gross**
   * amount: on a Fast transfer the receipt reports `amount - feeExecuted`.
   */
  amount: bigint;
  dustCollectorAddress?: string;
  signer?: SignerCallback;
  allowTrustlineCreation?: boolean;
  spendCapXlm?: number;
  /** @deprecated Ignored. expirationBlock is a Stellar ledger, which receive() reads from the Soroban transport. */
  sourceChainBlockNumber?: number;
  forwarderContractId?: string;
  sourceSequence?: string;
  /** O15: Sponsor account used as transaction source for the mint XDR. */
  sponsorAccount?: string;
  /** B3/B4: Soroban transport for this call. Falls back to `config.sorobanTransport`. */
  rpc?: SorobanTransport;
  /**
   * Network the XDRs are encoded for (mint + change-trust). Defaults to the
   * client's `config.network`. When neither is set the build is refused: there
   * is no implicit testnet default. Mainnet must always resolve to PUBLIC —
   * a testnet-encoded XDR is rejected by a mainnet RPC by passphrase mismatch.
   */
  networkPassphrase?: string;
  /** Optional signer for the sponsor account (mint TX). Defaults to `signer` / `config.signer`. */
  sponsorSigner?: SignerCallback;
}

export interface ReceiveResult {
  amount: bigint;
  dust: bigint;
  txHash: string;
  settled: boolean;
  /** hookData decoded from the attested frame: forwarder recipient and optional AnchorCCTP metadata (a routing hint, never an authority for amounts). */
  hook: DecodedHookData;
  /** Finality requested at burn and executed at attestation, from the attested frame; `mode` is 'fast' when executed <= 1000. */
  finality: { requested: number; executed: number; mode: 'fast' | 'standard' };
  /** Fee ceiling set at burn and fee actually charged, from the attested frame (BigInt, source-token units). */
  fee: { max: bigint; executed: bigint };
}

export interface ReceiveContext {
  attestationClient: AttestationClient;
  replayStore: ReplayStore;
  emitter: AnchorCCTPEventEmitter;
  logger: Logger;
  defaultSigner?: SignerCallback;
  defaultDustCollector?: string;
  defaultTrustline?: {
    allowCreation: boolean;
    spendCapXlm?: number;
  };
  defaultForwarderContractId?: string;
  /** O15/B2: Sponsor G... account used as the mint transaction source. */
  defaultSponsorAccount?: string;
  /** B3/B4: Default Soroban transport (from `config.sorobanTransport`). No implicit default. */
  defaultRpc?: SorobanTransport;
  defaultUsdcIssuer?: string;
  /**
   * B5: Production trustline provider (from `config.trustlineProvider`). Takes
   * precedence over `_test`; `_test` is a test-only fallback and the factory
   * rejects it when `NODE_ENV=production` (N1).
   */
  defaultTrustlineProvider?: TrustlineProvider;
  network?: 'testnet' | 'mainnet';
  _test?: {
    attestation?: (burnTxHash: string) => Promise<Partial<AttestationResult>>;
    hasTrustline?: () => Promise<boolean>;
    createTrustline?: (xdr: string) => Promise<string>;
    [key: string]: unknown;
  };
}

/** Returns `fallback` when `v` is undefined or ''. */
function orDefault<T extends string>(v: T | undefined, fallback: T): T {
  return v === undefined || v === '' ? fallback : v;
}

/**
 * Dust-collector precedence: param → cfg → dest.
 */
export function resolveDustCollector(args: {
  dest: string;
  param?: string;
  cfg?: string;
}): string {
  // Empty strings count as unset (kept the original `||` semantics).
  return orDefault(args.param, orDefault(args.cfg, args.dest));
}

function normalizeEvmBurnTxHash(h: string): string {
  if (typeof h !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(h.trim())) {
    throw new InvalidBurnHashError(h);
  }
  return '0x' + h.trim().slice(2).toLowerCase();
}

/**
 * Normalizes burnTxHash to lowercase 0x + 64 hex chars, or throws InvalidBurnHashError.
 * EVM-only: validates 0x + 64 hex. Prefer normalizeSourceTxHash, which handles every source chain.
 */
export function normalizeBurnTxHash(h: string): string {
  return normalizeEvmBurnTxHash(h);
}

/**
 * Orchestrates the full CCTP receive lifecycle on Stellar.
 */
const STELLAR_DOMAIN_ID = 27;

/** Iris `delayReason` values meaning a Fast burn is not being attested at the Fast tier. */
const FAST_DELAY_REASONS: ReadonlySet<string> = new Set([
  'insufficient_fee',
  'amount_above_max',
  'insufficient_allowance_available',
]);

function validateInboundFrame(
  frame: DecodedCctpMessage,
  expected: {
    sourceDomain: number;
    destinationAddress: string;
    forwarderContractId: string;
    amount: bigint;
  },
): void {
  if (frame.version !== 1) {
    throw new AttestationVerificationError('frame', `unsupported message version ${String(frame.version)}`);
  }
  if (frame.burnVersion !== 1) {
    throw new AttestationVerificationError('frame', `unsupported burn version ${String(frame.burnVersion)}`);
  }
  if (frame.destinationDomain !== STELLAR_DOMAIN_ID) {
    throw new AttestationVerificationError('frame', `destinationDomain ${String(frame.destinationDomain)} is not Stellar (27)`);
  }
  if (frame.sourceDomain !== expected.sourceDomain) {
    throw new AttestationVerificationError(
      'frame',
      `sourceDomain ${String(frame.sourceDomain)} does not match requested ${String(expected.sourceDomain)}`,
    );
  }
  if (frame.feeExecuted >= frame.amount) {
    throw new InvalidAmountError(`feeExecuted ${String(frame.feeExecuted)} must be below amount ${String(frame.amount)}`);
  }
  if (frame.amount !== expected.amount) {
    throw new InvalidAmountError(
      `amount mismatch: caller supplied ${String(expected.amount)} but attestation message contains ${String(frame.amount)}`,
    );
  }
  const forwarded = contractStrkeyToBytes32(expected.forwarderContractId);
  if (frame.mintRecipient.toLowerCase() !== forwarded.toLowerCase()) {
    throw new AttestationVerificationError(
      'frame',
      `mintRecipient ${frame.mintRecipient} does not match forwarder ${forwarded}`,
    );
  }
  const declared = translateToStellar(expected.destinationAddress);
  if (frame.hookRecipient === undefined) {
    throw new AttestationVerificationError('frame', 'hookData recipient is missing');
  }
  if (frame.hookRecipient !== declared) {
    throw new AttestationVerificationError(
      'frame',
      `hookData recipient ${frame.hookRecipient} does not match destinationAddress ${declared}`,
    );
  }
}

/**
 * Refuses a message whose `expirationBlock` (a Stellar ledger sequence, 0 = never)
 * has been reached. An unreadable ledger is not fatal: the contract rejects expired
 * messages itself (error 7117).
 */
async function assertNotExpired(
  expiry: { expirationBlock: bigint; nonce: string },
  burnTxHash: string,
  rpc: SorobanTransport | undefined,
  logger: Logger,
): Promise<void> {
  if (expiry.expirationBlock === 0n || !rpc?.getLatestLedger) return;
  let ledger: number | undefined;
  try {
    ledger = await rpc.getLatestLedger();
  } catch {
    ledger = undefined;
  }
  // A malformed value is as unusable as a failed read, and must not block a valid message.
  if (ledger === undefined || !Number.isSafeInteger(ledger) || ledger < 0) {
    logger.warn('Could not read the latest ledger; leaving message expiry to the contract', { burnTxHash });
    return;
  }
  if (expiry.expirationBlock <= BigInt(ledger)) {
    throw new AttestationVerificationError(
      'frame',
      `message expired at Stellar ledger ${String(expiry.expirationBlock)} (current ${String(ledger)}); request a new attestation with Circle's POST /v2/reattest/${expiry.nonce}`,
    );
  }
}

export async function receive(
  params: ReceiveParams,
  ctx: ReceiveContext
): Promise<ReceiveResult> {
  const {
    sourceDomain,
    burnTxHash: burnTxHashRaw,
    destinationAddress,
    amount,
  } = params;

  if (typeof amount !== 'bigint' || amount <= 0n) {
    throw new InvalidAmountError('Amount is required and must be a positive BigInt (> 0n).');
  }

  // Canonical native hash: non-EVM sources use their chain's format; EVM and
  // unsupported domains keep the v1 check (and error ordering) unchanged.
  const sourceMeta = Object.hasOwn(CCTP_DOMAINS, sourceDomain) ? CCTP_DOMAINS[sourceDomain] : undefined;
  const nonEvm = sourceMeta !== undefined && sourceMeta.networkType !== 'EVM';
  const burnTxHash =
    nonEvm
      ? normalizeSourceTxHash(sourceDomain, burnTxHashRaw)
      : normalizeEvmBurnTxHash(burnTxHashRaw);
  // Replay key: EVM keys stay v1-identical; others are domain-prefixed so
  // distinct chains/signatures can never share a key.
  const replayKey = nonEvm
    ? `${String(sourceDomain)}:${burnTxHash}`
    : burnTxHash;

  // Verify source domain is supported
  assertSupportedDomain(sourceDomain);

  // Network the XDRs are encoded for: explicit param → client config → undefined.
  // Undefined is passed through untouched; the forwarder builder then refuses to
  // build rather than falling back to a testnet default.
  const networkPassphrase =
    params.networkPassphrase ??
    (ctx.network === 'mainnet'
      ? Networks.PUBLIC
      : ctx.network === 'testnet'
        ? Networks.TESTNET
        : undefined);

  // Replay protection
  // v1 stored 0x-hex hashes of non-EVM domains under the bare key; checking
  // both keys keeps upgrades replay-safe. Only the new prefixed key is marked.
  const isAlreadyProcessed =
    (await ctx.replayStore.isProcessed(replayKey)) ||
    (nonEvm && burnTxHash.startsWith('0x') && (await ctx.replayStore.isProcessed(burnTxHash)));
  if (isAlreadyProcessed) {
    throw new ReplayTransferError(burnTxHash);
  }

  // Address translation and validation
  const stellarDestination = translateToStellar(destinationAddress);

  // Mainnet fail-closed: usdcIssuer required (no testnet default on mainnet)
  if (ctx.network === 'mainnet' && !ctx.defaultUsdcIssuer) {
    throw new InvalidConfigError('usdcIssuer is required on mainnet (no testnet default).');
  }

  // Attestation polling
  ctx.logger.info('Starting CCTP attestation polling', { burnTxHash, sourceDomain });
  let attResult: AttestationResult;

  let degradedEmitted = false;
  const degrade = (reason: string): void => {
    if (!FAST_DELAY_REASONS.has(reason) || degradedEmitted) return;
    degradedEmitted = true;
    ctx.emitter.emit('onDegraded', { burnTxHash, sourceDomain, reason });
  };

  const onPollCallback = (attempt: number, elapsedMs: number) => {
    ctx.emitter.emit('onReceiving', {
      burnTxHash,
      status: 'attesting',
      attempt,
      elapsedTimeMs: elapsedMs,
      sourceDomain,
    });
  };

  if (ctx._test?.pollAttestation) {
    attResult = await (ctx._test.pollAttestation as (
      burnTxHash: string,
      onPoll: (attempt: number, elapsedMs: number) => void
    ) => Promise<AttestationResult>)(burnTxHash, onPollCallback);
  } else if (ctx._test?.attestation) {
    const rawMock = await ctx._test.attestation(burnTxHash);
    attResult = {
      status: orDefault(rawMock.status, 'complete'),
      attestation: orDefault(rawMock.attestation, '0xatt_mock'),
      message: orDefault(rawMock.message, '0xmsg_mock'),
      signature: orDefault(rawMock.signature, '0xsig_mock'),
      attempts: 1,
      elapsedTimeMs: 10,
    };
  } else {
    attResult = await ctx.attestationClient.pollAttestationByTx(
      sourceDomain,
      burnTxHash,
      onPollCallback,
      { onDelay: degrade }
    );
  }
  if (attResult.delayReason) degrade(attResult.delayReason);

  // Well-formed attestation check (forwarder contract is sole cryptographic verifier)
  const isWellFormed = ctx.attestationClient.isWellFormedAttestation(
    attResult.message,
    attResult.signature
  );
  if (!isWellFormed || attResult.status !== 'complete') {
    const error = new AttestationVerificationError(
      burnTxHash,
      'message/signature byte shape invalid or status not complete'
    );
    ctx.emitter.emit('onError', { error, burnTxHash });
    throw error;
  }

  // O15: sourceSequence must be numeric string
  if (params.sourceSequence !== undefined && !/^\d+$/.test(params.sourceSequence)) {
    throw new InvalidConfigError('sourceSequence must be numeric string');
  }

  const forwarderContractId =
    params.forwarderContractId ?? ctx.defaultForwarderContractId;
  if (!forwarderContractId) {
    throw new MintFailedError(burnTxHash, 'forwarderContractId required. Pass params.forwarderContractId or config.network/forwarderContractId.');
  }

  let feeExecuted: bigint;
  let finality: ReceiveResult['finality'];
  let fee: ReceiveResult['fee'];
  let hook: DecodedHookData;
  let expiry: { expirationBlock: bigint; nonce: string };
  try {
    const frame = decodeCctpMessage(attResult.message);
    validateInboundFrame(frame, {
      sourceDomain,
      destinationAddress: stellarDestination,
      forwarderContractId,
      amount,
    });
    feeExecuted = frame.feeExecuted;
    finality = {
      requested: frame.minFinalityThreshold,
      executed: frame.finalityThresholdExecuted,
      mode: frame.finalityThresholdExecuted <= 1000 ? 'fast' : 'standard',
    };
    fee = { max: frame.maxFee, executed: frame.feeExecuted };
    expiry = { expirationBlock: frame.expirationBlock, nonce: frame.nonce };
    hook = decodeHookData(frame.hookData);
  } catch (parseErr) {
    ctx.emitter.emit('onError', { error: parseErr, burnTxHash });
    throw parseErr;
  }

  // Trustline inspection and opt-in creation
  const allowTrustline =
    params.allowTrustlineCreation ??
    ctx.defaultTrustline?.allowCreation ??
    false;
  const spendCap = params.spendCapXlm ?? ctx.defaultTrustline?.spendCapXlm;

  const ownerSigner = params.signer ?? ctx.defaultSigner;
  if (!ownerSigner) {
    throw new MintFailedError(burnTxHash, 'No signer configured. Pass params.signer or config.signer.');
  }
  const sponsorSigner = params.sponsorSigner ?? ownerSigner;

  // Before the trustline step: an expired message must not cost a reserve or a mint.
  try {
    await assertNotExpired(expiry, burnTxHash, params.rpc ?? ctx.defaultRpc, ctx.logger);
  } catch (expiredErr) {
    ctx.emitter.emit('onError', { error: expiredErr, burnTxHash });
    throw expiredErr;
  }

  if (isClassicAccount(stellarDestination)) {
    // B5: the config-supplied provider wins; `_test` stays a test-only fallback (the
    // factory already rejects `_test` when NODE_ENV=production — N1 — so production
    // can never reach it; no extra env branch is needed here).
    const configTrustlineProvider = ctx.defaultTrustlineProvider;
    const hasTrustline: (() => Promise<boolean>) | undefined = configTrustlineProvider
      ? () => configTrustlineProvider.hasTrustline(stellarDestination)
      : ctx._test?.hasTrustline;
    if (!hasTrustline) {
      throw new TrustlineCreationError(
        stellarDestination,
        'No hasTrustline provider wired. Pass config.trustlineProvider (production) or _test.hasTrustline (tests).'
      );
    }
    const createTrustline = configTrustlineProvider
      ? (xdr: string) => configTrustlineProvider.createTrustline(xdr)
      : ctx._test?.createTrustline ?? (async (xdr: string) => ownerSigner(xdr));

    await ensureTrustline({
      destination: stellarDestination,
      allowCreation: allowTrustline,
      spendCapXlm: spendCap,
      hasTrustline,
      createTrustline,
      usdcIssuer: ctx.defaultUsdcIssuer ?? TESTNET_USDC_ISSUER,
      ...(networkPassphrase === undefined ? {} : { networkPassphrase }),
    });
  }

  // 9. Soroban Forwarder Mint Submission (forwarderContractId already resolved above)

  // O15: validate sponsorAccount early (before buildMintAndForwardXdr)
  if (params.sponsorAccount && !StrKey.isValidEd25519PublicKey(params.sponsorAccount)) {
    throw new InvalidAddressError(params.sponsorAccount, 'sponsorAccount must be a valid G... StrKey');
  }

  // O15/B2: the sponsor is the mint TX source; with `destination` gone there is no
  // fallback source account, so fail loud rather than passing undefined downward.
  const sponsor = params.sponsorAccount ?? ctx.defaultSponsorAccount;
  if (!sponsor) {
    throw new InvalidConfigError(
      'sponsorAccount is required. Pass params.sponsorAccount or config.sponsorAccount.'
    );
  }

  // B3/B4: the Soroban transport is injected — no silent testnet default. Without it
  // the mint could not be simulated, broadcast or confirmed.
  const rpc = params.rpc ?? ctx.defaultRpc;
  if (!rpc) {
    throw new MintFailedError(
      burnTxHash,
      'No Soroban transport configured. Pass params.rpc or config.sorobanTransport.'
    );
  }

  let mintResult: Awaited<ReturnType<typeof submitMint>>;
  try {
    mintResult = await submitMint(
      {
        message: attResult.message,
        signature: attResult.signature,
        forwarderContractId,
        sourceAccount: sponsor,
        ...(params.sourceSequence === undefined ? {} : { sourceSequence: params.sourceSequence }),
        ...(networkPassphrase === undefined ? {} : { networkPassphrase }),
      },
      sponsorSigner,
      rpc
    );
  } catch (submitErr) {
    ctx.emitter.emit('onError', { error: submitErr, burnTxHash });
    throw submitErr;
  }

  // C5: Mark 'submitted' immediately after mint TX sent (crash here → retry sees submitted, no double-mint)
  const timestamp = new Date().toISOString();
  await ctx.replayStore.markProcessed(replayKey, {
    burnTxHash,
    txHash: mintResult.txHash,
    sourceDomain,
    destinationAddress: stellarDestination,
    timestamp,
    status: 'submitted',
  });

  // Decimal conversion (6 -> 7 decimals) and dust routing
  // B7: on a Fast transfer the forwarder mints `amount - feeExecuted` (the source-side
  // fee was already taken), so the receipt must report the net credited amount — not
  // the gross burn amount. `dust` stays structurally zero for the exact EVM→Stellar ×10.
  const { stellarAmount, dust } = convert6to7(amount - feeExecuted);

  const effectiveDustCollector = resolveDustCollector({
    dest: stellarDestination,
    param: params.dustCollectorAddress,
    cfg: ctx.defaultDustCollector,
  });

  // M4: validate resolved dust collector is valid StrKey when dust is non-zero
  if (dust > 0n && !StrKey.isValidEd25519PublicKey(effectiveDustCollector)) {
    throw new InvalidConfigError(`dustCollectorAddress must be a valid G... StrKey, got: "${effectiveDustCollector}"`);
  }

  // C5: Mark 'settled' after post-mint work completes (full record with amount/dust)
  const record: SettlementRecord = {
    burnTxHash,
    txHash: mintResult.txHash,
    amount: stellarAmount,
    dust,
    sourceDomain,
    destinationAddress: stellarDestination,
    timestamp,
    status: 'settled',
  };
  await ctx.replayStore.markProcessed(replayKey, record);

  // Emit lifecycle events
  ctx.emitter.emit('onSettled', {
    amount: stellarAmount,
    dust,
    txHash: mintResult.txHash,
    sourceDomain,
    destinationAddress: stellarDestination,
    timestamp,
    burnTxHash,
    hook,
  });

  if (dust > 0n) {
    ctx.emitter.emit('onDustCollected', {
      amount: dust,
      collector: effectiveDustCollector,
      burnTxHash,
    });
  }

  ctx.logger.info('Transfer settled successfully', {
    burnTxHash,
    mintTxHash: mintResult.txHash,
    stellarAmount: stellarAmount.toString(),
  });

  return {
    amount: stellarAmount,
    dust,
    txHash: mintResult.txHash,
    settled: true,
    hook,
    finality,
    fee,
  };
}
