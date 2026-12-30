/**
 * A `{ key: record }` JSON file, held in memory as one JSON text per record while the file on disk
 * is unchanged. Callers back replay protection with it, so a doubt always means a re-read.
 */
import type * as NodeFs from 'node:fs';
import type * as NodeCrypto from 'node:crypto';
import type * as NodePath from 'node:path';
import { ReplayStoreError } from '../errors/index.js';
import { settlementRecordReplacer, settlementRecordReviver } from '../replay/settlement-json.js';

interface CacheEntry {
  signature: string;
  fragments: ReadonlyMap<string, string>;
}

const cache = new WeakMap<object, CacheEntry>();

interface NodeProcess {
  pid?: number;
  getBuiltinModule?: (m: string) => unknown;
}

// ponytail: lazy Node builtins via getBuiltinModule, no import-time Node dependency
function nodeProcess(): NodeProcess | undefined {
  return (globalThis as { process?: unknown }).process as NodeProcess | undefined;
}

function builtin(path: string, name: string): unknown {
  const mod = nodeProcess()?.getBuiltinModule?.(name);
  if (!mod) throw new ReplayStoreError(path, 'Node.js filesystem unavailable');
  return mod;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Not ctime: rename changes it, and the signature is taken before the rename. */
function signatureOf(s: NodeFs.BigIntStats): string {
  return [s.dev, s.ino, s.size, s.mtimeNs].join(':');
}

export function encodeRecord(record: unknown): string {
  return JSON.stringify(record, settlementRecordReplacer);
}

/** Always a fresh object, so callers cannot mutate the cache. */
export function decodeRecord(fragment: string): unknown {
  return JSON.parse(fragment, settlementRecordReviver) as unknown;
}

/** A missing file in an existing directory is empty; anything else unreadable throws ReplayStoreError. */
export function loadRecords(owner: object, path: string): ReadonlyMap<string, string> {
  const fs = builtin(path, 'node:fs') as typeof NodeFs;
  const cached = cache.get(owner);
  if (cached) {
    try {
      if (signatureOf(fs.statSync(path, { bigint: true })) === cached.signature) {
        return cached.fragments;
      }
    } catch {
      // the read below reports the error
    }
    cache.delete(owner);
  }

  let raw: string;
  let signature: string | undefined;
  try {
    const fd = fs.openSync(path, 'r');
    try {
      const before = signatureOf(fs.fstatSync(fd, { bigint: true }));
      raw = fs.readFileSync(fd, 'utf8');
      // Changed while being read: use the content once, but do not cache it.
      if (signatureOf(fs.fstatSync(fd, { bigint: true })) === before) signature = before;
    } finally {
      fs.closeSync(fd);
    }
  } catch (err: unknown) {
    if ((err as { code?: unknown }).code === 'ENOENT') {
      // A missing parent means writes will fail after a mint, so fail closed before it.
      const pathMod = nodeProcess()?.getBuiltinModule?.('node:path') as typeof NodePath | undefined;
      const parent = pathMod?.dirname(path);
      if (parent !== undefined && fs.existsSync(parent)) return new Map();
      throw new ReplayStoreError(
        path,
        parent === undefined ? 'cannot resolve parent directory' : 'parent directory does not exist'
      );
    }
    throw new ReplayStoreError(path, describe(err));
  }

  const fragments = new Map<string, string>();
  try {
    // Bigint-safe read (F1): `"…n"` strings come back as bigints.
    const parsed = decodeRecord(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new ReplayStoreError(path, 'expected a JSON object');
    }
    for (const [key, record] of Object.entries(parsed)) fragments.set(key, encodeRecord(record));
  } catch (err: unknown) {
    if (err instanceof ReplayStoreError) throw err;
    throw new ReplayStoreError(path, `corrupt JSON (${describe(err)})`);
  }
  if (signature !== undefined) cache.set(owner, { signature, fragments });
  return fragments;
}

function isArrayIndex(key: string): boolean {
  return /^(0|[1-9]\d{0,9})$/.test(key) && Number(key) < 4294967295;
}

/** Same bytes as JSON.stringify of the whole object, which puts integer keys first, ascending. */
function serialize(fragments: ReadonlyMap<string, string>): string {
  const indexes: string[] = [];
  const names: string[] = [];
  for (const key of fragments.keys()) (isArrayIndex(key) ? indexes : names).push(key);
  indexes.sort((a, b) => Number(a) - Number(b));
  const entries = indexes
    .concat(names)
    .map((key) => `${JSON.stringify(key)}:${fragments.get(key) ?? 'null'}`);
  return `{${entries.join(',')}}`;
}

/** Atomic write (unique tmp + rename, 0o600). `fragments` must not be mutated afterwards. */
export function writeRecords(
  owner: object,
  path: string,
  fragments: ReadonlyMap<string, string>
): void {
  const fs = builtin(path, 'node:fs') as typeof NodeFs;
  const crypto = builtin(path, 'node:crypto') as typeof NodeCrypto;
  const tmp = `${path}.${String(nodeProcess()?.pid ?? 0)}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, serialize(fragments), { mode: 0o600 });
    // Taken before the rename: afterwards `path` may already hold another writer's file.
    const signature = signatureOf(fs.statSync(tmp, { bigint: true }));
    fs.renameSync(tmp, path);
    cache.set(owner, { signature, fragments });
  } catch (err: unknown) {
    cache.delete(owner);
    try {
      fs.unlinkSync(tmp);
    } catch {
      // never created, or already gone
    }
    throw err;
  }
}
