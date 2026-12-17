import {
  InMemoryOutboundStore,
  type OutboundRecord,
} from '../../src/send/store.js';
import { IdempotencyConflictError, InvalidConfigError } from '../../src/errors/index.js';

function baseRecord(overrides: Partial<OutboundRecord> = {}): OutboundRecord {
  return {
    idempotencyKey: 'key-1',
    paramsFingerprint: 'fp-abc',
    status: 'pending',
    cctpAmount: 1_000_000n,
    dustStroops: 0n,
    maxFee: 100n,
    destinationDomain: 6,
    updatedAt: '2026-12-16T00:00:00.000Z',
    ...overrides,
  };
}

describe('send/store (S3)', () => {
  it('transitions pending -> burned -> attested -> minted', async () => {
    const store = new InMemoryOutboundStore();
    await store.put(baseRecord());

    await store.put(baseRecord({ status: 'burned', burnTxHash: 'burn123' }));
    expect((await store.get('key-1'))?.status).toBe('burned');

    await store.put(baseRecord({ status: 'attested', burnTxHash: 'burn123', message: '0x11', attestation: '0x22' }));
    expect((await store.get('key-1'))?.status).toBe('attested');

    await store.put(baseRecord({ status: 'minted', burnTxHash: 'burn123', message: '0x11', attestation: '0x22', mintTxHash: '0x33' }));
    expect((await store.get('key-1'))?.mintTxHash).toBe('0x33');
  });

  it('rejects a reused idempotency key with different params', async () => {
    const store = new InMemoryOutboundStore();
    await store.put(baseRecord({ paramsFingerprint: 'fp-1' }));
    await expect(
      store.put(baseRecord({ paramsFingerprint: 'fp-2' }))
    ).rejects.toThrow(IdempotencyConflictError);
  });

  it('rejects backward status transitions', async () => {
    const store = new InMemoryOutboundStore();
    await store.put(baseRecord({ status: 'burned', burnTxHash: 'burn123' }));
    await expect(
      store.put(baseRecord({ status: 'pending' }))
    ).rejects.toThrow(InvalidConfigError);
  });

  it('lock(key) grants one holder at a time per key', async () => {
    const store = new InMemoryOutboundStore();
    const release = await store.lock('a');
    expect(release).not.toBeNull();
    expect(await store.lock('a')).toBeNull();
    expect(await store.lock('b')).not.toBeNull();
    release?.();
    expect(await store.lock('a')).not.toBeNull();
  });
});
