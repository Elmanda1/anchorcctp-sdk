import { createHash } from 'node:crypto';
import { ReplayStoreError } from '../errors/index.js';
import { decodeRecord, encodeRecord, loadRecords, writeRecords } from '../internal/json-record-file.js';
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

  private readAll(): ReadonlyMap<string, string> {
    return loadRecords(this, this.path);
  }

  private writeAll(all: ReadonlyMap<string, string>): void {
    writeRecords(this, this.path, all);
  }

  async get(idempotencyKey: string): Promise<OutboundRecord | null> {
    const fragment = this.readAll().get(idempotencyKey);
    return Promise.resolve(
      fragment === undefined ? null : (decodeRecord(fragment) as OutboundRecord | null)
    );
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
      const all = new Map(this.readAll());
      const fragment = all.get(record.idempotencyKey);
      assertValidOutboundUpdate(
        fragment === undefined ? undefined : (decodeRecord(fragment) as OutboundRecord),
        record
      );
      all.set(record.idempotencyKey, encodeRecord(record));
      this.writeAll(all);
    } finally {
      release();
    }
    return Promise.resolve();
  }
}
