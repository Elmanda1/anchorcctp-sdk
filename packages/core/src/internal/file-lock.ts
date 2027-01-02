/**
 * Advisory cross-process lock (exclusive `wx` lockfile) around a short synchronous section. It
 * never blocks the work: past `maxWaitMs`, or if the lockfile cannot be created, `fn` runs without.
 */
import type * as NodeFs from 'node:fs';

const STEP_MS = 10;

export interface FileLockOptions {
  /** A lockfile older than this was left by a crash. */
  staleMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => void;
}

function block(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Returns the open fd of our lockfile, or undefined to go ahead unlocked. */
function acquire(
  fs: typeof NodeFs,
  lockPath: string,
  { staleMs = 10_000, maxWaitMs = 15_000, sleep = block }: FileLockOptions
): number | undefined {
  const isWin32 =
    (globalThis as { process?: { platform?: string } }).process?.platform === 'win32';
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    try {
      return fs.openSync(lockPath, 'wx', 0o600);
    } catch (err: unknown) {
      const code = (err as { code?: unknown }).code;
      // NTFS reports EPERM/EACCES when opening a lockfile that another process is unlinking.
      const contended = code === 'EEXIST' || (isWin32 && (code === 'EPERM' || code === 'EACCES'));
      if (!contended) return undefined;
      if (Date.now() >= deadline) return undefined;
      if (code !== 'EEXIST') {
        sleep(STEP_MS);
        continue;
      }
    }
    if (Date.now() >= deadline) return undefined;
    try {
      if (Date.now() - fs.statSync(lockPath).mtimeMs > staleMs) {
        // ponytail: two waiters can both reclaim; an OS lock would need a native dependency
        fs.unlinkSync(lockPath);
        continue;
      }
    } catch {
      // released meanwhile, or not removable
    }
    sleep(STEP_MS);
  }
}

/** Removes the lockfile only if it is still ours: a stalled holder may have been reclaimed. */
function release(fs: typeof NodeFs, lockPath: string, fd: number): void {
  try {
    // The open fd keeps our inode from being reused until the comparison is done.
    if (fs.statSync(lockPath, { bigint: true }).ino === fs.fstatSync(fd, { bigint: true }).ino) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // already gone
  } finally {
    fs.closeSync(fd);
  }
}

/** Runs `fn` holding `lockPath` when it can be had. Without a filesystem, just runs `fn`. */
export function withFileLock<T>(lockPath: string, fn: () => T, options: FileLockOptions = {}): T {
  const proc = (globalThis as { process?: unknown }).process as
    | { getBuiltinModule?: (m: string) => unknown }
    | undefined;
  const fs = proc?.getBuiltinModule?.('node:fs') as typeof NodeFs | undefined;
  if (!fs) return fn();
  const fd = acquire(fs, lockPath, options);
  try {
    return fn();
  } finally {
    if (fd !== undefined) release(fs, lockPath, fd);
  }
}
