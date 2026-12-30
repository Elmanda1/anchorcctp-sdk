import { createHash } from 'node:crypto';
import { TransactionBuilder, scValToNative, xdr as stellarXdr } from '@stellar/stellar-sdk';
import { AttestationClient, resolveAttestationBaseUrl } from '../attestation/index.js';
import { fetchTransferFee } from '../attestation/fees.js';
import { resolveMaxFee } from '../evm/burn.js';
import { encodeHookData, type HookMetadata } from '../hooks/index.js';
import {
  AnchorCCTPError,
  BurnFailedError,
  DestinationMintError,
  IdempotencyConflictError,
  InvalidConfigError,
} from '../errors/index.js';
import type { AnchorCCTPEventEmitter } from '../events/index.js';
import type { SignerCallback, SorobanTransport } from '../forwarder/index.js';
import type { Logger } from '../logger/index.js';
import { confirmDelays } from '../internal/confirm-schedule.js';
import { planSend, type SendPlan } from './plan.js';
import type { OutboundRecord, OutboundStore } from './store.js';
import { buildAllowanceQueryXdr, buildApproveXdr, buildDepositForBurnXdr } from './xdr.js';

const STELLAR_DOMAIN_ID = 27;

export interface DestinationMinter {
  mint(message: string, attestation: string): Promise<{ txHash: string }>;
}

export interface SendParams {
  amountStroops: bigint;
  destinationDomain: number;
  mintRecipient: string;
  destinationCaller?: string;
  mode?: 'standard' | 'fast';
  /** Cap on the CCTP fee in 6-dp base units. When omitted it is sized from the Iris quote. */
  maxFee?: bigint;
  /** Buffer added to the quoted minimum fee when maxFee is omitted. Defaults to 1 bp. */
  feeBufferBps?: number;
  /** AnchorCCTP metadata carried in hookData; omitted means a plain deposit_for_burn. */
  metadata?: HookMetadata;
  idempotencyKey: string;
  sourceAccount: string;
  signer: SignerCallback;
  destinationMinter?: DestinationMinter;
}

export interface SendResult {
  idempotencyKey: string;
  status: 'burned' | 'attested' | 'minted';
  burnTxHash: string;
  cctpAmount: bigint;
  dustStroops: bigint;
  maxFee: bigint;
  message?: string;
  attestation?: string;
  mintTxHash?: string;
  destinationDomain: number;
}

export interface SendContext {
  network: 'testnet' | 'mainnet';
  networkPassphrase: string;
  rpc: SorobanTransport;
  attestationClient: AttestationClient;
  outboundStore: OutboundStore;
  emitter: AnchorCCTPEventEmitter;
  logger: Logger;
  confirmMaxAttempts?: number;
  confirmPollMs?: number;
  /** Iris base URL for the fee quote; defaults to the sandbox/mainnet URL for `network`. */
  irisBaseUrl?: string;
  /** Injectable fetch for the fee quote. */
  fetchImpl?: typeof fetch;
}

function encodeMetadata(metadata: HookMetadata | undefined): Buffer {
  return metadata ? Buffer.from(encodeHookData({ metadata }).slice(2), 'hex') : Buffer.alloc(0);
}

function fingerprintParams(params: SendParams, network: string, hookData: Buffer): string {
  // Fingerprint what the caller supplied (maxFee, else feeBufferBps), never the live quote:
  // the quote moves between retries and must not turn a retry into an idempotency conflict.
  return createHash('sha256')
    .update(
      JSON.stringify({
        network,
        amountStroops: params.amountStroops.toString(),
        destinationDomain: params.destinationDomain,
        mintRecipient: params.mintRecipient,
        destinationCaller: params.destinationCaller ?? '',
        mode: params.mode ?? 'standard',
        maxFee: params.maxFee === undefined ? '' : params.maxFee.toString(),
        feeBufferBps: params.maxFee === undefined ? (params.feeBufferBps ?? null) : null,
        hookData: hookData.toString('hex'),
        sourceAccount: params.sourceAccount,
      })
    )
    .digest('hex');
}

