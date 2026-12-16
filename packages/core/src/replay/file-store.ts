import type { IReplayStoreAdapter, SettlementRecord } from './index.js';
import { ReplayStoreError } from '../errors/index.js';
import { settlementRecordReplacer, settlementRecordReviver } from './settlement-json.js';

/** 0x keys keep the v1 transformation; any other key (e.g. `5:<base58>`) is only trimmed, never case-folded. */
function normalizeKey(h: string): string {
  return /^0x/i.test(h.trim()) ? '0x' + h.trim().slice(2).toLowerCase() : h.trim();
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * File-backed replay store with atomic writes (tmp+rename) and 0o600 permissions.
 * Use for production persistence; survives process restarts sharing one JSON file.
 */
export class FileReplayStore implements IReplayStoreAdapter {
  constructor(private readonly path: string) {}

  private read(): Record<string, SettlementRecord> {
    // ponytail: lazy Node fs via getBuiltinModule — no import-time Node dependency
    const proc = (globalThis as { process?: unknown }).process as
      | {
          getBuiltinModule?: (m: string) => unknown;
        }
      | undefined;
    const fs = proc?.getBuiltinModule?.('node:fs') as
      | { readFileSync(p: string, e: string): string; existsSync?(p: string): boolean }
      | undefined;
    if (!fs) {
      throw new ReplayStoreError(this.path, 'Node.js filesystem unavailable');
    }

    let raw: string;
    try {
      raw = fs.readFileSync(this.path, 'utf8');
    } catch (err: unknown) {
      if ((err as { code?: unknown }).code === 'ENOENT') {
        // A missing file in an existing directory is a fresh store. A missing
        // parent means writes will fail after a mint, so fail closed before it.
        const pathMod = proc?.getBuiltinModule?.('node:path') as
          | { dirname(p: string): string }
          | undefined;
        const parent = pathMod?.dirname(this.path);
        if (parent !== undefined && typeof fs.existsSync === 'function' && fs.existsSync(parent)) {
          return {};
        }
        throw new ReplayStoreError(
          this.path,
          parent === undefined ? 'cannot resolve parent directory' : 'parent directory does not exist'
        );
      }
      throw new ReplayStoreError(this.path, describe(err));
    }

    try {
      // Bigint-safe read (F1): `amount`/`dust` come back as bigints, not strings.
      const parsed: unknown = JSON.parse(raw, settlementRecordReviver);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new ReplayStoreError(this.path, 'expected a JSON object');
      }
      return parsed as Record<string, SettlementRecord>;
    } catch (err: unknown) {
      if (err instanceof ReplayStoreError) throw err;
      throw new ReplayStoreError(this.path, `corrupt JSON (${describe(err)})`);
    }
  }

  private write(all: Record<string, SettlementRecord>): void {
    const proc = (globalThis as { process?: unknown }).process as
      | { getBuiltinModule?: (m: string) => { writeFileSync(p: string, d: string, o: unknown): void; renameSync(o: string, n: string): void } }
      | undefined;
    const fs = proc?.getBuiltinModule?.('node:fs');
    if (!fs) throw new Error('FileReplayStore requires Node.js (no fs in browser)');
    const tmp = this.path + '.tmp';
    // Bigint-safe write (F1): settlement records carry bigint `amount`/`dust`, and a
    // bare JSON.stringify throws on those — which would strand a confirmed mint with
    // no durable `settled` record, so a retry could re-enter receive().
    fs.writeFileSync(tmp, JSON.stringify(all, settlementRecordReplacer), { mode: 0o600 });
    fs.renameSync(tmp, this.path);
  }

  isProcessed(burnTxHash: string): boolean {
    return normalizeKey(burnTxHash) in this.read();
  }

  markProcessed(burnTxHash: string, record: SettlementRecord): void {
    const key = normalizeKey(burnTxHash);
    const all = this.read();
    all[key] = { ...record, burnTxHash: key };
    this.write(all);
  }

  getRecord(burnTxHash: string): SettlementRecord | null {
    return this.read()[normalizeKey(burnTxHash)] ?? null;
  }
}
