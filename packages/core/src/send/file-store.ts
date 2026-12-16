import { ReplayStoreError } from '../errors/index.js';
import { settlementRecordReplacer, settlementRecordReviver } from '../replay/settlement-json.js';
import { assertValidOutboundUpdate, type OutboundRecord, type OutboundStore } from './store.js';

function describeErr(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * File-backed outbound idempotency store with atomic writes (tmp + rename) and 0o600 permissions.
 * Fails closed with ReplayStoreError if the store cannot be read or its parent directory is missing.
 */
export class FileOutboundStore implements OutboundStore {
  constructor(private readonly path: string) {}

  private readAll(): Record<string, OutboundRecord> {
    const proc = (globalThis as { process?: unknown }).process as
      | { getBuiltinModule?: (m: string) => unknown }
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
      throw new ReplayStoreError(this.path, describeErr(err));
    }

    try {
      const parsed: unknown = JSON.parse(raw, settlementRecordReviver);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new ReplayStoreError(this.path, 'expected a JSON object');
      }
      return parsed as Record<string, OutboundRecord>;
    } catch (err: unknown) {
      if (err instanceof ReplayStoreError) throw err;
      throw new ReplayStoreError(this.path, `corrupt JSON (${describeErr(err)})`);
    }
  }

  private writeAll(all: Record<string, OutboundRecord>): void {
    const proc = (globalThis as { process?: unknown }).process as
      | {
          getBuiltinModule?: (m: string) => {
            writeFileSync(p: string, d: string, o: unknown): void;
            renameSync(o: string, n: string): void;
          };
        }
      | undefined;
    const fs = proc?.getBuiltinModule?.('node:fs');
    if (!fs) throw new ReplayStoreError(this.path, 'Node.js filesystem unavailable');
    const tmp = `${this.path}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, settlementRecordReplacer), { mode: 0o600 });
    fs.renameSync(tmp, this.path);
  }

  async get(idempotencyKey: string): Promise<OutboundRecord | null> {
    return Promise.resolve(this.readAll()[idempotencyKey] ?? null);
  }

  async put(record: OutboundRecord): Promise<void> {
    const all = this.readAll();
    assertValidOutboundUpdate(all[record.idempotencyKey], record);
    all[record.idempotencyKey] = { ...record };
    this.writeAll(all);
    return Promise.resolve();
  }
}
