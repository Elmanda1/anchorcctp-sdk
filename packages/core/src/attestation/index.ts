import {
  AttestationTimeoutError,
  AttestationRequestError,
  AttestationVerificationError,
  InvalidConfigError,
} from '../errors/index.js';
import { createLogger, Logger } from '../logger/index.js';

export const IRIS_MAINNET = 'https://iris-api.circle.com';
export const IRIS_SANDBOX = 'https://iris-api-sandbox.circle.com';

export function resolveAttestationBaseUrl(network?: 'testnet' | 'mainnet'): string | undefined {
  if (network === 'testnet') return IRIS_SANDBOX;
  if (network === 'mainnet') return IRIS_MAINNET;
  return undefined;
}

export interface AttestationResult {
  status: 'pending' | 'complete';
  attestation?: string;
  message: string;
  signature: string;
  attempts: number;
  elapsedTimeMs: number;
  /**
   * Finality tier Iris actually executed (1000 = Fast, 2000 = Standard), read
   * from the v2 frame's `decodedMessage.finalityThresholdExecuted`. Undefined
   * when the endpoint omits the field.
   */
  finalityThresholdExecuted?: number;
  /**
   * Why Iris delayed the attestation (e.g. `insufficient_fee`), read from
   * `decodedMessage.delayReason`. `null` means no delay was reported.
   */
  delayReason?: string | null;
}

export interface AttestationClientOptions {
  baseUrl?: string;
  network?: 'testnet' | 'mainnet';
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxIntervalMs?: number;
  maxRetries?: number;
  max404Retries?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  logger?: Logger | ((msg: string) => void);
}

function isLogger(obj: unknown): obj is Logger {
  return typeof obj === 'object' && obj !== null && 'info' in obj;
}

interface RawMessage {
  message?: string;
  attestation?: string;
  status?: string;
  delayReason?: string | null;
  decodedMessage?: {
    destinationDomain?: number | string;
    finalityThresholdExecuted?: number | string | null;
    delayReason?: string | null;
  };
}

type CompleteMessage = RawMessage & { message: string; attestation: string };

/** A row is usable only when it is `complete` with a non-empty message and a non-PENDING attestation. */
function isCompleteMessage(m: RawMessage | null | undefined): m is CompleteMessage {
  return !!m?.message && !!m.attestation && m.attestation !== 'PENDING' && m.status === 'complete';
}

