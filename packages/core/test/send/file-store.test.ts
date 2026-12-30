import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileOutboundStore } from '../../src/send/file-store.js';
import { IdempotencyConflictError, ReplayStoreError } from '../../src/errors/index.js';
import type { OutboundRecord } from '../../src/send/store.js';
import { settlementRecordReplacer } from '../../src/replay/settlement-json.js';

function makeRecord(overrides: Partial<OutboundRecord> = {}): OutboundRecord {
  return {
    idempotencyKey: 'key-file-1',
    paramsFingerprint: 'fp-file-1',
    status: 'pending',
    cctpAmount: 1_000_000n,
    dustStroops: 9n,
    maxFee: 100n,
    destinationDomain: 6,
    updatedAt: '2026-12-16T00:00:00.000Z',
    ...overrides,
  };
}

describe('send/file-store (S3)', () => {
  let dir = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'anchorcctp-outbound-'));
  });

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('persists BigInt fields across restarts and enforces idempotency conflict', async () => {
    const file = join(dir, 'outbound.json');
    const store1 = new FileOutboundStore(file);
    await store1.put(makeRecord());
    await store1.put(makeRecord({ status: 'burned', burnTxHash: 'stellar-hash-1' }));

    const store2 = new FileOutboundStore(file);
    const loaded = await store2.get('key-file-1');
    expect(loaded?.status).toBe('burned');
    expect(loaded?.cctpAmount).toBe(1_000_000n);
    expect(loaded?.dustStroops).toBe(9n);
    expect(loaded?.burnTxHash).toBe('stellar-hash-1');

    await expect(
      store2.put(makeRecord({ paramsFingerprint: 'different-fp' }))
    ).rejects.toThrow(IdempotencyConflictError);
  });

  it('fails closed when the outbound store is unreadable', async () => {
    const missingParent = join(dir, 'nonexistent-subdir', 'outbound.json');
    const storeMissing = new FileOutboundStore(missingParent);
    await expect(storeMissing.get('k')).rejects.toThrow(ReplayStoreError);

    const corruptFile = join(dir, 'corrupt.json');
    writeFileSync(corruptFile, '{not valid json', 'utf8');
    const storeCorrupt = new FileOutboundStore(corruptFile);
    await expect(storeCorrupt.get('k')).rejects.toThrow(ReplayStoreError);
  });

  it('lock(key) is exclusive across store instances and released afterwards', async () => {
    const file = join(dir, 'outbound.json');
    const a = new FileOutboundStore(file);
    const b = new FileOutboundStore(file);
    const release = await a.lock('k1');
    expect(release).not.toBeNull();
    expect(await b.lock('k1')).toBeNull();
    const other = await b.lock('k2');
    expect(other).not.toBeNull();
    other?.();
    release?.();
    const again = await b.lock('k1');
    expect(again).not.toBeNull();
    again?.();
  });

  it('put fails closed with ReplayStoreError while the store lockfile is held, and leaves no lock or tmp file', async () => {
    const file = join(dir, 'outbound.json');
    const store = new FileOutboundStore(file);
    writeFileSync(`${file}.lock`, '', { flag: 'wx' });
    await expect(store.put(makeRecord())).rejects.toThrow(ReplayStoreError);
    rmSync(`${file}.lock`);

    await store.put(makeRecord());
    expect(existsSync(`${file}.lock`)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
  });

  it('sees a record another store instance wrote after this one cached the file', async () => {
    const file = join(dir, 'outbound.json');
    const a = new FileOutboundStore(file);
    const b = new FileOutboundStore(file);
    await a.put(makeRecord({ idempotencyKey: 'first' }));
    expect(await a.get('from-b')).toBeNull();

    await b.put(makeRecord({ idempotencyKey: 'from-b' }));
    expect((await a.get('from-b'))?.status).toBe('pending');

    await a.put(makeRecord({ idempotencyKey: 'from-a' }));
    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(onDisk).sort()).toEqual(['first', 'from-a', 'from-b']);
  });

  it('validates an update against the record another instance wrote', async () => {
    const file = join(dir, 'outbound.json');
    const a = new FileOutboundStore(file);
    await a.put(makeRecord());
    await new FileOutboundStore(file).put(makeRecord({ status: 'burned', burnTxHash: 'h' }));
    await expect(a.put(makeRecord({ status: 'pending' }))).rejects.toThrow(
      'Invalid outbound status transition'
    );
  });

  it('reports a file deleted after caching as empty', async () => {
    const file = join(dir, 'outbound.json');
    const store = new FileOutboundStore(file);
    await store.put(makeRecord());
    expect(await store.get('key-file-1')).not.toBeNull();
    unlinkSync(file);
    expect(await store.get('key-file-1')).toBeNull();
  });

  it('fails closed when the file is corrupted after caching', async () => {
    const file = join(dir, 'outbound.json');
    const store = new FileOutboundStore(file);
    await store.put(makeRecord());
    expect(await store.get('key-file-1')).not.toBeNull();
    writeFileSync(file, '{"truncated":', 'utf8');
    await expect(store.get('key-file-1')).rejects.toThrow(ReplayStoreError);
    await expect(store.put(makeRecord())).rejects.toThrow(ReplayStoreError);
    expect(readFileSync(file, 'utf8')).toBe('{"truncated":');
  });

  it('is not affected by mutating a returned record', async () => {
    const store = new FileOutboundStore(join(dir, 'outbound.json'));
    await store.put(makeRecord({ priorBurnHashes: ['a'] }));
    const first = await store.get('key-file-1');
    first?.priorBurnHashes?.push('b');
    if (first) first.status = 'minted';
    expect(await store.get('key-file-1')).toEqual(makeRecord({ priorBurnHashes: ['a'] }));
  });

  it('writes the same bytes as stringifying the whole store, and leaves no tmp file', async () => {
    const file = join(dir, 'outbound.json');
    const store = new FileOutboundStore(file);
    const expected: Record<string, OutboundRecord> = {};
    for (const idempotencyKey of ['zeta', '10', '2']) {
      await store.put(makeRecord({ idempotencyKey }));
      expected[idempotencyKey] = makeRecord({ idempotencyKey });
    }
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(expected, settlementRecordReplacer));
    expect(readdirSync(dir)).toEqual(['outbound.json']);
  });

  const itReadOnlyDir = process.platform === 'win32' || process.getuid?.() === 0 ? it.skip : it;

  itReadOnlyDir('keeps earlier records and drops the new one when a write fails', async () => {
    const file = join(dir, 'outbound.json');
    const store = new FileOutboundStore(file);
    await store.put(makeRecord());
    chmodSync(dir, 0o500);
    try {
      await expect(store.put(makeRecord({ idempotencyKey: 'new' }))).rejects.toThrow();
      expect(await store.get('key-file-1')).not.toBeNull();
      expect(await store.get('new')).toBeNull();
    } finally {
      chmodSync(dir, 0o700);
    }
  });
});
