import type { SettledTransfer } from '../../src/types.js';

export const SECRET = 'whsec_' + Buffer.from('relay-test-secret-0123456789abcdef').toString('base64');

export function sampleTransfer(overrides: Partial<SettledTransfer> = {}): SettledTransfer {
  return {
    transferId: '0x' + 'ab'.repeat(32),
    direction: 'inbound',
    sourceDomain: 0,
    destinationDomain: 27,
    sourceTxHash: '0x' + 'ab'.repeat(32),
    settlementTxHash: 'cd'.repeat(32),
    amount: '25000000',
    recipient: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
    hook: { raw: '0x' },
    settledAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}
