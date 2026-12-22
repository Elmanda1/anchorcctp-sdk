import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RelayDeliveryList } from './RelayPanel';
import type { RelayDelivery } from '../../server/kv';

const delivery: RelayDelivery = {
  webhookId: 'msg_1',
  receivedAt: '2026-12-21T10:00:00.000Z',
  verified: true,
  transfer: {
    transferId: '0x' + 'ab'.repeat(32),
    direction: 'inbound',
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTxHash: '0x' + 'ab'.repeat(32),
    settlementTxHash: 'cd'.repeat(32),
    amount: '25500000',
    recipient: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
    hook: { metadata: { memo: { type: 'text', value: 'invoice 42' }, anchorTransactionId: 'tx-9' } },
    settledAt: '2026-12-21T10:00:00.000Z',
  },
};

describe('Relay panel list', () => {
  it('renders a delivery with the verified badge in words and the decoded memo', () => {
    const html = renderToStaticMarkup(<RelayDeliveryList deliveries={[delivery]} network="testnet" sinkUrl="https://x/api/relay/sink" />);
    expect(html).toContain('Signature verified');
    expect(html).toContain('invoice 42');
    expect(html).toContain('tx-9');
    expect(html).toContain('25.5 USDC');
    expect(html).toContain('Inbound');
    expect(html).toContain('https://stellar.expert/explorer/testnet/tx/' + 'cd'.repeat(32));
    expect(html).toContain('https://sepolia.basescan.org/tx/0x' + 'ab'.repeat(32));
  });

  it('explains how to point a relay at the sink when the feed is empty', () => {
    const html = renderToStaticMarkup(<RelayDeliveryList deliveries={[]} network={null} sinkUrl="https://demo.test/api/relay/sink" />);
    expect(html).toContain('https://demo.test/api/relay/sink');
    expect(html).not.toContain('Signature verified');
  });
});
