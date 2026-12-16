import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileOutboundStore } from '../../src/send/file-store.js';
import { IdempotencyConflictError, ReplayStoreError } from '../../src/errors/index.js';
import type { OutboundRecord } from '../../src/send/store.js';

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
});
