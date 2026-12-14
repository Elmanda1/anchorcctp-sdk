import { encodeSettlementRecord, decodeSettlementRecord } from '../../src/replay/index.js';

describe('settlement record JSON (bigint-safe)', () => {
  it('encodes bigints as "…n" strings and decodes them back to bigints', () => {
    const encoded = encodeSettlementRecord({
      burnTxHash: '0xabc',
      txHash: 'M1',
      amount: 123n,
      dust: 0n,
      sourceDomain: 6,
      destinationAddress: 'GDEST',
      timestamp: 't',
      status: 'settled',
    });
    expect(encoded).toContain('"123n"');
    expect(encoded).toContain('"0n"');
    const decoded = decodeSettlementRecord(encoded);
    expect(decoded.amount).toBe(123n);
    expect(decoded.dust).toBe(0n);
    expect(decoded.status).toBe('settled');
    expect(decoded.sourceDomain).toBe(6);
  });

  it('tolerates records written without bigint fields or with legacy numeric values', () => {
    const bare = decodeSettlementRecord('{"burnTxHash":"0xabc","txHash":"M1","status":"submitted"}');
    expect(bare.amount).toBeUndefined();
    expect(bare.dust).toBeUndefined();
    expect(bare.status).toBe('submitted');

    // Legacy value (written before the bigint encoding existed) must not crash.
    const legacy = decodeSettlementRecord('{"burnTxHash":"0xabc","txHash":"M1","amount":5}');
    expect(legacy.txHash).toBe('M1');
  });

  it('handles negative and zero bigints, and leaves look-alike strings alone', () => {
    const encoded = encodeSettlementRecord({
      burnTxHash: '0xabc',
      txHash: 'M1',
      amount: 0n,
      dust: -7n,
      destinationAddress: 'Gn0tAbigint',
    });
    const decoded = decodeSettlementRecord(encoded);
    expect(decoded.amount).toBe(0n);
    expect(decoded.dust).toBe(-7n);
    expect(decoded.destinationAddress).toBe('Gn0tAbigint');
  });
});
