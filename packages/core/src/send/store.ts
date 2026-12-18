import { IdempotencyConflictError, InvalidConfigError } from '../errors/index.js';

export type OutboundStatus = 'pending' | 'burned' | 'attested' | 'minted';

export interface OutboundRecord {
  idempotencyKey: string;
  paramsFingerprint: string;
  status: OutboundStatus;
  cctpAmount: bigint;
  dustStroops: bigint;
  maxFee: bigint;
  destinationDomain: number;
  burnTxHash?: string;
  /** ISO time after which the persisted burn tx can no longer be included in a ledger. */
  burnValidUntil?: string;
  /** Sequence number of the signed burn tx; proves whether it can still apply (see resolvePriorBurn). */
  burnSequence?: string;
  /**
   * Hashes of earlier burns that were cleared for a rebuild after the account sequence showed
   * they had not applied. Append-only, kept for operator reconciliation; never deleted.
   */
  priorBurnHashes?: string[];
  /**
   * Set while a rebuild is pending: the first tx the rebuilt flow submits must take exactly this
   * sequence (the old burn's slot), so the old and rebuilt burns can never both apply. Cleared
   * once that tx has applied (SUCCESS or FAILED), since the slot is then consumed.
   */
  rebuildFromSequence?: string;
  message?: string;
  attestation?: string;
  mintTxHash?: string;
  updatedAt: string;
}

export interface OutboundStore {
  get(idempotencyKey: string): Promise<OutboundRecord | null> | OutboundRecord | null;
  put(record: OutboundRecord): Promise<void> | void;
  /**
   * Required exclusive in-flight claim on an idempotency key; send() refuses a store without it
   * because concurrent calls with one key could otherwise burn twice. Returns a release function, or
   * `null` when another send() already holds the key. send() holds it across the whole burn
   * submission and releases it in `finally`, so concurrent callers can never both burn.
   */
  lock(
    idempotencyKey: string
  ): Promise<(() => void) | null> | ((() => void) | null);
}

const STATUS_RANK: Record<OutboundStatus, number> = {
  pending: 0,
  burned: 1,
  attested: 2,
  minted: 3,
};

/**
 * Validates idempotency key fingerprint and monotonic status progression.
 * Shared by both InMemoryOutboundStore and FileOutboundStore.
 */
export function assertValidOutboundUpdate(
  existing: OutboundRecord | undefined,
  next: OutboundRecord
): void {
  if (!existing) return;
  if (existing.paramsFingerprint !== next.paramsFingerprint) {
    throw new IdempotencyConflictError(next.idempotencyKey);
  }
  if (STATUS_RANK[next.status] < STATUS_RANK[existing.status]) {
    throw new InvalidConfigError(
      `Invalid outbound status transition from "${existing.status}" to "${next.status}"`
    );
  }
}

/**
 * In-memory outbound store (test-only, data lost on restart). Use FileOutboundStore in production.
 */
export class InMemoryOutboundStore implements OutboundStore {
  private readonly records = new Map<string, OutboundRecord>();
  private readonly held = new Set<string>();

  async lock(idempotencyKey: string): Promise<(() => void) | null> {
    if (this.held.has(idempotencyKey)) return Promise.resolve(null);
    this.held.add(idempotencyKey);
    return Promise.resolve(() => {
      this.held.delete(idempotencyKey);
    });
  }

  async get(idempotencyKey: string): Promise<OutboundRecord | null> {
    return Promise.resolve(this.records.get(idempotencyKey) ?? null);
  }

  async put(record: OutboundRecord): Promise<void> {
    const existing = this.records.get(record.idempotencyKey);
    assertValidOutboundUpdate(existing, record);
    this.records.set(record.idempotencyKey, { ...record });
    return Promise.resolve();
  }
}
