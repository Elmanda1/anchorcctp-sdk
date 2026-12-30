import type { ReceiveResult, SendResult } from '@anchor-cctp/core-sdk';
import { toSettledTransfer } from '../src/normalize.js';
import { validateSettledTransfer } from '../src/validate.js';

const BURN = '0x' + 'ab'.repeat(32);
const G = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';

const received: ReceiveResult = {
  amount: 25_000_000n,
  dust: 0n,
  txHash: 'cd'.repeat(32),
  settled: true,
  hook: {
    unknownEntries: [],
    raw: '0x0102',
    metadata: { memo: { type: 'id', value: 42n }, routeId: 'main', opaque: new Uint8Array([1, 2]) },
  },
  finality: { requested: 1000, executed: 1000, mode: 'fast' },
  fee: { max: 0n, executed: 0n },
};

describe('toSettledTransfer', () => {
  it('maps an inbound receive result with decimal-string amounts and JSON-safe metadata', () => {
    const t = toSettledTransfer({
      direction: 'inbound',
      sourceDomain: 0,
      burnTxHash: BURN,
      recipient: G,
      result: received,
      settledAt: new Date('2026-12-21T10:00:00Z'),
    });
    expect(t).toEqual({
      transferId: BURN,
      direction: 'inbound',
      sourceDomain: 0,
      destinationDomain: 27,
      sourceTxHash: BURN,
      settlementTxHash: 'cd'.repeat(32),
      amount: '25000000',
      recipient: G,
      hook: {
        raw: '0x0102',
        metadata: { memo: { type: 'id', value: '42' }, routeId: 'main', opaque: '0x0102' },
      },
      settledAt: '2026-12-21T10:00:00.000Z',
    });
    expect(JSON.parse(JSON.stringify(t))).toEqual(t);
    expect(validateSettledTransfer(t)).toEqual(t);
  });

  it('encodes text and hash memos', () => {
    const base = { direction: 'inbound' as const, sourceDomain: 0, burnTxHash: BURN, recipient: G, settledAt: new Date(0) };
    const text = toSettledTransfer({ ...base, result: { ...received, hook: { unknownEntries: [], raw: '0x', metadata: { memo: { type: 'text', value: 'hi' } } } } });
    expect(text.hook.metadata?.memo).toEqual({ type: 'text', value: 'hi' });
    const hash = toSettledTransfer({ ...base, result: { ...received, hook: { unknownEntries: [], raw: '0x', metadata: { memo: { type: 'hash', value: new Uint8Array([255, 0]) } } } } });
    expect(hash.hook.metadata?.memo).toEqual({ type: 'hash', value: '0xff00' });
  });

  it('refuses an inbound result that is not settled', () => {
    expect(() =>
      toSettledTransfer({ direction: 'inbound', sourceDomain: 0, burnTxHash: BURN, recipient: G, result: { ...received, settled: false }, settledAt: new Date(0) }),
    ).toThrow(/not settled/);
  });

  const minted: SendResult = {
    idempotencyKey: 'k1',
    status: 'minted',
    burnTxHash: 'ef'.repeat(32),
    cctpAmount: 5_000_000n,
    dustStroops: 0n,
    maxFee: 0n,
    mintTxHash: '0x' + '12'.repeat(32),
    destinationDomain: 0,
  };

  it('maps an outbound minted send result', () => {
    const t = toSettledTransfer({ direction: 'outbound', recipient: '0x' + '34'.repeat(20), result: minted, settledAt: new Date(0) });
    expect(t).toMatchObject({
      transferId: minted.burnTxHash,
      direction: 'outbound',
      sourceDomain: 27,
      destinationDomain: 0,
      sourceTxHash: minted.burnTxHash,
      settlementTxHash: minted.mintTxHash,
      amount: '5000000',
      hook: { raw: '0x' },
    });
    expect(validateSettledTransfer(t)).toEqual(t);
  });

  it('refuses an outbound result that has not minted', () => {
    expect(() =>
      toSettledTransfer({ direction: 'outbound', recipient: 'x', result: { ...minted, status: 'attested', mintTxHash: undefined }, settledAt: new Date(0) }),
    ).toThrow(/not minted/);
  });
});