function toResult(record: OutboundRecord): SendResult {
  return {
    idempotencyKey: record.idempotencyKey,
    status: record.status === 'pending' ? 'burned' : record.status,
    burnTxHash: record.burnTxHash ?? '',
    cctpAmount: record.cctpAmount,
    dustStroops: record.dustStroops,
    maxFee: record.maxFee,
    ...(record.message === undefined ? {} : { message: record.message }),
    ...(record.attestation === undefined ? {} : { attestation: record.attestation }),
    ...(record.mintTxHash === undefined ? {} : { mintTxHash: record.mintTxHash }),
    destinationDomain: record.destinationDomain,
  };
}

const DEFAULT_CONFIRM_POLL_MS = 2000;
/** Least total wait when neither confirmation option is set on the context. */
const DEFAULT_CONFIRM_WINDOW_MS = 40_000;

function inspectSigned(
  signedXdr: string,
  passphrase: string
): { hash: string; maxTimeSec: number; sequence: string } {
  const tx = TransactionBuilder.fromXDR(signedXdr, passphrase);
  const inner = 'innerTransaction' in tx ? tx.innerTransaction : tx;
  const maxTime = Number(inner.timeBounds?.maxTime ?? 0);
  if (!Number.isFinite(maxTime) || maxTime <= 0) {
    throw new InvalidConfigError('burn transaction must carry a bounded timebounds.maxTime');
  }
  return { hash: tx.hash().toString('hex'), maxTimeSec: maxTime, sequence: inner.sequence };
}

/**
 * The signer is caller-supplied and untrusted. A signature does not change a transaction hash,
 * so requiring the signed hash to equal the assembled hash proves the signer only added
 * signatures: same source, sequence, operations, fee and timebounds. Fee-bump envelopes wrap
 * another transaction and are refused outright.
 */
function assertSignedMatchesAssembled(
  assembledXdr: string,
  signedXdr: string,
  passphrase: string,
  key: string,
  label: string
): void {
  const reject = (why: string): never => {
    throw new BurnFailedError(key, `signer returned a different transaction for the ${label}: ${why}`);
  };
  let assembled: ReturnType<typeof TransactionBuilder.fromXDR>;
  let signed: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    assembled = TransactionBuilder.fromXDR(assembledXdr, passphrase);
    signed = TransactionBuilder.fromXDR(signedXdr, passphrase);
  } catch {
    return reject('the signed envelope could not be parsed');
  }
  if ('innerTransaction' in signed || 'innerTransaction' in assembled) {
    return reject('fee-bump envelopes are not accepted');
  }
  if (signed.hash().toString('hex') !== assembled.hash().toString('hex')) {
    return reject('its hash differs from the assembled transaction');
  }
}

function withoutBurn(record: OutboundRecord): OutboundRecord {
  const copy: OutboundRecord = { ...record, updatedAt: new Date().toISOString() };
  delete copy.burnTxHash;
  delete copy.burnValidUntil;
  delete copy.burnSequence;
  return copy;
}

/** The pinned slot is spent (its tx applied), so the next flow is free to take a fresh sequence. */
function withoutPin(record: OutboundRecord): OutboundRecord {
  const copy: OutboundRecord = { ...record };
  delete copy.rebuildFromSequence;
  return copy;
}

async function clearBurn(ctx: SendContext, record: OutboundRecord): Promise<OutboundRecord> {
  const cleared = withoutBurn(record);
  await ctx.outboundStore.put(cleared);
  return cleared;
}

/** Polls getTransaction; a thrown RPC error propagates and leaves the persisted hash in place. */
async function confirmBurn(
  ctx: SendContext,
  hash: string
): Promise<'SUCCESS' | 'FAILED' | 'UNCONFIRMED'> {
  const delays =
    ctx.confirmMaxAttempts === undefined && ctx.confirmPollMs === undefined
      ? [...confirmDelays(DEFAULT_CONFIRM_POLL_MS, DEFAULT_CONFIRM_WINDOW_MS)]
      : undefined;
  const maxAttempts = ctx.confirmMaxAttempts ?? (delays ? delays.length + 1 : 20);
  const pollMs = ctx.confirmPollMs ?? DEFAULT_CONFIRM_POLL_MS;
  for (let i = 0; i < maxAttempts; i++) {
    const txStatus = (await ctx.rpc.getTransaction(hash)).status;
    if (txStatus === 'SUCCESS') return 'SUCCESS';
    if (txStatus === 'FAILED') return 'FAILED';
    const delayMs = delays?.[i] ?? pollMs;
    if (i < maxAttempts - 1 && delayMs > 0) await sleep(delayMs);
  }
  return 'UNCONFIRMED';
}

