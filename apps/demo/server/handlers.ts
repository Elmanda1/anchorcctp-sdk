// apps/demo/server/handlers.ts
// Framework-free receive handlers (spec §4): plain (input, deps) → { status, body }.
// Both the local Node server (serve.ts / serve.cjs) and the Vercel wrappers (Task 9)
// call these; neither the request nor the response object leaks in here.
// ponytail: server-only module — never bundled for browser.

import { Networks, StrKey, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  assertSupportedDomain,
  buildAllowanceQueryXdr,
  buildApproveXdr,
  buildDepositForBurnXdr,
  convert6to7,
  decodeCctpMessage,
  encodeHookData,
  fetchTransferFee,
  normalizeBurnTxHash,
  planSend,
  resolveMaxFee,
  AttestationClient,
  AttestationRequestError,
  AttestationTimeoutError,
  AttestationVerificationError,
  DestinationNotSupportedError,
  FastTransferUnsupportedError,
  HookDataError,
  FeeUnavailableError,
  InvalidAddressError,
  InvalidAmountError,
  InvalidBurnHashError,
  InvalidDomainError,
  MintFailedError,
  MintUnconfirmedError,
  ReplayStoreError,
  ReplayTransferError,
} from '@anchor-cctp/core-sdk';
import type {
  IReplayStoreAdapter,
  SendPlan,
  ReceiveParams,
  ReceiveResult,
  SettlementRecord,
  SorobanTransport,
  TransferFee,
} from '@anchor-cctp/core-sdk';
import { ParamError, parseAmountBase6, preNormalizeHash, validateEventParams } from './events.js';
import type {
  BucketStore,
  FeeCache,
  FeeCacheEntry,
  IntentStore,
  LockStore,
  SendIntent,
  SendIntentStore,
  StoredIntent,
} from './kv.js';
import { DEFAULT_FAST_WINDOW_MS, FEE_CACHE_TTL_MS, SEND_LOCK_TTL_MS, SETTLE_LOCK_TTL_MS } from './kv.js';

// ─── Public constants ────────────────────────────────────────────────────────

/** One Iris fetch per status call, hard-capped — a status poll must never hang a function. */
export const IRIS_TIMEOUT_MS = 10_000;

/** Iris `delayReason` values meaning Fast is not on offer. */
const FAST_DELAY_REASONS: ReadonlySet<string> = new Set([
  'insufficient_fee',
  'amount_above_max',
  'insufficient_allowance_available',
]);

