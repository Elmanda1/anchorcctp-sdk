import type { IReplayStoreAdapter, SettlementRecord } from './index.js';
import { decodeRecord, encodeRecord, loadRecords, writeRecords } from '../internal/json-record-file.js';

/** 0x keys keep the v1 transformation; any other key (e.g. `5:<base58>`) is only trimmed, never case-folded. */
function normalizeKey(h: string): string {
  return /^0x/i.test(h.trim()) ? '0x' + h.trim().slice(2).toLowerCase() : h.trim();
}

/**
 * File-backed replay store with atomic writes (tmp+rename) and 0o600 permissions.
 * Use for production persistence; survives process restarts sharing one JSON file.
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
    const all = new Map(this.read());
    all.set(key, encodeRecord({ ...record, burnTxHash: key }));
    this.write(all);
  }

  getRecord(burnTxHash: string): SettlementRecord | null {
    const fragment = this.read().get(normalizeKey(burnTxHash));
    return fragment === undefined ? null : (decodeRecord(fragment) as SettlementRecord | null);
  }
}