/**
 * A pending record that already has a burn hash was submitted earlier. Never build a new
 * burn until that one has landed (continue), FAILED (it consumed its sequence without moving
 * funds, so rebuild), or is proven never to have applied.
 *
 * The proof is the source account sequence: a tx with sequence S applies only while the
 * account's current sequence is S-1, and once anything consumes S it can never apply. So if
 * the current sequence is still below S, the old burn has not applied. But it may still land
 * before the rebuild reads the sequence again, so the record keeps the old hash in
 * priorBurnHashes and sets rebuildFromSequence = S: the rebuilt flow's first tx must take
 * exactly S (freshSequence enforces it), so at most one of the two can ever apply. Neither the
 * local clock nor RPC history (which is pruned) is trusted. Any unreadable state fails closed.
 */
async function resolvePriorBurn(
  record: OutboundRecord,
  ctx: SendContext,
  key: string,
  sourceAccount: string
): Promise<OutboundRecord> {
  const hash = record.burnTxHash ?? '';
  let status: string;
  try {
    status = (await ctx.rpc.getTransaction(hash)).status;
  } catch {
    throw new BurnFailedError(
      key,
      `could not read the status of earlier burn ${hash}; retry later with the same idempotencyKey (it will not re-burn)`
    );
  }
  if (status === 'SUCCESS') {
    const burned: OutboundRecord = {
      ...withoutPin(record),
      status: 'burned',
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(burned);
    ctx.emitter.emit('onSendBurned', {
      idempotencyKey: burned.idempotencyKey,
      burnTxHash: hash,
      destinationDomain: burned.destinationDomain,
      cctpAmount: burned.cctpAmount,
      dustStroops: burned.dustStroops,
    });
    return burned;
  }
  if (status === 'FAILED') {
    // A FAILED tx still consumed its sequence, so any pinned slot is spent.
    return clearBurn(ctx, withoutPin(record));
  }
  let current: bigint | undefined;
  let burnSeq: bigint | undefined;
  try {
    if (record.burnSequence !== undefined && ctx.rpc.getAccountSequence) {
      burnSeq = BigInt(record.burnSequence);
      current = BigInt(await ctx.rpc.getAccountSequence(sourceAccount));
    }
  } catch {
    current = undefined;
  }
  if (current === undefined || burnSeq === undefined) {
    throw new BurnFailedError(
      key,
      `earlier burn ${hash} is not confirmed and its account sequence could not be checked (valid until ${record.burnValidUntil ?? 'unknown'}); retry later with the same idempotencyKey (it will not re-burn)`
    );
  }
  if (current < burnSeq) {
    // Not applied yet, but it may still land. Keep its hash and pin the rebuild to its slot.
    return clearBurn(ctx, {
      ...record,
      priorBurnHashes: [...(record.priorBurnHashes ?? []), hash],
      rebuildFromSequence: record.burnSequence,
    });
  }
  throw new BurnFailedError(
    key,
    `sequence consumed but RPC has no record of burn ${hash}; check it on a Stellar explorer/Horizon before retrying; this send will not rebuild automatically`
  );
}

const APPROVE_EXPIRY_LEDGERS = 1000;

/**
 * Reads the account sequence. With `pinTo` (a rebuild after a sequence check) the account must
 * be at exactly `pinTo - 1`, so the next tx takes the old burn's slot; anything else means the
 * old burn may have landed and a human must reconcile, so nothing is submitted.
 */
async function freshSequence(
  params: SendParams,
  ctx: SendContext,
  pinTo?: string
): Promise<string> {
  const seq = ctx.rpc.getAccountSequence
    ? await ctx.rpc.getAccountSequence(params.sourceAccount)
    : undefined;
  if (!seq) {
    throw new InvalidConfigError('SorobanTransport.getAccountSequence is required for send()');
  }
  if (pinTo !== undefined && BigInt(seq) !== BigInt(pinTo) - 1n) {
    throw new BurnFailedError(
      params.idempotencyKey,
      `account sequence ${seq} no longer matches the earlier burn's slot ${pinTo}; the earlier burn may have landed. Check it on a Stellar explorer/Horizon (see priorBurnHashes in the outbound record) before retrying; this send will not rebuild automatically`
    );
  }
  return seq;
}

/** Reads an i128 from a simulation's `result.retval` (ScVal object or base64); null when unreadable. */
function readI128Retval(sim: unknown): bigint | null {
  const retval = (sim as { result?: { retval?: unknown } } | undefined)?.result?.retval;
  if (retval === undefined || retval === null) return null;
  try {
    const sc =
      typeof retval === 'string'
        ? stellarXdr.ScVal.fromXDR(retval, 'base64')
        : (retval as stellarXdr.ScVal);
    const native: unknown = scValToNative(sc);
    return typeof native === 'bigint' ? native : null;
  } catch {
    return null;
  }
}

/**
 * Circle's TokenMessengerMinter pulls USDC with transfer_from, so the sender must approve it
 * first. Submits an approve for exactly the burn amount (bounded expiry) only when the current
 * allowance is short.
 */
async function ensureAllowance(
  params: SendParams,
  ctx: SendContext,
  plan: SendPlan,
  record: OutboundRecord
): Promise<OutboundRecord> {
  const key = params.idempotencyKey;
  const burnAmount = plan.cctpAmount * 10n;
  const common = {
    plan,
    sourceAccount: params.sourceAccount,
    networkPassphrase: ctx.networkPassphrase,
  };

  const querySim = await ctx.rpc.simulateTransaction(
    buildAllowanceQueryXdr({ ...common, sourceSequence: await freshSequence(params, ctx) })
  );
  const queryErr = (querySim as { error?: string } | undefined)?.error;
  if (queryErr) throw new BurnFailedError(key, `allowance query: ${queryErr}`);
  const allowance = readI128Retval(querySim);
  if (allowance === null) {
    throw new BurnFailedError(key, 'allowance query returned an unreadable result');
  }
  if (allowance >= burnAmount) return record;

  if (!ctx.rpc.getLatestLedger) {
    throw new InvalidConfigError(
      'SorobanTransport.getLatestLedger is required for send() when a USDC approve is needed'
    );
  }
  // If a rebuild is pending, the approve is the first tx and takes the old burn's slot.
  const approveXdr = buildApproveXdr({
    ...common,
    sourceSequence: await freshSequence(params, ctx, record.rebuildFromSequence),
    expirationLedger: (await ctx.rpc.getLatestLedger()) + APPROVE_EXPIRY_LEDGERS,
  });
  const sim = await ctx.rpc.simulateTransaction(approveXdr);
  const simErr = (sim as { error?: string } | undefined)?.error;
  if (simErr) throw new BurnFailedError(key, `approve simulate: ${simErr}`);
  const assembledApprove = ctx.rpc.assembleTransaction(approveXdr, sim);
  const signed = await params.signer(assembledApprove);
  assertSignedMatchesAssembled(assembledApprove, signed, ctx.networkPassphrase, key, 'approve');
  const sent = await ctx.rpc.sendTransaction(signed);
  if ((sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') || !sent.hash) {
    throw new BurnFailedError(key, `approve send status=${sent.status}`);
  }
  const outcome = await confirmBurn(ctx, sent.hash);
  let next = record;
  if (outcome !== 'UNCONFIRMED' && record.rebuildFromSequence !== undefined) {
    // SUCCESS or FAILED both consumed the slot, so the old burn can never apply.
    next = { ...withoutPin(record), updatedAt: new Date().toISOString() };
    await ctx.outboundStore.put(next);
  }
  if (outcome !== 'SUCCESS') {
    throw new BurnFailedError(key, `approve transaction ${sent.hash} ${outcome.toLowerCase()}`);
  }
  return next;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Burns USDC on Stellar via TokenMessengerMinterV2.deposit_for_burn, polls Iris v2
 * for the outbound attestation, and optionally mints on the destination chain.
 * Idempotent per `idempotencyKey`: resumes from the persisted state without re-burning.
 */
export async function send(params: SendParams, ctx: SendContext): Promise<SendResult> {
  if (!params.idempotencyKey) {
    throw new InvalidConfigError('idempotencyKey is required for outbound send()');
  }
  if (typeof ctx.outboundStore.lock !== 'function') {
    throw new InvalidConfigError(
      'outboundStore.lock is missing: without an exclusive lock two send() calls with the same idempotencyKey can both burn. Implement lock(idempotencyKey) returning a release function, or null when the key is already held.'
    );
  }

  const hookData = encodeMetadata(params.metadata);
  const planInput = {
    amountStroops: params.amountStroops,
    destinationDomain: params.destinationDomain,
    mintRecipient: params.mintRecipient,
    destinationCaller: params.destinationCaller,
    mode: params.mode,
    hookData,
    sourceAccount: params.sourceAccount,
    network: ctx.network,
  };
  let plan: SendPlan;
  if (params.maxFee === undefined) {
    // Validate everything first (throws on a bad amount/domain/recipient) so no quote is
    // fetched for a send that cannot go out, then size the cap on the canonical 6-dp amount.
    const draft = planSend({ ...planInput, maxFee: 0n });
    const quote = await fetchTransferFee(STELLAR_DOMAIN_ID, params.destinationDomain, {
      mode: 'standard',
      baseUrl: ctx.irisBaseUrl ?? resolveAttestationBaseUrl(ctx.network),
      ...(ctx.fetchImpl ? { fetch: ctx.fetchImpl } : {}),
    });
    const maxFee = resolveMaxFee(
      draft.cctpAmount,
      quote.minimumFeeBps,
      params.feeBufferBps === undefined ? {} : { bufferBps: params.feeBufferBps }
    );
    plan = planSend({ ...planInput, maxFee });
  } else {
    plan = planSend({ ...planInput, maxFee: params.maxFee });
  }

  const release = await ctx.outboundStore.lock(params.idempotencyKey);
  if (release === null) {
    throw new BurnFailedError(
      params.idempotencyKey,
      'another send() with this idempotencyKey is in progress; wait for it to finish, then retry with the same key'
    );
  }
  try {
    return await sendLocked(params, ctx, plan, hookData);
  } finally {
    release();
  }
}

async function sendLocked(
  params: SendParams,
  ctx: SendContext,
  plan: SendPlan,
  hookData: Buffer
): Promise<SendResult> {
  const fp = fingerprintParams(params, ctx.network, hookData);
  let record = await ctx.outboundStore.get(params.idempotencyKey);

  if (record && record.paramsFingerprint !== fp) {
    throw new IdempotencyConflictError(params.idempotencyKey);
  }

  if (!record) {
    record = {
      idempotencyKey: params.idempotencyKey,
      paramsFingerprint: fp,
      status: 'pending',
      cctpAmount: plan.cctpAmount,
      dustStroops: plan.dustStroops,
      maxFee: plan.maxFee,
      destinationDomain: plan.destinationDomain,
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);
  }

  if (record.status === 'minted') {
    return toResult(record);
  }

  if (record.status === 'pending' && record.burnTxHash) {
    record = await resolvePriorBurn(
      record,
      ctx,
      params.idempotencyKey,
      params.sourceAccount
    );
  }

  if (record.status === 'pending') {
    record = await ensureAllowance(params, ctx, plan, record);

    // Fetched after any approve so the burn uses the next sequence. If the approve did not take
    // the old burn's slot (no approve needed), the burn must.
    const seq = await freshSequence(params, ctx, record.rebuildFromSequence);

    const xdr = buildDepositForBurnXdr({
      plan,
      sourceAccount: params.sourceAccount,
      sourceSequence: seq,
      networkPassphrase: ctx.networkPassphrase,
    });

    let effectiveXdr = xdr;
    let sim = await ctx.rpc.simulateTransaction(effectiveXdr);
    const simErr = (sim as { error?: string } | undefined)?.error;
    if (simErr) {
      throw new BurnFailedError(params.idempotencyKey, `simulate: ${simErr}`);
    }

    const preamble = (sim as { restorePreamble?: unknown } | undefined)?.restorePreamble;
    if (preamble && ctx.rpc.restoreFootprint) {
      effectiveXdr = await ctx.rpc.restoreFootprint(effectiveXdr);
      sim = await ctx.rpc.simulateTransaction(effectiveXdr);
      const retryErr = (sim as { error?: string } | undefined)?.error;
      if (retryErr) {
        throw new BurnFailedError(params.idempotencyKey, `simulate: ${retryErr}`);
      }
    }

    const assembled = ctx.rpc.assembleTransaction(effectiveXdr, sim);
    const signed = await params.signer(assembled);
    assertSignedMatchesAssembled(
      assembled,
      signed,
      ctx.networkPassphrase,
      params.idempotencyKey,
      'burn'
    );

    // Persist the tx hash and validity window BEFORE submitting, so a crash after
    // sendTransaction can never lead to a second burn.
    const {
      hash: burnHash,
      maxTimeSec,
      sequence: burnSequence,
    } = inspectSigned(signed, ctx.networkPassphrase);
    record = {
      ...record,
      burnTxHash: burnHash,
      burnValidUntil: new Date(maxTimeSec * 1000).toISOString(),
      burnSequence,
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);

    let sent = await ctx.rpc.sendTransaction(signed);
    if (sent.status === 'TRY_AGAIN_LATER') {
      await sleep(1000);
      sent = await ctx.rpc.sendTransaction(signed);
    }
    if (sent.status === 'ERROR') {
      // Definitively rejected: it can never land, so the next attempt may rebuild. It never
      // entered the ledger, so it did not consume a pinned slot: keep rebuildFromSequence.
      await clearBurn(ctx, record);
      throw new BurnFailedError(params.idempotencyKey, `send status=${sent.status}`);
    }
    if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
      throw new BurnFailedError(params.idempotencyKey, `send status=${sent.status}`);
    }

    const outcome = await confirmBurn(ctx, burnHash);
    if (outcome === 'FAILED') {
      await clearBurn(ctx, withoutPin(record));
      throw new BurnFailedError(params.idempotencyKey, 'burn transaction FAILED on Stellar');
    }
    if (outcome === 'UNCONFIRMED') {
      throw new BurnFailedError(
        params.idempotencyKey,
        `burn transaction ${burnHash} unconfirmed; it may still land. Retry send() with the same idempotencyKey (it will not re-burn)`
      );
    }

    record = {
      ...withoutPin(record),
      status: 'burned',
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);
    ctx.emitter.emit('onSendBurned', {
      idempotencyKey: record.idempotencyKey,
      burnTxHash: burnHash,
      destinationDomain: record.destinationDomain,
      cctpAmount: record.cctpAmount,
      dustStroops: record.dustStroops,
    });
  }

  if (record.status === 'burned') {
    const att = await ctx.attestationClient.pollAttestationByTx(
      STELLAR_DOMAIN_ID,
      record.burnTxHash ?? '',
      undefined,
      { expectedDestinationDomain: record.destinationDomain }
    );
    record = {
      ...record,
      status: 'attested',
      message: att.message,
      attestation: att.attestation ?? att.signature,
      updatedAt: new Date().toISOString(),
    };
    await ctx.outboundStore.put(record);
    ctx.emitter.emit('onSendAttested', {
      idempotencyKey: record.idempotencyKey,
      burnTxHash: record.burnTxHash ?? '',
      destinationDomain: record.destinationDomain,
      message: att.message,
    });
  }

  if (record.status === 'attested' && params.destinationMinter) {
    try {
      const minted = await params.destinationMinter.mint(
        record.message ?? '',
        record.attestation ?? ''
      );
      record = {
        ...record,
        status: 'minted',
        mintTxHash: minted.txHash,
        updatedAt: new Date().toISOString(),
      };
      await ctx.outboundStore.put(record);
    } catch (err: unknown) {
      if (err instanceof AnchorCCTPError) throw err;
      throw new DestinationMintError(
        record.destinationDomain,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  ctx.logger.info('Outbound CCTP send completed', {
    idempotencyKey: record.idempotencyKey,
    status: record.status,
    burnTxHash: record.burnTxHash,
  });

  return toResult(record);
}
