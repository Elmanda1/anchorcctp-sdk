import { createHash, randomBytes } from 'node:crypto';
import { ReplayStoreError } from '../errors/index.js';
import { settlementRecordReplacer, settlementRecordReviver } from '../replay/settlement-json.js';
import { assertValidOutboundUpdate, type OutboundRecord, type OutboundStore } from './store.js';

function describeErr(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface LockFs {
  openSync(p: string, flags: string, mode?: number): number;
  closeSync(fd: number): void;
  unlinkSync(p: string): void;
}

/**
 * File-backed outbound idempotency store with atomic writes (tmp + rename) and 0o600 permissions.
 * Fails closed with ReplayStoreError if the store cannot be read or its parent directory is missing.
 *
 * Locking (cross-process, via exclusive `wx` lockfiles):
 * - `put` holds `<path>.lock` for its read-modify-write; if that file exists it throws
 *   ReplayStoreError instead of waiting.
 * - `lock(key)` holds `<path>.<sha256(key)[:16]>.lock` for the in-flight send; if it exists it
 *   returns `null`.
 * Stale locks are NOT reclaimed automatically (reclaiming could allow a double burn): after a
 * crash, delete the lockfile by hand once you have confirmed no send() is running.
 */
export class FileOutboundStore implements OutboundStore {
  constructor(private readonly path: string) {}

  private fs(): LockFs {
    const proc = (globalThis as { process?: unknown }).process as
      | { getBuiltinModule?: (m: string) => unknown }
      | undefined;
    const fs = proc?.getBuiltinModule?.('node:fs') as LockFs | undefined;
    if (!fs) throw new ReplayStoreError(this.path, 'Node.js filesystem unavailable');
    return fs;
  }

  /** Creates the lockfile exclusively; returns a release function, or null if it already exists. */
  private acquire(lockPath: string): (() => void) | null {
    const fs = this.fs();
    let fd: number;
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600);
    } catch (err: unknown) {
      if ((err as { code?: unknown }).code === 'EEXIST') return null;
      throw new ReplayStoreError(this.path, `cannot create lock ${lockPath} (${describeErr(err)})`);
    }
    fs.closeSync(fd);
    return () => {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // already gone
      }
    };
  }

  async lock(idempotencyKey: string): Promise<(() => void) | null> {
    const id = createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 16);
    return Promise.resolve(this.acquire(`${this.path}.${id}.lock`));
  }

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
          pid?: number;
          getBuiltinModule?: (m: string) => {
            writeFileSync(p: string, d: string, o: unknown): void;
            renameSync(o: string, n: string): void;
          };
        }
      | undefined;
    const fs = proc?.getBuiltinModule?.('node:fs');
    if (!fs) throw new ReplayStoreError(this.path, 'Node.js filesystem unavailable');
    const tmp = `${this.path}.${String(proc?.pid ?? 0)}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, settlementRecordReplacer), { mode: 0o600 });
    fs.renameSync(tmp, this.path);
  }

  async get(idempotencyKey: string): Promise<OutboundRecord | null> {
    return Promise.resolve(this.readAll()[idempotencyKey] ?? null);
  }

  async put(record: OutboundRecord): Promise<void> {
    const release = this.acquire(`${this.path}.lock`);
    if (!release) {
      throw new ReplayStoreError(
        this.path,
        `lockfile ${this.path}.lock is held by another writer; retry, or delete it if no process is running`
      );
    }
    try {
      const all = this.readAll();
      assertValidOutboundUpdate(all[record.idempotencyKey], record);
      all[record.idempotencyKey] = { ...record };
      this.writeAll(all);
    } finally {
      release();
    }
    return Promise.resolve();
  }
}