/** Maps '' and undefined to undefined (empty string means "unset"). */
function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/** Reads `retry-after` tolerantly: test doubles and odd runtimes may omit `headers` or `get`. */
function retryAfterHeader(res: { headers?: { get?: Headers['get'] } }): string | null | undefined {
  return res.headers?.get?.('retry-after');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Aborted'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** When the wait runs out, this many 404s in a row are reported as "not found" rather than as a timeout. */
const NOT_FOUND_STREAK = 3;

/**
 * Delay before the next poll: pollIntervalMs growing 1.5x per attempt up to maxIntervalMs. Fast attestations land within
 * a minute, so during the first minute the gap is also capped at 5s (or pollIntervalMs if larger), unless maxRetries,
 * not the timeout, limits the wait: extra early polls would use up the budget and give up sooner.
 */
function pollDelay(
  attempt: number,
  elapsed: number,
  limits: { pollIntervalMs: number; maxIntervalMs: number; maxRetries: number; timeoutMs: number }
): number {
  const { pollIntervalMs, maxIntervalMs, maxRetries, timeoutMs } = limits;
  const backoff = Math.min(pollIntervalMs * Math.pow(1.5, attempt - 1), maxIntervalMs);
  const retriesToSpare = (maxRetries - attempt - 1) * maxIntervalMs >= timeoutMs - elapsed;
  return elapsed < 60_000 && retriesToSpare ? Math.min(backoff, Math.max(pollIntervalMs, 5000)) : backoff;
}

/**
 * Client for polling and verifying Circle's CCTP Iris Attestation Service proofs.
 */
export class AttestationClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pollIntervalMs: number;
  private readonly maxIntervalMs: number;
  private readonly maxRetries: number;
  private readonly max404Retries: number;
  private readonly timeoutMs: number;
  private readonly signal?: AbortSignal;
  private readonly logger: Logger;

  constructor(options: AttestationClientOptions = {}) {
    // Empty strings count as "unset" at every step (kept the original `||` semantics).
    const env: NodeJS.ProcessEnv | undefined = typeof process !== 'undefined' ? process.env : undefined;
    const explicit =
      nonEmpty(options.baseUrl) ??
      nonEmpty(options.network ? resolveAttestationBaseUrl(options.network) : undefined) ??
      nonEmpty(env?.CIRCLE_ATTESTATION_BASE_URL);
    if (!explicit) {
      throw new InvalidConfigError(
        'attestationBaseUrl is required (or CIRCLE_ATTESTATION_BASE_URL). There is no cross-network default: ' +
          'testnet uses https://iris-api-sandbox.circle.com, mainnet uses https://iris-api.circle.com.'
      );
    }
    this.baseUrl = explicit;

    // A function is never falsy, so `??` is equivalent to the old `||` here.
    this.fetchImpl = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : (null as unknown as typeof fetch));
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.maxIntervalMs = options.maxIntervalMs ?? 15000;
    this.maxRetries = options.maxRetries ?? 200;
    // Iris answers 404 until a burn is confirmed and indexed, so by default only maxRetries/timeoutMs end the wait.
    this.max404Retries = options.max404Retries ?? Infinity;
    this.timeoutMs = options.timeoutMs ?? 25 * 60 * 1000;
    this.signal = options.signal;

    if (isLogger(options.logger)) {
      this.logger = options.logger;
    } else if (typeof options.logger === 'function') {
      const sink = options.logger;
      this.logger = createLogger('attestation', (msg) => {
        sink(msg);
      });
    } else {
      this.logger = createLogger('attestation');
    }
  }

  /**
   * Validates the hex shape of an attestation payload.
   * Byte-shape check only — full on-chain verification is handled by the forwarder contract.
   */
  isWellFormedAttestation(message: string, signature: string): boolean {
    if (!message || !signature || typeof message !== 'string' || typeof signature !== 'string') {
      return false;
    }
    const msg = message.trim();
    const sig = signature.trim();
    if (!/^0x[0-9a-fA-F]+$/.test(msg) || !/^0x[0-9a-fA-F]+$/.test(sig)) return false;
    if (msg.slice(2).length < 64 || msg.length < 66) return false;
    if (sig.slice(2).length < 130 || sig.length < 132) return false;
    return true;
  }

  /** @deprecated Use isWellFormedAttestation. Shape-only; on-chain forwarder is sole verifier. */
  verifyAttestation(m: string, s: string): boolean {
    return this.isWellFormedAttestation(m, s);
  }

  /** 4xx retrying cannot fix, except 404 (not indexed yet). */
  private classify(res: Response): 'retry' | 'terminal' {
    if (res.status === 404 || res.status === 408 || res.status === 425) return 'retry';
    if (res.status >= 500) return 'retry'; // deliberate divergence: cctp-go is stricter
    return 'terminal';
  }
  /**
   * Polls Circle Iris Attestation API until status is complete or retries expire.
   */
  async pollAttestation(
    burnTxHash: string,
    onPoll?: (attempt: number, elapsedMs: number) => void
  ): Promise<AttestationResult> {
    const startTime = Date.now();
    const base = this.baseUrl.replace(/\/+$/, '');
    const url = `${base}/v1/attestations/${encodeURIComponent(burnTxHash)}`;

    let consecutive404 = 0;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      if (this.signal?.aborted || Date.now() - startTime >= this.timeoutMs) break;
      const elapsedMs = Date.now() - startTime;
      this.logger.debug('Polling Circle Attestation', { burnTxHash, attempt, elapsedMs });

      try {
        const res = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        });

        if (res.ok) {
          consecutive404 = 0;
          const data = (await res.json()) as {
            status?: string;
            attestation?: string;
            message?: string;
            signature?: string;
          };

          if (data.status === 'complete') {
            // Empty strings are treated as missing, exactly as the old `||` chain did.
            const attestation = nonEmpty(data.attestation) ?? nonEmpty(data.signature) ?? '';
            const message = nonEmpty(data.message) ?? '';
            const signature = nonEmpty(data.signature) ?? nonEmpty(data.attestation) ?? '';

            this.logger.info('Attestation complete', {
              burnTxHash,
              attempt,
              elapsedMs,
            });

            return {
              status: 'complete',
              attestation,
              message,
              signature,
              attempts: attempt,
              elapsedTimeMs: elapsedMs,
            };
          }
        } else if (res.status === 404) {
          consecutive404 += 1;
          if (consecutive404 >= this.max404Retries) throw new AttestationRequestError(404);
        } else {
          consecutive404 = 0;
          if (this.classify(res) === 'terminal') {
            const header = retryAfterHeader(res);
            throw new AttestationRequestError(res.status, header ? Number(header) * 1000 : undefined);
          }
        }
      } catch (err) {
        if (err instanceof AttestationRequestError || err instanceof AttestationVerificationError) {
          throw err;
        }
        // Retry on network drops or 5xx/404/408/425 responses
        consecutive404 = 0;
      }

      onPoll?.(attempt, elapsedMs);

      if (attempt === this.maxRetries || this.signal?.aborted || Date.now() - startTime >= this.timeoutMs) {
        break;
      }

      const delay = pollDelay(attempt, Date.now() - startTime, {
        pollIntervalMs: this.pollIntervalMs,
        maxIntervalMs: this.maxIntervalMs,
        maxRetries: this.maxRetries,
        timeoutMs: this.timeoutMs,
      });
      try {
        await sleep(delay, this.signal);
      } catch {
        break;
      }
    }

    const totalElapsedMs = Date.now() - startTime;
    this.logger.error('Attestation polling timed out', {
      burnTxHash,
      attempts: this.maxRetries,
      totalElapsedMs,
    });

    if (consecutive404 >= NOT_FOUND_STREAK && !this.signal?.aborted) throw new AttestationRequestError(404);
    throw new AttestationTimeoutError(burnTxHash, totalElapsedMs);
  }

  async pollAttestationByTx(
    sourceDomain: number,
    txHash: string,
    onPoll?: (attempt: number, elapsedMs: number) => void,
    opts?: { expectedDestinationDomain?: number; onDelay?: (reason: string) => void }
  ): Promise<AttestationResult> {
    const startTime = Date.now();
    const base = this.baseUrl.replace(/\/+$/, '');
    const url = `${base}/v2/messages/${String(sourceDomain)}?transactionHash=${encodeURIComponent(txHash)}`;

    let consecutive404 = 0;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      if (this.signal?.aborted || Date.now() - startTime >= this.timeoutMs) break;
      const elapsedMs = Date.now() - startTime;
      this.logger.debug('Polling CCTP v2 messages', { sourceDomain, txHash, attempt, elapsedMs });

      try {
        const res = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        });

        if (res.ok) {
          consecutive404 = 0;
          const data = (await res.json()) as {
            messages?: (RawMessage | null | undefined)[];
          };
          const rawMessages = data.messages ?? [];
          for (const m of rawMessages) {
            if (m?.status === 'complete' && m.attestation === '') {
              throw new AttestationVerificationError(txHash, 'attestation status is complete but attestation is empty');
            }
          }
          if (opts?.onDelay) {
            for (const m of rawMessages) {
              if (m === null || m === undefined || isCompleteMessage(m)) continue;
              const reason = m.delayReason ?? m.decodedMessage?.delayReason;
              if (typeof reason === 'string' && reason !== '') opts.onDelay(reason);
            }
          }
          const complete = rawMessages.filter(isCompleteMessage);
          if (complete.length > 0) {
            const narrowed = opts?.expectedDestinationDomain === undefined
              ? complete
              : complete.filter((m) => Number(m.decodedMessage?.destinationDomain) === opts.expectedDestinationDomain);
            const msg = narrowed[0];
            if (msg === undefined) {
              throw new AttestationVerificationError(
                txHash,
                `no complete message is addressed to destination domain ${String(opts?.expectedDestinationDomain)}`
              );
            }
            if (narrowed.length > 1) {
              throw new AttestationVerificationError(
                txHash,
                `ambiguous attestation: ${String(narrowed.length)} complete messages match; pass expectedDestinationDomain`
              );
            }
            // narrowed is never empty here: it is either `complete` (non-empty) or a filtered
            // set that already threw above when empty, so no fallback to complete[0] is needed.
            // Tier fields are nested under decodedMessage (verified live 2026-09-25) —
            // the top-level message row leaves them undefined.
            const executed = msg.decodedMessage?.finalityThresholdExecuted;
            return {
              status: 'complete',
              attestation: msg.attestation,
              message: msg.message,
              signature: msg.attestation,
              attempts: attempt,
              elapsedTimeMs: elapsedMs,
              finalityThresholdExecuted: executed === undefined || executed === null ? undefined : Number(executed),
              delayReason: msg.delayReason ?? msg.decodedMessage?.delayReason ?? null,
            };
          }
        } else if (res.status === 404) {
          consecutive404 += 1;
          if (consecutive404 >= this.max404Retries) throw new AttestationRequestError(404);
        } else {
          consecutive404 = 0;
          if (this.classify(res) === 'terminal') {
            const header = retryAfterHeader(res);
            throw new AttestationRequestError(res.status, header ? Number(header) * 1000 : undefined);
          }
        }
      } catch (err) {
        if (err instanceof AttestationRequestError || err instanceof AttestationVerificationError) {
          throw err;
        }
        // Retry on network drops or 5xx/404/408/425 responses
        consecutive404 = 0;
      }

      onPoll?.(attempt, elapsedMs);
      if (attempt === this.maxRetries || this.signal?.aborted || Date.now() - startTime >= this.timeoutMs) break;
      const delay = pollDelay(attempt, Date.now() - startTime, {
        pollIntervalMs: this.pollIntervalMs,
        maxIntervalMs: this.maxIntervalMs,
        maxRetries: this.maxRetries,
        timeoutMs: this.timeoutMs,
      });
      try {
        await sleep(delay, this.signal);
      } catch {
        break;
      }
    }

    const totalElapsedMs = Date.now() - startTime;
    this.logger.error('Attestation v2 polling timed out', { txHash, sourceDomain, attempts: this.maxRetries, totalElapsedMs });
    if (consecutive404 >= NOT_FOUND_STREAK && !this.signal?.aborted) throw new AttestationRequestError(404);
    throw new AttestationTimeoutError(txHash, totalElapsedMs);
  }
}
