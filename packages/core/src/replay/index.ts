export interface SettlementRecord {
  burnTxHash: string;
  txHash: string;
  amount?: bigint;
  dust?: bigint;
  sourceDomain?: number;
  destinationAddress?: string;
  timestamp?: string;
  /** C5: crash window tracking. 'submitted' after mint TX sent, 'settled' after post-mint work completes. */
  status?: 'submitted' | 'settled';
}

export interface IReplayStoreAdapter {
  isProcessed(burnTxHash: string): Promise<boolean> | boolean;
  markProcessed(burnTxHash: string, record: SettlementRecord): Promise<void> | void;
  getRecord(burnTxHash: string): Promise<SettlementRecord | null> | SettlementRecord | null;
}

/** 0x keys keep the v1 transformation; any other key (e.g. `5:<base58>`) is only trimmed, never case-folded. */
function normalizeKey(h: string): string {
  return /^0x/i.test(h.trim()) ? '0x' + h.trim().slice(2).toLowerCase() : h.trim();
}

/**
 * Production — test-only, data lost on restart. Use FileReplayStore.
 */
class InMemoryReplayStore implements IReplayStoreAdapter {
  private readonly store = new Map<string, SettlementRecord>();

  isProcessed(burnTxHash: string): boolean {
    return this.store.has(normalizeKey(burnTxHash));
  }

  markProcessed(burnTxHash: string, record: SettlementRecord): void {
    const key = normalizeKey(burnTxHash);
    this.store.set(key, { ...record, burnTxHash: key });
  }

  getRecord(burnTxHash: string): SettlementRecord | null {
    return this.store.get(normalizeKey(burnTxHash)) ?? null;
  }
}

/**
 * Idempotency store to track processed CCTP burn transactions and prevent double-crediting.
 */
export { FileReplayStore } from './file-store.js';

export {
  encodeSettlementRecord,
  decodeSettlementRecord,
  settlementRecordReplacer,
  settlementRecordReviver,
} from './settlement-json.js';

export class ReplayStore {
  private readonly adapter: IReplayStoreAdapter;

  constructor(adapter?: IReplayStoreAdapter) {
    this.adapter = adapter ?? new InMemoryReplayStore();
  }

  async isProcessed(burnTxHash: string): Promise<boolean> {
    return this.adapter.isProcessed(burnTxHash);
  }

  async markProcessed(burnTxHash: string, record: SettlementRecord): Promise<void> {
    await this.adapter.markProcessed(burnTxHash, record);
  }

  async getRecord(burnTxHash: string): Promise<SettlementRecord | null> {
    return this.adapter.getRecord(burnTxHash);
  }
}
