import { describe, it, expect } from 'vitest';
import { applyDelivery, formatRelayAmount, hookDetails, mergeSnapshot, txLink } from './relayView.js';
import type { RelayDelivery } from '../../server/kv.js';

function delivery(id: string, over: Partial<RelayDelivery['transfer']> = {}): RelayDelivery {
  return {
    webhookId: id,
    receivedAt: '2026-12-21T10:00:00.000Z',
    verified: true,
    transfer: {
      transferId: '0x' + 'ab'.repeat(32),
      direction: 'inbound',
      sourceDomain: 6,
      destinationDomain: 27,
      sourceTxHash: '0x' + 'ab'.repeat(32),
      settlementTxHash: 'cd'.repeat(32),
      amount: '25000000',
      recipient: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
      hook: {},
      settledAt: '2026-12-21T10:00:00.000Z',
      ...over,
    },
  };
}

describe('relay feed view model', () => {
  it('formats inbound as 7-decimal Stellar units and outbound as 6-decimal CCTP units, without float math', () => {
    expect(formatRelayAmount('25000000', 'inbound')).toBe('2.5');
    expect(formatRelayAmount('25000000', 'outbound')).toBe('25');
    expect(formatRelayAmount('1', 'inbound')).toBe('0.0000001');
    expect(formatRelayAmount('1', 'outbound')).toBe('0.000001');
    expect(formatRelayAmount('9007199254740993123456', 'outbound')).toBe('9007199254740993.123456');
  });

  it('decodes the memo, anchor transaction id and the other metadata keys', () => {
    const rows = hookDetails({
      memo: { type: 'text', value: 'invoice 42' },
      anchorTransactionId: 'tx-9',
      routeId: 'r1',
      opaque: '0xdead',
    });
    expect(rows).toEqual([
      { label: 'Memo', value: 'invoice 42' },
      { label: 'Anchor transaction', value: 'tx-9' },
      { label: 'Route', value: 'r1' },
      { label: 'Opaque data', value: '0xdead' },
    ]);
    expect(hookDetails(undefined)).toEqual([]);
  });

  it('labels non-text memos with their type', () => {
    expect(hookDetails({ memo: { type: 'id', value: '77' } })).toEqual([{ label: 'Memo (id)', value: '77' }]);
  });

  it('links Stellar hashes to stellar.expert and Base hashes to the Base explorer only', () => {
    expect(txLink(27, 'cd'.repeat(32), 'testnet')).toBe(`https://stellar.expert/explorer/testnet/tx/${'cd'.repeat(32)}`);
    expect(txLink(6, '0x' + 'ab'.repeat(32), 'mainnet')).toBe(`https://basescan.org/tx/0x${'ab'.repeat(32)}`);
    expect(txLink(0, '0x' + 'ab'.repeat(32), 'mainnet')).toBeNull();
    expect(txLink(27, 'cd'.repeat(32), null)).toBeNull();
  });

  it('a snapshot replaces the list; a delivery is prepended once', () => {
    const a = delivery('a');
    const b = delivery('b');
    expect(mergeSnapshot([b, a]).map((d) => d.webhookId)).toEqual(['b', 'a']);
    expect(applyDelivery([a], b).map((d) => d.webhookId)).toEqual(['b', 'a']);
    expect(applyDelivery([b, a], b)).toHaveLength(2);
    expect(applyDelivery(Array.from({ length: 50 }, (_, i) => delivery(String(i))), b)).toHaveLength(50);
  });
});
