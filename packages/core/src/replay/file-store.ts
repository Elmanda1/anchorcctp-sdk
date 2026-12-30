import type { IReplayStoreAdapter, SettlementRecord } from './index.js';
import { withFileLock } from '../internal/file-lock.js';
import { decodeRecord, encodeRecord, loadRecords, writeRecords } from '../internal/json-record-file.js';

/** 0x keys keep the v1 transformation; any other key (e.g. `5:<base58>`) is only trimmed, never case-folded. */
function normalizeKey(h: string): string {
  return /^0x/i.test(h.trim()) ? '0x' + h.trim().slice(2).toLowerCase() : h.trim();
}

/**
 * File-backed replay store with atomic writes (tmp+rename) and 0o600 permissions.
 * Use for production persistence; survives process restarts and may be shared by several processes.
 *
 * `markProcessed` holds `<path>.lock` for its read-modify-write so writers keep each other's records.
 * A lockfile older than 10s is reclaimed, and after 15s of waiting (or if it cannot be created) the
 * write goes ahead unlocked: it follows a confirmed mint, so failing to record it is worse than the
 * risk of a lost update. FileOutboundStore deliberately differs: it refuses instead of reclaiming,
 * because there reclaiming could allow a double burn.
 */
export class FileReplayStore implements IReplayStoreAdapter {
  constructor(private readonly path: string) {}

  private read(): ReadonlyMap<string, string> {
    return loadRecords(this, this.path);
  }

  private write(all: ReadonlyMap<string, string>): void {
    writeRecords(this, this.path, all);
  }

  isProcessed(burnTxHash: string): boolean {
    return this.read().has(normalizeKey(burnTxHash));
  }

  markProcessed(burnTxHash: string, record: SettlementRecord): void {
    const key = normalizeKey(burnTxHash);
    withFileLock(`${this.path}.lock`, () => {
      // Read under the lock, so another writer's records are included.
      const all = new Map(this.read());
      all.set(key, encodeRecord({ ...record, burnTxHash: key }));
      this.write(all);
    });
  }

  getRecord(burnTxHash: string): SettlementRecord | null {
    const fragment = this.read().get(normalizeKey(burnTxHash));
    return fragment === undefined ? null : (decodeRecord(fragment) as SettlementRecord | null);
  }
}