/** Host origins the deployment-specific CSP allows connections to (spec §6/§9). */
export interface CspOptions {
  /** Deployed API origin (Vercel) — the browser posts initiate/settle straight to it. */
  apiOrigin?: string;
  /** Circle Iris base URL (attestation + fee quotes). */
  irisBaseUrl?: string;
  horizonUrl?: string;
  sorobanRpcUrl?: string;
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * The single CSP definition, consumed by the handlers and by `serve.ts` — one place to
 * drift, not two. `connect-src` is extended to exactly the origins this deployment
 * talks to (deployed API origin + Iris + Horizon/RPC); `https://*.stellar.org` stays
 * for the wallet kit. Callers pass their own env-derived URLs; the no-argument form is
 * the local/dev default.
 */
export function buildCsp(opts: CspOptions = {}): string {
  const connect = new Set(["'self'", 'https://*.stellar.org']);
  for (const url of [opts.apiOrigin, opts.irisBaseUrl, opts.horizonUrl, opts.sorobanRpcUrl]) {
    const origin = originOf(url);
    if (origin) connect.add(origin);
  }
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${[...connect].join(' ')}`,
  ].join('; ');
}

export const CSP = buildCsp();
export const NO_STORE = 'no-store, no-cache, must-revalidate';

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'Cache-Control': NO_STORE,
  'X-Content-Type-Options': 'nosniff',
};

/** Origin allowlist for the browser XHR path (intent binding is the real auth). */
export const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:3000',
  'https://demo.anchorcctp.com',
];

/**
 * Only EVM domain 6 (Base) is reachable from the demo. Solana's domain 5 passes the
 * core registry but base58 signatures break the 0x-hex burn-hash contract, so the
 * allow-list lives at the edge.
 */
export const EVM_SOURCE_DOMAIN = 6;

/** Well past the mint transaction's 180s validity (core forwarder TX_VALIDITY_SECONDS). */
const MINT_EXPIRED_AFTER_MS = 10 * 60_000;

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ApiInput {
  ip?: string;
  origin?: string;
  [key: string]: unknown;
}

export interface HandlerResult {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

export interface SettleTransport {
  sponsorAccount: string;
  rpc: SorobanTransport;
  readSequence: () => Promise<string>;
  /** Deployment passphrase — threaded so a mainnet adapter never builds testnet XDR. */
  networkPassphrase?: string;
}

export interface HandlerDeps {
  intents: IntentStore;
  replay: IReplayStoreAdapter;
  locks: LockStore;
  buckets: BucketStore;
  feeCache: FeeCache;
  cctp: { receive(params: ReceiveParams, ctx?: unknown): Promise<ReceiveResult> };
  /** Server clock. `elapsedMs`/`degraded` derive from this, never from a client value. */
  now?: () => number;
  /** Iris base URL. Absent ⇒ no cross-network default: status stays attesting, fees 503. */
  attestationBaseUrl?: string;
  fetch?: typeof fetch;
  newIntentId?: () => string;
  maxMintBase6?: bigint;
  allowedOrigins?: string[];
  fastWindowMs?: number;
  /** Sponsor + Soroban transport + live sequence reader for the mint. */
  settleTransport?: SettleTransport;
  /** Outbound send intents (Stellar -> Base). Absent ⇒ the send API answers 503. */
  sendIntents?: SendIntentStore;
  /** Confirmation polling for a relayed outbound transaction. Defaults: 20 polls, 1500 ms. */
  sendConfirm?: { maxAttempts: number; pollMs: number };
}

interface AttestationProbe {
  /**
   * Iris requests actually issued by this invocation (0 = skipped). Not a poll
   * counter — the status frame's `attempt` mirrors this, and the UI's "attempt N"
   * count belongs to the client (spec §7/Task 10).
   */
  attempt: number;
  attestationReady: boolean;
  finalityThresholdExecuted?: number;
  delayReason?: string | null;
  /** From the attested message (base-6). Absent when it does not decode. */
  minted?: AttestedAmounts;
}

interface AttestedAmounts {
  amount: bigint;
  feeExecuted: bigint;
}

// ─── Small helpers ───────────────────────────────────────────────────────────

const SECRET_RE = /S[A-Z2-7]{55}/g;

/** No secret ever reaches a client body or a log line. Shared with serverless.ts. */
export function redact(raw: string): string {
  return raw.replace(SECRET_RE, '[redacted]').slice(0, 300);
}

function nowMs(deps: HandlerDeps): number {
  return deps.now ? deps.now() : Date.now();
}

/**
 * Client IP for rate buckets. Only Vercel's trusted `x-real-ip` is honoured —
 * `x-forwarded-for` is client-appendable and would let a caller pick bucket keys.
 */
export function trustedClientIp(
  headers: Record<string, string | string[] | undefined>,
  fallback = 'unknown',
): string {
  const real = headers['x-real-ip'];
  const value = Array.isArray(real) ? real[0] : real;
  return value && value.length > 0 ? value : fallback;
}

function ok(status: number, body: unknown): HandlerResult {
  return { status, body, headers: SECURITY_HEADERS };
}

/** `String(value)` semantics for untrusted input, without invoking arbitrary `toString` on objects. */
function looseString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join(',');
  if (typeof value === 'object' && value !== null) return Object.prototype.toString.call(value);
  return String(value);
}

function fail(status: number, code: string, remediation: string, cause?: unknown): HandlerResult {
  const detail =
    cause === undefined ? undefined : redact(cause instanceof Error ? cause.message : looseString(cause));
  return {
    status,
    body: { error: { code, remediation, ...(detail ? { detail } : {}) } },
    headers: SECURITY_HEADERS,
  };
}

/** Maps a validator throw (`'400 <remediation>'`) to a 400 INVALID_PARAMS. */
function invalidParams(err: unknown): HandlerResult {
  if (err instanceof InvalidDomainError) {
    return fail(400, 'INVALID_PARAMS', `sourceDomain ${String(err.domainId)} is not supported.`);
  }
  const raw = err instanceof Error ? err.message : 'bad request';
  return fail(400, 'INVALID_PARAMS', redact(raw.replace(/^400\s*/, '')));
}

interface Receipt {
  /** Omitted when unknown: a wrong figure is worse than none. */
  stellarAmount?: string;
  mintTxHash: string;
}

function receiptOf(record: SettlementRecord): Receipt {
  return {
    ...(record.amount === undefined ? {} : { stellarAmount: String(record.amount) }),
    mintTxHash: record.txHash,
  };
}

/**
 * Intent IDs are lookup keys, not secrets — but a guessable one would let a third
 * party settle a pending burn, so they come from the CSPRNG (this repo's security
 * tripwire forbids the weak float PRNG anywhere in the server path).
 */
function defaultIntentId(): string {
  return `int_${globalThis.crypto.randomUUID()}`;
}

interface StatusParams {
  address: string;
  burnTxHash: string;
  amount: bigint;
}

/**
 * Status query validation: `burnTxHash` + `address` + `amount` only. `sourceDomain`
 * is deliberately NOT a param — it is read from the KV intent so a caller cannot
 * steer the Iris lookup or probe arbitrary domains.
 */
function validateStatusParams(input: ApiInput): StatusParams {
  const address = typeof input.address === 'string' ? input.address.trim() : '';
  const hashRaw = typeof input.burnTxHash === 'string' ? input.burnTxHash.trim() : '';
  const amountRaw = typeof input.amount === 'string' ? input.amount.trim() : '';

  if (!address) throw new ParamError('400 address is required');
  if (!hashRaw) throw new ParamError('400 burnTxHash is required');
  if (!amountRaw) throw new ParamError('400 amount is required');
  // Spec §4: the receive contract takes a `G…` account or a `C…` contract recipient.
  if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
    throw new ParamError('400 address must be a valid G... account or C... contract StrKey');
  }

  return {
    address,
    burnTxHash: normalizeBurnTxHash(preNormalizeHash(hashRaw)),
    amount: parseAmountBase6(amountRaw),
  };
}

// ─── Iris probe (single fetch, never mints) ──────────────────────────────────

function attestedAmounts(message: string | undefined): AttestedAmounts | undefined {
  if (typeof message !== 'string') return undefined;
  try {
    const { amount, feeExecuted } = decodeCctpMessage(message);
    return feeExecuted < amount ? { amount, feeExecuted } : undefined;
  } catch {
    return undefined;
  }
}

/** What the forwarder credits, in Stellar's 7 decimals: the burn less the executed fee. */
function netStellarAmount({ amount, feeExecuted }: AttestedAmounts): bigint {
  return convert6to7(amount - feeExecuted).stellarAmount;
}

/**
 * One Iris v2 message read for a burn. The base URL is server-side config — a
 * caller can never steer the host, and the domain comes from the KV intent.
 */
async function probeAttestation(
  deps: HandlerDeps,
  sourceDomain: number,
  burnTxHash: string,
): Promise<AttestationProbe> {
  const base = (deps.attestationBaseUrl ?? '').replace(/\/+$/, '');
  const doFetch = deps.fetch ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!base || !doFetch) return { attempt: 0, attestationReady: false };

  const url = `${base}/v2/messages/${String(sourceDomain)}?transactionHash=${encodeURIComponent(burnTxHash)}`;
  try {
    const res = await doFetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(IRIS_TIMEOUT_MS),
    });
    if (!res.ok) return { attempt: 1, attestationReady: false };
    const data = (await res.json()) as {
      messages?: {
        status?: string;
        attestation?: string;
        message?: string;
        delayReason?: string | null;
        decodedMessage?: {
          finalityThresholdExecuted?: number | string | null;
          delayReason?: string | null;
        };
      }[];
    } | null;
    const message = data?.messages?.[0];
    if (!message) return { attempt: 1, attestationReady: false };
    const executed = message.decodedMessage?.finalityThresholdExecuted;
    const attestation = message.attestation;
    const minted = attestedAmounts(message.message);
    return {
      ...(minted === undefined ? {} : { minted }),
      attempt: 1,
      attestationReady:
        message.status === 'complete' &&
        typeof attestation === 'string' &&
        attestation.length > 2 &&
        attestation !== 'PENDING',
      ...(executed === undefined || executed === null
        ? {}
        : { finalityThresholdExecuted: Number(executed) }),
      delayReason: message.delayReason ?? message.decodedMessage?.delayReason ?? null,
    };
  } catch {
    // Timeout/down/protocol error: report "still attesting" — never mint on a guess.
    return { attempt: 1, attestationReady: false };
  }
}

/**
 * Starts a read ahead of the point where its result is needed. An earlier answer may
 * make it irrelevant, so a failure surfaces only if the caller awaits it; a
 * synchronous throw becomes a rejection.
 */
function startRead<T>(read: () => Promise<T>): Promise<T> {
  const pending = (async () => read())();
  pending.catch(() => undefined);
  return pending;
}

// ─── POST /api/receive/initiate ──────────────────────────────────────────────

/**
 * Records a mint intent: hash bound to address + amount + mode (first write wins),
 * TTL 24h. Origin is checked only when an allowlist is configured (the browser path
 * — spoofable via curl, which is why the intent binding is the real authorization).
 */
export async function handleInitiate(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const ip = input.ip ?? 'unknown';
  if (!(await deps.buckets.consumeIp('initiate', ip))) {
    return fail(429, 'RATE_LIMITED', 'Too many initiate requests. Slow down.');
  }

  if (deps.allowedOrigins) {
    const origin = typeof input.origin === 'string' ? input.origin : '';
    if (!deps.allowedOrigins.includes(origin)) {
      return fail(403, 'FORBIDDEN', 'Request from disallowed origin.');
    }
  }

  let params;
  try {
    params = validateEventParams(input, { allowContractAddress: true });
  } catch (e) {
    return invalidParams(e);
  }

  if (params.sourceDomain !== EVM_SOURCE_DOMAIN) {
    return fail(400, 'INVALID_PARAMS', `sourceDomain must be ${String(EVM_SOURCE_DOMAIN)} (Base).`);
  }

  const mode = input.transferMode;
  if (mode !== 'fast' && mode !== 'standard') {
    return fail(400, 'INVALID_PARAMS', 'transferMode must be "fast" or "standard".');
  }

  let maxFee: string | undefined;
  if (input.maxFee !== undefined && input.maxFee !== null && input.maxFee !== '') {
    let fee: bigint;
    try {
      fee = parseAmountBase6(looseString(input.maxFee));
    } catch (e) {
      return invalidParams(e);
    }
    if (fee > params.amount) {
      return fail(400, 'INVALID_PARAMS', 'maxFee must be less than or equal to amount.');
    }
    maxFee = String(fee);
  }

  const intent: StoredIntent = {
    intentId: deps.newIntentId ? deps.newIntentId() : defaultIntentId(),
    burnTxHash: params.burnTxHash,
    address: params.address,
    amount: String(params.amount),
    sourceDomain: params.sourceDomain,
    transferMode: mode,
    ...(maxFee === undefined ? {} : { maxFee }),
    createdAt: nowMs(deps),
  };
  // First-claimer wins (spec §9): `put` returns the already-bound intent when this
  // `(hash|address|amount)` tuple was claimed before, so a second initiate cannot
  // re-point the binding or reset `createdAt`.
  const stored = await deps.intents.put(intent);

  return ok(200, { ok: true, intentId: stored.intentId });
}

// ─── GET /api/receive/status ─────────────────────────────────────────────────

/** A replay record that cannot be read answers 503: it must never pass for "not processed". */
async function guardReplayStore(run: () => Promise<HandlerResult>): Promise<HandlerResult> {
  try {
    return await run();
  } catch (e) {
    if (!(e instanceof ReplayStoreError)) throw e;
    return fail(503, e.code, 'The record of this transfer cannot be read. Contact the operator before retrying.');
  }
}

/**
 * Read-only status: replay lookup + **one** Iris read. It never mints — the mint
 * side effect lives exclusively behind `handleSettle`.
 */
export function handleStatus(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  return guardReplayStore(() => readStatus(input, deps));
}

async function readStatus(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const ip = input.ip ?? 'unknown';
  if (!(await deps.buckets.consumeIp('status', ip))) {
    return fail(429, 'RATE_LIMITED', 'Too many status requests. Slow down.');
  }

  let params;
  try {
    params = validateStatusParams(input);
  } catch (e) {
    return invalidParams(e);
  }

  // Permanent replay record first: a settled transfer stays answerable after the
  // 24h intent TTL drops the intent out of KV.
  const recordRead = deps.replay.getRecord(params.burnTxHash);
  const intentRead = startRead(() =>
    deps.intents.find(params.burnTxHash, params.address, String(params.amount)),
  );
  const record = await recordRead;
  if (record?.status === 'settled') {
    return ok(200, {
      status: 'settled',
      attempt: 0,
      elapsedMs: 0,
      degraded: false,
      attestationReady: true,
      receipt: receiptOf(record),
    });
  }

  const intent = await intentRead;
  if (!intent) {
    return fail(403, 'NO_INTENT', 'POST /api/receive/initiate first.');
  }

  const elapsedMs = Math.max(0, nowMs(deps) - intent.createdAt);
  const fastWindowMs = deps.fastWindowMs ?? DEFAULT_FAST_WINDOW_MS;
  const probe = await probeAttestation(deps, intent.sourceDomain, params.burnTxHash);

  const executed = probe.finalityThresholdExecuted;
  const delayReason = probe.delayReason ?? null;
  const degraded =
    intent.transferMode === 'fast' &&
    (elapsedMs > fastWindowMs || executed === 2000 || (delayReason !== null && FAST_DELAY_REASONS.has(delayReason)));

  return ok(200, {
    status: probe.attestationReady ? 'ready' : 'attesting',
    // NOT a cumulative poll counter: this is the number of Iris fetches *this
    // invocation* made (0 or 1). Status is read-only — §4 forbids a KV poll counter,
    // and the client already counts its own polls, so §7's "attempt N" is the
    // client's number (Task 10 renders it). Kept in the frame for shape stability.
    attempt: probe.attempt,
    elapsedMs,
    degraded,
    ...(executed === undefined ? {} : { finalityThresholdExecuted: executed }),
    ...(delayReason === null ? {} : { delayReason }),
    attestationReady: probe.attestationReady,
  });
}

// ─── POST /api/receive/settle ────────────────────────────────────────────────

function alreadyProcessed(record: SettlementRecord): HandlerResult {
  return ok(200, {
    code: 'ALREADY_PROCESSED',
    remediation: 'This transfer was already settled.',
    receipt: receiptOf(record),
  });
}

/**
 * Runs the mint for a previously recorded intent: bucket → replay → intent binding
 * (byte-for-byte) → server-side domain + cap re-check → single-flight lock → replay re-check → Iris
 * pre-flight → `receive()` (simulate → assemble → sign → send → confirm). The
 * permanent `settled` record is written by core **only** after a confirmed mint.
 */
export function handleSettle(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  return guardReplayStore(() => settle(input, deps));
}

async function settle(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const ip = input.ip ?? 'unknown';

  let params;
  try {
    params = validateEventParams(input, { allowContractAddress: true });
  } catch (e) {
    return invalidParams(e);
  }

  if (params.sourceDomain !== EVM_SOURCE_DOMAIN) {
    return fail(400, 'INVALID_PARAMS', `sourceDomain must be ${String(EVM_SOURCE_DOMAIN)} (Base).`);
  }
  const mode = input.transferMode;
  if (mode !== 'fast' && mode !== 'standard') {
    return fail(400, 'INVALID_PARAMS', 'transferMode must be "fast" or "standard".');
  }
  const intentId = typeof input.intentId === 'string' ? input.intentId.trim() : '';
  if (!intentId) {
    return fail(400, 'INVALID_PARAMS', 'intentId is required.');
  }

  // Strict settle bucket (per IP + address) BEFORE any signing — sponsor-drain guard.
  if (!(await deps.buckets.consumeSubject('settle', ip, params.address))) {
    return fail(429, 'RATE_LIMITED', 'Too many settle attempts for this transfer. Slow down.');
  }

  // Permanent replay record: an intent expiring must never re-enable a mint, and a
  // double-submit returns the original receipt instead of minting again.
  const existingRead = deps.replay.getRecord(params.burnTxHash);
  const intentRead = startRead(() => deps.intents.get(intentId, params.burnTxHash));
  const existing = await existingRead;
  if (existing?.status === 'settled') return alreadyProcessed(existing);

  // Intent binding is the real authorization (Origin headers are curl-spoofable).
  const authorize = async (): Promise<{ intent: StoredIntent } | { refusal: HandlerResult }> => {
    const intent = await intentRead;
    if (!intent) {
      return { refusal: fail(403, 'NO_INTENT', 'POST /api/receive/initiate first.') };
    }
    if (
      intent.address !== params.address ||
      intent.amount !== String(params.amount) ||
      intent.transferMode !== mode
    ) {
      return { refusal: fail(403, 'ADDRESS_MISMATCH', 'Intent does not match this address, amount, and mode.') };
    }

    // Re-run the domain allow-list and the cap server-side — never trust the client.
    try {
      assertSupportedDomain(intent.sourceDomain);
    } catch (e) {
      return { refusal: invalidParams(e) };
    }
    if (intent.sourceDomain !== EVM_SOURCE_DOMAIN) {
      return {
        refusal: fail(400, 'INVALID_PARAMS', `sourceDomain must be ${String(EVM_SOURCE_DOMAIN)} (Base).`),
      };
    }
    if (deps.maxMintBase6 !== undefined && BigInt(intent.amount) > deps.maxMintBase6) {
      return { refusal: fail(400, 'AMOUNT_TOO_LARGE', 'Amount exceeds MAX_MINT_AMOUNT_USDC.') };
    }
    return { intent };
  };

  // A new mint is refused before it takes the lock. A `submitted` record is
  // reconciled without an intent, which may have expired.
  if (!existing) {
    const early = await authorize();
    if ('refusal' in early) return early.refusal;
  }

  // Distributed single-flight: a crashed invocation's lock expires after SETTLE_LOCK_TTL_MS.
  const lockKey = `settle:${params.burnTxHash}`;
  const token = await deps.locks.acquire(lockKey, SETTLE_LOCK_TTL_MS);
  if (!token) {
    return fail(429, 'RATE_LIMITED', 'A settle is already in flight for this transfer.');
  }

  try {
    // Read again: another settle may have finished between the first read and the lock.
    const current = await deps.replay.getRecord(params.burnTxHash);
    if (current?.status === 'settled') return alreadyProcessed(current);
    if (current) {
      // Broadcast but never confirmed. The transaction can still land *after* the
      // confirmation window closes — that is how a transfer which settled ends up
      // recorded as a failure, with `status` answering `ready` forever and the receipt
      // never written. `settleFailure` persisted this hash precisely so a later attempt
      // could reconcile against it; until now nothing asked the chain.
      const reconciled = await reconcileSubmitted(deps, current);
      if (reconciled.outcome === 'confirmed') return ok(200, { receipt: reconciled.receipt });
      if (reconciled.outcome === 'unknown') {
        return fail(
          502,
          'MINT_UNCONFIRMED',
          `A mint (${current.txHash}) for this burn was broadcast but not confirmed. Check it on a Stellar explorer before retrying.`,
        );
      }
      // Failed for good: mint again below. The record stays until a new outcome replaces it.
    }

    const authorized = await authorize();
    if ('refusal' in authorized) return authorized.refusal;
    const { intent } = authorized;

    // Attestation pre-flight: one read. Not complete ⇒ NOT_READY without spending
    // the sponsor on a simulate/sign cycle; the client keeps polling.
    let feeExecuted: bigint | undefined;
    if (deps.attestationBaseUrl) {
      const probe = await probeAttestation(deps, intent.sourceDomain, params.burnTxHash);
      feeExecuted = probe.minted?.feeExecuted;
      if (probe.attempt > 0 && !probe.attestationReady) {
        return fail(409, 'NOT_READY', 'Circle has not attested this burn yet. Keep polling status.');
      }
    }

    // Read last: the longer a sequence is held, the likelier another settle uses it first.
    const transport = deps.settleTransport;
    const sourceSequence = await transport?.readSequence();

    let result: ReceiveResult;
    try {
      result = await deps.cctp.receive({
        sourceDomain: intent.sourceDomain,
        burnTxHash: params.burnTxHash,
        destinationAddress: intent.address,
        amount: BigInt(intent.amount),
        ...(transport
          ? {
              sponsorAccount: transport.sponsorAccount,
              rpc: transport.rpc,
              ...(sourceSequence === undefined ? {} : { sourceSequence }),
              ...(transport.networkPassphrase === undefined
                ? {}
                : { networkPassphrase: transport.networkPassphrase }),
            }
          : {}),
      });
    } catch (e) {
      const minted =
        feeExecuted === undefined ? undefined : { amount: BigInt(intent.amount), feeExecuted };
      return await settleFailure(e, params.burnTxHash, deps, intent, minted);
    }

    // The durable replay store belongs to the handler: core writes its own record into
    // the client's in-process store, which the next serverless invocation cannot see.
    // Persist the confirmed receipt here — the only place a `settled` record may be
    // written — so a double-submit returns the original instead of minting again.
    await persistSettled(deps, {
      burnTxHash: params.burnTxHash,
      txHash: result.txHash,
      amount: result.amount,
      dust: result.dust,
      sourceDomain: intent.sourceDomain,
      destinationAddress: intent.address,
    });

    return ok(200, {
      receipt: { stellarAmount: String(result.amount), mintTxHash: result.txHash },
    });
  } finally {
    await deps.locks.release(lockKey, token);
  }
}

/**
 * Writes the permanent `settled` receipt. Called only after a confirmed mint — a
 * failed or unconfirmed settle must never look settled on the next attempt.
 */
async function persistSettled(
  deps: HandlerDeps,
  record: {
    burnTxHash: string;
    txHash: string;
    /** Absent when reconciling a mint whose fee was never learned. */
    amount?: bigint;
    /** Absent when reconciling: a broadcast record carries no sweep figure. */
    dust?: bigint;
    sourceDomain?: number;
    destinationAddress?: string;
  },
): Promise<void> {
  await deps.replay.markProcessed(record.burnTxHash, {
    burnTxHash: record.burnTxHash,
    txHash: record.txHash,
    ...(record.amount === undefined ? {} : { amount: record.amount }),
    ...(record.dust === undefined ? {} : { dust: record.dust }),
    ...(record.sourceDomain === undefined ? {} : { sourceDomain: record.sourceDomain }),
    ...(record.destinationAddress === undefined ? {} : { destinationAddress: record.destinationAddress }),
    timestamp: new Date(nowMs(deps)).toISOString(),
    status: 'settled',
  });
}

/**
 * Resolves a `submitted` replay record against the chain.
 *
 * `submitMint` polls for a bounded window and reports `MINT_UNCONFIRMED` on exhaustion —
 * but "unconfirmed" is not "failed". A mint that lands after that window closes leaves a
 * transfer which settled recorded as a failure: no receipt written, and `status`
 * answering `ready` indefinitely. This asks the chain about the hash that was recorded,
 * and closes the record out when the mint did in fact succeed.
 *
 * `failed` means that hash can never mint: it failed on chain, or it never appeared and
 * its validity window is long over. Anything else, including an unreachable chain, is
 * `unknown`, because it is not evidence that the mint failed.
 */
async function reconcileSubmitted(
  deps: HandlerDeps,
  existing: SettlementRecord,
): Promise<
  | { outcome: 'confirmed'; receipt: Receipt }
  | { outcome: 'failed' | 'unknown' }
> {
  const rpc = deps.settleTransport?.rpc;
  if (!rpc || !existing.txHash) return { outcome: 'unknown' };

  let status: string;
  try {
    ({ status } = await rpc.getTransaction(existing.txHash));
  } catch {
    return { outcome: 'unknown' };
  }
  if (status === 'FAILED') return { outcome: 'failed' };
  if (status === 'NOT_FOUND') {
    // NaN (no or unreadable timestamp) compares false.
    const age = nowMs(deps) - Date.parse(existing.timestamp ?? '');
    return { outcome: age > MINT_EXPIRED_AFTER_MS ? 'failed' : 'unknown' };
  }
  if (status !== 'SUCCESS') return { outcome: 'unknown' };

  let amount = existing.amount;
  if (amount === undefined && existing.sourceDomain !== undefined) {
    const { minted } = await probeAttestation(deps, existing.sourceDomain, existing.burnTxHash);
    if (minted) amount = netStellarAmount(minted);
  }

  await persistSettled(deps, {
    burnTxHash: existing.burnTxHash,
    txHash: existing.txHash,
    ...(amount === undefined ? {} : { amount }),
    ...(existing.dust === undefined ? {} : { dust: existing.dust }),
    ...(existing.sourceDomain === undefined ? {} : { sourceDomain: existing.sourceDomain }),
    ...(existing.destinationAddress === undefined ? {} : { destinationAddress: existing.destinationAddress }),
  });

  return {
    outcome: 'confirmed',
    receipt: receiptOf({ ...existing, ...(amount === undefined ? {} : { amount }) }),
  };
}

async function settleFailure(
  err: unknown,
  burnTxHash: string,
  deps: HandlerDeps,
  intent?: StoredIntent,
  minted?: AttestedAmounts,
): Promise<HandlerResult> {
  if (err instanceof ReplayTransferError) {
    const record = await deps.replay.getRecord(burnTxHash);
    if (record?.status === 'settled') return alreadyProcessed(record);
    return fail(409, 'NOT_READY', 'A mint for this burn is already recorded. Keep polling status.');
  }
  // A 404 means Circle has not indexed the burn yet: the same wait as a timeout.
  if (err instanceof AttestationTimeoutError || (err instanceof AttestationRequestError && err.status === 404)) {
    return fail(409, 'NOT_READY', 'Circle has not attested this burn yet. Keep polling status.');
  }
  if (err instanceof MintUnconfirmedError) {
    // Persist the broadcast hash as `submitted` (never `settled`): the next attempt
    // reconciles against it instead of broadcasting a second mint.
    await deps.replay.markProcessed(burnTxHash, {
      burnTxHash,
      txHash: err.mintTxHash,
      ...(intent === undefined
        ? {}
        : {
            sourceDomain: intent.sourceDomain,
            destinationAddress: intent.address,
          }),
      ...(minted === undefined ? {} : { amount: netStellarAmount(minted) }),
      timestamp: new Date(nowMs(deps)).toISOString(),
      status: 'submitted',
    });
    return fail(502, 'MINT_UNCONFIRMED', 'Mint broadcast but not confirmed. Retry to reconcile.');
  }
  if (err instanceof MintFailedError) {
    return fail(502, 'MINT_FAILED', 'Mint failed. Retry later.', err);
  }
  if (
    err instanceof InvalidDomainError ||
    err instanceof InvalidAmountError ||
    err instanceof InvalidBurnHashError ||
    err instanceof InvalidAddressError
  ) {
    return fail(400, 'INVALID_PARAMS', 'Check the burn hash, domain, and amount.', err);
  }
  return fail(502, 'RECEIVE_FAILED', 'Receive failed. Retry later.', err);
}

// ─── GET /api/fees ───────────────────────────────────────────────────────────

function toDomain(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(looseString(value).trim());
  return Number.isInteger(n) ? n : null;
}

async function probeTier(
  deps: HandlerDeps,
  baseUrl: string,
  sourceDomain: number,
  destDomain: number,
  mode: 'fast' | 'standard',
): Promise<TransferFee | null> {
  try {
    return await fetchTransferFee(sourceDomain, destDomain, {
      baseUrl,
      mode,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
  } catch (e) {
    // A missing tier is a fact about the route, not an error: report availability.
    if (e instanceof FeeUnavailableError) return null;
    throw e;
  }
}

/**
 * `GET /api/fees?sourceDomain=6&destDomain=27&mode=fast|standard`.
 * Both domains validate through `assertSupportedDomain` before the Iris URL is
 * built, the base URL is server-side config, and the route quote is cached 1h.
 * A missing Fast tier reports `fastTierAvailable: false` rather than mislabelling
 * the Standard fee as Fast.
 */
export async function handleFees(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const mode = input.mode;
  if (mode !== 'fast' && mode !== 'standard') {
    return fail(400, 'INVALID_PARAMS', 'mode must be "fast" or "standard".');
  }
  const sourceDomain = toDomain(input.sourceDomain);
  const destDomain = toDomain(input.destDomain);
  if (sourceDomain === null || destDomain === null) {
    return fail(400, 'INVALID_PARAMS', 'sourceDomain and destDomain must be integers.');
  }
  try {
    assertSupportedDomain(sourceDomain);
    assertSupportedDomain(destDomain);
  } catch (e) {
    if (e instanceof InvalidDomainError) {
      return fail(400, 'INVALID_DOMAIN', `Domain ${String(e.domainId)} is not a supported CCTP domain.`);
    }
    return invalidParams(e);
  }

  const baseUrl = (deps.attestationBaseUrl ?? '').replace(/\/+$/, '');
  if (!baseUrl) {
    return fail(503, 'FEE_UNAVAILABLE', 'Fee quotes are unavailable. Retry later or use Standard.');
  }

  const key = `fees:${String(sourceDomain)}:${String(destDomain)}`;
  const now = nowMs(deps);
  let entry: FeeCacheEntry | null = await deps.feeCache.get(key);
  if (!entry || now - entry.cachedAtMs > FEE_CACHE_TTL_MS) {
    const [fast, standard] = await Promise.all([
      probeTier(deps, baseUrl, sourceDomain, destDomain, 'fast'),
      probeTier(deps, baseUrl, sourceDomain, destDomain, 'standard'),
    ]);
    entry = { fast, standard, cachedAtMs: now, cachedAt: new Date(now).toISOString() };
    await deps.feeCache.set(key, entry);
  }

  const fee = mode === 'fast' ? entry.fast : entry.standard;
  if (!fee) {
    return fail(
      503,
      'FEE_UNAVAILABLE',
      `No ${mode} tier available for ${String(sourceDomain)}→${String(destDomain)}.`,
    );
  }

  return ok(200, {
    minimumFee: String(fee.minimumFeeBps),
    finalityThreshold: fee.finalityThreshold,
    fastTierAvailable: entry.fast !== null,
    cachedAt: entry.cachedAt,
  });
}


// ─── Outbound send: Stellar → Base (Bridge Kit step flow) ────────────────────
// approve → deposit_for_burn → attestation → (browser) mint. The server never signs
// and never holds a user key: it prepares unsigned XDR, relays the signed envelope
// after proving it is the transaction it prepared, and reports attestation status.

/** The demo only sends to Base (domain 6 on both Base mainnet and Base Sepolia). */
export const SEND_DESTINATION_DOMAIN = 6;
const STELLAR_DOMAIN = 27;
const MAX_MEMO_CHARS = 64;
const APPROVE_EXPIRY_LEDGERS = 1000;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const AMOUNT_RE = /^[0-9]{1,25}$/;
const STELLAR_TX_HASH_RE = /^[0-9a-f]{64}$/;

interface SendContextReady {
  rpc: SettleTransport['rpc'];
  networkPassphrase: string;
  network: 'testnet' | 'mainnet';
  store: SendIntentStore;
}

function sendContext(deps: HandlerDeps): SendContextReady | HandlerResult {
  const transport = deps.settleTransport;
  const passphrase = transport?.networkPassphrase;
  const network =
    passphrase === Networks.PUBLIC ? 'mainnet' : passphrase === Networks.TESTNET ? 'testnet' : null;
  if (!transport || !passphrase || !network || !deps.sendIntents) {
    return fail(503, 'SEND_UNAVAILABLE', 'Outbound send is not configured on this deployment.');
  }
  return { rpc: transport.rpc, networkPassphrase: passphrase, network, store: deps.sendIntents };
}

function isResult(value: SendContextReady | HandlerResult): value is HandlerResult {
  return 'status' in value && 'headers' in value;
}

function checkSendOrigin(input: ApiInput, deps: HandlerDeps): HandlerResult | null {
  if (!deps.allowedOrigins) return null;
  const origin = typeof input.origin === 'string' ? input.origin : '';
  return deps.allowedOrigins.includes(origin) ? null : fail(403, 'FORBIDDEN', 'Request from disallowed origin.');
}

/** Typed core validation errors are the caller's fault: 400, never a 5xx. */
function isInputError(err: unknown): boolean {
  return (
    err instanceof InvalidAmountError ||
    err instanceof InvalidAddressError ||
    err instanceof InvalidDomainError ||
    err instanceof DestinationNotSupportedError ||
    err instanceof FastTransferUnsupportedError ||
    err instanceof HookDataError
  );
}

function sendFailure(err: unknown): HandlerResult {
  if (isInputError(err)) return invalidParams(err);
  if (err instanceof FeeUnavailableError) {
    return fail(503, 'FEE_UNAVAILABLE', 'Fee quote unavailable. Retry shortly.', err);
  }
  return fail(502, 'SEND_FAILED', 'The send could not be prepared. Retry shortly.', err);
}

function hookDataOf(memo: string | undefined): Buffer {
  return memo === undefined
    ? Buffer.alloc(0)
    : Buffer.from(encodeHookData({ metadata: { memo: { type: 'text', value: memo } } }).slice(2), 'hex');
}

function planOf(intent: SendIntent, network: 'testnet' | 'mainnet'): SendPlan {
  return planSend({
    amountStroops: BigInt(intent.amountStroops),
    destinationDomain: intent.destinationDomain,
    mintRecipient: intent.mintRecipient,
    mode: 'standard',
    maxFee: BigInt(intent.maxFee),
    hookData: hookDataOf(intent.memo),
    sourceAccount: intent.sourceAccount,
    network,
  });
}

/** Reads an i128 from a simulation's `result.retval` (ScVal object or base64); null when unreadable. */
function readAllowance(sim: unknown): bigint | null {
  const retval = (sim as { result?: { retval?: unknown } } | undefined)?.result?.retval;
  if (retval === undefined || retval === null) return null;
  try {
    const sc = typeof retval === 'string' ? xdr.ScVal.fromXDR(retval, 'base64') : (retval as xdr.ScVal);
    const native: unknown = scValToNative(sc);
    return typeof native === 'bigint' ? native : null;
  } catch {
    return null;
  }
}

class SendStepError extends Error {
  constructor(
    readonly code: string,
    readonly remediation: string,
  ) {
    super(code);
  }
}

/** Simulates + assembles an unsigned tx so the wallet can sign it as-is. */
async function prepareXdr(ctx: SendContextReady, builtXdr: string): Promise<{ xdr: string; hash: string }> {
  const sim = await ctx.rpc.simulateTransaction(builtXdr);
  const err = (sim as { error?: string } | undefined)?.error;
  if (err) throw new SendStepError('SIMULATION_FAILED', `Simulation failed: ${redact(err)}`);
  if ((sim as { restorePreamble?: unknown } | undefined)?.restorePreamble) {
    throw new SendStepError(
      'SIMULATION_FAILED',
      'Ledger state needs a restore before this transaction can run. Retry later.',
    );
  }
  const assembled = ctx.rpc.assembleTransaction(builtXdr, sim);
  const hash = TransactionBuilder.fromXDR(assembled, ctx.networkPassphrase).hash().toString('hex');
  return { xdr: assembled, hash };
}

async function sourceSequence(ctx: SendContextReady, account: string): Promise<string> {
  if (!ctx.rpc.getAccountSequence) {
    throw new SendStepError('SEND_UNAVAILABLE', 'The Soroban transport cannot read account sequences.');
  }
  return ctx.rpc.getAccountSequence(account);
}

async function prepareBurn(ctx: SendContextReady, intent: SendIntent) {
  const plan = planOf(intent, ctx.network);
  return prepareXdr(
    ctx,
    buildDepositForBurnXdr({
      plan,
      sourceAccount: intent.sourceAccount,
      sourceSequence: await sourceSequence(ctx, intent.sourceAccount),
      networkPassphrase: ctx.networkPassphrase,
    }),
  );
}

async function prepareApproveOrBurn(
  ctx: SendContextReady,
  intent: SendIntent,
): Promise<{ step: 'approve' | 'burn'; xdr: string; hash: string }> {
  const plan = planOf(intent, ctx.network);
  const common = {
    plan,
    sourceAccount: intent.sourceAccount,
    networkPassphrase: ctx.networkPassphrase,
  };
  const query = await ctx.rpc.simulateTransaction(
    buildAllowanceQueryXdr({ ...common, sourceSequence: await sourceSequence(ctx, intent.sourceAccount) }),
  );
  if ((query as { error?: string } | undefined)?.error) {
    throw new SendStepError('SIMULATION_FAILED', 'The USDC allowance could not be read.');
  }
  const allowance = readAllowance(query);
  if (allowance === null) {
    throw new SendStepError('SIMULATION_FAILED', 'The USDC allowance returned an unreadable result.');
  }
  if (allowance >= plan.cctpAmount * 10n) return { step: 'burn', ...(await prepareBurn(ctx, intent)) };

  if (!ctx.rpc.getLatestLedger) {
    throw new SendStepError('SEND_UNAVAILABLE', 'The Soroban transport cannot read the latest ledger.');
  }
  const approve = await prepareXdr(
    ctx,
    buildApproveXdr({
      ...common,
      sourceSequence: await sourceSequence(ctx, intent.sourceAccount),
      expirationLedger: (await ctx.rpc.getLatestLedger()) + APPROVE_EXPIRY_LEDGERS,
    }),
  );
  return { step: 'approve', ...approve };
}

function stepFailure(e: unknown): HandlerResult {
  if (e instanceof SendStepError) {
    return fail(e.code === 'SEND_UNAVAILABLE' ? 503 : 502, e.code, e.remediation);
  }
  return sendFailure(e);
}

/**
 * `POST /api/send/initiate`: validates at the boundary, sizes maxFee from the Iris quote
 * exactly as core's `send()` does, plans the burn, and returns the first unsigned
 * step (`approve` when the allowance is short, else `burn`) as prepared XDR.
 */
export async function handleSendInitiate(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const ip = input.ip ?? 'unknown';
  if (!(await deps.buckets.consumeIp('initiate', ip))) {
    return fail(429, 'RATE_LIMITED', 'Too many initiate requests. Slow down.');
  }
  const forbidden = checkSendOrigin(input, deps);
  if (forbidden) return forbidden;
  const ctx = sendContext(deps);
  if (isResult(ctx)) return ctx;

  const sourceAccount = typeof input.sourceAccount === 'string' ? input.sourceAccount.trim() : '';
  if (!StrKey.isValidEd25519PublicKey(sourceAccount)) {
    return fail(400, 'INVALID_PARAMS', 'sourceAccount must be a valid G... Stellar account.');
  }
  const amountRaw = typeof input.amount === 'string' ? input.amount.trim() : '';
  if (!AMOUNT_RE.test(amountRaw)) {
    return fail(400, 'INVALID_PARAMS', 'amount must be a positive integer string of stroops (7 decimals).');
  }
  const amountStroops = BigInt(amountRaw);
  if (amountStroops <= 0n) {
    return fail(400, 'INVALID_PARAMS', 'amount must be greater than zero.');
  }
  if (toDomain(input.destinationDomain) !== SEND_DESTINATION_DOMAIN) {
    return fail(400, 'INVALID_PARAMS', `destinationDomain must be ${String(SEND_DESTINATION_DOMAIN)} (Base).`);
  }
  const mintRecipient = typeof input.mintRecipient === 'string' ? input.mintRecipient.trim() : '';
  if (!EVM_ADDRESS_RE.test(mintRecipient)) {
    return fail(400, 'INVALID_PARAMS', 'mintRecipient must be a 0x-prefixed 20-byte EVM address.');
  }
  let memo: string | undefined;
  if (input.memo !== undefined && input.memo !== null && input.memo !== '') {
    if (typeof input.memo !== 'string' || input.memo.length > MAX_MEMO_CHARS) {
      return fail(400, 'INVALID_PARAMS', `memo must be a string of at most ${String(MAX_MEMO_CHARS)} characters.`);
    }
    memo = input.memo;
  }

  try {
    const baseUrl = (deps.attestationBaseUrl ?? '').replace(/\/+$/, '');
    if (!baseUrl) {
      return fail(503, 'FEE_UNAVAILABLE', 'Fee quotes are unavailable. Retry later.');
    }
    const base = {
      amountStroops,
      destinationDomain: SEND_DESTINATION_DOMAIN,
      mintRecipient,
      mode: 'standard' as const,
      hookData: hookDataOf(memo),
      sourceAccount,
      network: ctx.network,
    };
    // Validate everything before fetching a quote, then size the cap on the 6-dp amount.
    const draft = planSend({ ...base, maxFee: 0n });
    if (deps.maxMintBase6 !== undefined && draft.cctpAmount > deps.maxMintBase6) {
      return fail(400, 'AMOUNT_TOO_LARGE', 'Amount exceeds the demo send cap.');
    }
    const quote = await fetchTransferFee(STELLAR_DOMAIN, SEND_DESTINATION_DOMAIN, {
      mode: 'standard',
      baseUrl,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    const maxFee = resolveMaxFee(draft.cctpAmount, quote.minimumFeeBps);

    const intent: SendIntent = {
      intentId: deps.newIntentId ? deps.newIntentId() : defaultIntentId(),
      sourceAccount,
      amountStroops: String(amountStroops),
      destinationDomain: SEND_DESTINATION_DOMAIN,
      mintRecipient,
      ...(memo === undefined ? {} : { memo }),
      maxFee: String(maxFee),
      step: 'burn',
      assembledHash: '',
      createdAt: nowMs(deps),
    };
    const prepared = await prepareApproveOrBurn(ctx, intent);
    intent.step = prepared.step;
    intent.assembledHash = prepared.hash;
    await ctx.store.put(intent);

    return ok(200, {
      intentId: intent.intentId,
      step: prepared.step,
      xdr: prepared.xdr,
      networkPassphrase: ctx.networkPassphrase,
      preview: {
        cctpAmount: String(draft.cctpAmount),
        dustStroops: String(draft.dustStroops),
        maxFee: String(maxFee),
        minimumFeeBps: quote.minimumFeeBps,
        finalityThreshold: quote.finalityThreshold,
      },
    });
  } catch (e) {
    return stepFailure(e);
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function confirmTx(deps: HandlerDeps, rpc: SettleTransport['rpc'], hash: string) {
  const maxAttempts = deps.sendConfirm?.maxAttempts ?? 20;
  const pollMs = deps.sendConfirm?.pollMs ?? 1500;
  for (let i = 0; i < maxAttempts; i++) {
    const { status } = await rpc.getTransaction(hash);
    if (status === 'SUCCESS' || status === 'FAILED') return status;
    if (i < maxAttempts - 1 && pollMs > 0) await sleep(pollMs);
  }
  return 'UNCONFIRMED' as const;
}

function attestingBody(intent: SendIntent): { step: 'attesting'; burnTxHash: string } {
  return { step: 'attesting', burnTxHash: intent.burnTxHash ?? '' };
}

/**
 * `POST /api/send/submit`: relays a wallet-signed envelope. The signed transaction hash
 * (signature-independent) must equal the hash of the XDR this server prepared, so the
 * wallet can only have added signatures. Approve → returns the prepared burn XDR; burn →
 * records the burn hash. A replay for an already-burned intent returns the stored result.
 */
export async function handleSendSubmit(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const ip = input.ip ?? 'unknown';
  const forbidden = checkSendOrigin(input, deps);
  if (forbidden) return forbidden;
  const ctx = sendContext(deps);
  if (isResult(ctx)) return ctx;

  const intentId = typeof input.intentId === 'string' ? input.intentId.trim() : '';
  const signedXdr = typeof input.signedXdr === 'string' ? input.signedXdr.trim() : '';
  if (!intentId || !signedXdr) {
    return fail(400, 'INVALID_PARAMS', 'intentId and signedXdr are required.');
  }
  if (!(await deps.buckets.consumeSubject('settle', ip, intentId))) {
    return fail(429, 'RATE_LIMITED', 'Too many submit attempts for this transfer. Slow down.');
  }
  const intent = await ctx.store.get(intentId);
  if (!intent) return fail(404, 'NO_INTENT', 'Unknown or expired intent. POST /api/send/initiate again.');
  if (intent.step === 'attesting') return ok(200, attestingBody(intent));

  const lockKey = `send:${intentId}`;
  const token = await deps.locks.acquire(lockKey, SEND_LOCK_TTL_MS);
  if (!token) return fail(429, 'RATE_LIMITED', 'A submit is already in flight for this intent.');
  try {
    // Re-read under the lock: a concurrent submit may have finished the step.
    const current = await ctx.store.get(intentId);
    if (!current) return fail(404, 'NO_INTENT', 'Unknown or expired intent. POST /api/send/initiate again.');
    if (current.step === 'attesting') return ok(200, attestingBody(current));

    let signedHash: string;
    try {
      const tx = TransactionBuilder.fromXDR(signedXdr, ctx.networkPassphrase);
      if ('innerTransaction' in tx) throw new Error('fee-bump');
      signedHash = tx.hash().toString('hex');
    } catch {
      return fail(400, 'INVALID_PARAMS', 'signedXdr is not a valid transaction envelope for this network.');
    }
    if (signedHash !== current.assembledHash) {
      return fail(400, 'XDR_MISMATCH', 'The signed transaction is not the one this server prepared. Nothing was submitted.');
    }

    // A retry after TX_UNCONFIRMED may find the first submit landed: look the hash up
    // before resubmitting so a landed tx is never sent twice (a lookup error means unknown).
    let landed: string | undefined;
    try {
      landed = (await ctx.rpc.getTransaction(signedHash)).status;
    } catch {
      landed = undefined;
    }
    let txHash = signedHash;
    let outcome: 'SUCCESS' | 'FAILED' | 'UNCONFIRMED';
    if (landed === 'SUCCESS' || landed === 'FAILED') {
      outcome = landed;
    } else {
      const sent = await ctx.rpc.sendTransaction(signedXdr);
      if ((sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') || !sent.hash) {
        return fail(502, 'TX_REJECTED', `The network rejected the transaction (${redact(sent.status)}).`);
      }
      txHash = sent.hash;
      outcome = await confirmTx(deps, ctx.rpc, sent.hash);
    }
    if (outcome === 'FAILED') {
      return fail(502, 'TX_FAILED', `Transaction ${txHash} failed on-chain. Start again from initiate.`);
    }
    if (outcome === 'UNCONFIRMED') {
      return fail(502, 'TX_UNCONFIRMED', `Transaction ${txHash} is not confirmed yet. Retry submit with the same signed XDR.`);
    }

    if (current.step === 'approve') {
      const burn = await prepareBurn(ctx, current);
      await ctx.store.put({ ...current, step: 'burn', assembledHash: burn.hash });
      return ok(200, { step: 'burn', xdr: burn.xdr, networkPassphrase: ctx.networkPassphrase });
    }
    const burned: SendIntent = { ...current, step: 'attesting', burnTxHash: txHash };
    await ctx.store.put(burned);
    return ok(200, attestingBody(burned));
  } catch (e) {
    return stepFailure(e);
  } finally {
    await deps.locks.release(lockKey, token);
  }
}

/**
 * `GET /api/send/status?burnTxHash=… | intentId=…`: one Iris v2 probe per call
 * (source domain 27, destination domain 6) — serverless friendly, never a long poll.
 */
export async function handleSendStatus(input: ApiInput, deps: HandlerDeps): Promise<HandlerResult> {
  const ip = input.ip ?? 'unknown';
  if (!(await deps.buckets.consumeIp('status', ip))) {
    return fail(429, 'RATE_LIMITED', 'Too many status requests. Slow down.');
  }
  if (!deps.sendIntents) return sendContext(deps) as HandlerResult;
  const store = deps.sendIntents;

  const intentId = typeof input.intentId === 'string' ? input.intentId.trim() : '';
  const hashRaw = typeof input.burnTxHash === 'string' ? input.burnTxHash.trim().replace(/^0x/i, '').toLowerCase() : '';
  let intent: SendIntent | null;
  if (intentId) {
    intent = await store.get(intentId);
  } else if (STELLAR_TX_HASH_RE.test(hashRaw)) {
    intent = await store.findByBurn(hashRaw);
  } else {
    return fail(400, 'INVALID_PARAMS', 'Provide intentId or a 64-hex burnTxHash.');
  }
  if (!intent) return fail(404, 'NO_INTENT', 'Unknown or expired intent.');
  if (!intent.burnTxHash) return fail(409, 'NOT_BURNED', 'This intent has no confirmed burn yet.');

  const baseUrl = (deps.attestationBaseUrl ?? '').replace(/\/+$/, '');
  if (!baseUrl) return fail(503, 'ATTESTATION_UNAVAILABLE', 'Attestation lookups are unavailable. Retry later.');

  const client = new AttestationClient({
    baseUrl,
    ...(deps.fetch ? { fetchImpl: deps.fetch } : {}),
    maxRetries: 1,
    pollIntervalMs: 0,
    timeoutMs: IRIS_TIMEOUT_MS,
    logger: () => undefined,
  });
  try {
    const result = await client.pollAttestationByTx(STELLAR_DOMAIN, intent.burnTxHash, undefined, {
      expectedDestinationDomain: intent.destinationDomain,
    });
    if (result.status !== 'complete' || !result.attestation) return ok(200, { status: 'attesting' });
    return ok(200, {
      status: 'attested',
      message: result.message,
      attestation: result.attestation,
      destinationDomain: intent.destinationDomain,
      mintRecipient: intent.mintRecipient,
    });
  } catch (e) {
    if (e instanceof AttestationTimeoutError) return ok(200, { status: 'attesting' });
    if (e instanceof AttestationRequestError || e instanceof AttestationVerificationError) {
      return fail(502, 'ATTESTATION_UNAVAILABLE', 'Circle returned an unusable attestation response. Retry shortly.', e);
    }
    return fail(502, 'ATTESTATION_UNAVAILABLE', 'The attestation lookup failed. Retry shortly.', e);
  }
}
