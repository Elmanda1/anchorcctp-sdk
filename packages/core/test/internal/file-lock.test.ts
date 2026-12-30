import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withFileLock } from '../../src/internal/file-lock.js';

describe('withFileLock', () => {
  let dir = '';
  let lock = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'anchorcctp-lock-'));
    lock = join(dir, 'records.json.lock');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('holds the lock while running and removes it even when the work throws', () => {
    expect(withFileLock(lock, () => existsSync(lock))).toBe(true);
    expect(existsSync(lock)).toBe(false);
    expect(() =>
      withFileLock(lock, () => {
        throw new Error('boom');
      })
    ).toThrow('boom');
    expect(existsSync(lock)).toBe(false);
  });

  it('waits for a fresh foreign lock to be released, then takes it', () => {
    writeFileSync(lock, '');
    let waits = 0;
    const sleep = (): void => {
      if (++waits === 3) unlinkSync(lock);
    };
    expect(withFileLock(lock, () => existsSync(lock), { sleep })).toBe(true);
    expect(waits).toBe(3);
    expect(existsSync(lock)).toBe(false);
  });

  it('runs without the lock after the maximum wait and leaves the foreign lock', () => {
    writeFileSync(lock, '');
    expect(withFileLock(lock, () => 'ran', { maxWaitMs: 30 })).toBe('ran');
    expect(existsSync(lock)).toBe(true);
  });

  it('runs without the lock when the lockfile cannot be created', () => {
    expect(withFileLock(join(dir, 'no', 'x.lock'), () => 'ran')).toBe('ran');
  });

  it('does not remove a lock that someone else took over', () => {
    withFileLock(lock, () => {
      unlinkSync(lock);
      writeFileSync(lock, 'theirs');
    });
    expect(existsSync(lock)).toBe(true);
  });
});
