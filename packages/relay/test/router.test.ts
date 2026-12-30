import { route } from '../src/router.js';
import type { SepRoute, WebhookRoute } from '../src/types.js';
import { USDC_ISSUER } from './support/anchor-platform.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';

const webhook: WebhookRoute = { id: 'main', url: 'https://hooks.example/cctp', secret: SECRET };
const ap: SepRoute = { id: 'sep', adapter: 'anchor-platform', url: 'https://ap.example/', usdcIssuer: USDC_ISSUER, auth: { type: 'api_key', secret: 'k' } };
const withAnchorTx = { raw: '0x', metadata: { anchorTransactionId: 'tx-1' } };

describe('route', () => {
  it('targets the SEP route first, then the webhook routes, for an inbound transfer carrying an anchorTransactionId', () => {
    expect(route(sampleTransfer({ hook: withAnchorTx }), { routes: [webhook], sep: ap })).toEqual([
      { kind: 'sep', route: ap },
      { kind: 'webhook', route: webhook },
    ]);
  });

  it('targets the webhook routes without an anchorTransactionId', () => {
    expect(route(sampleTransfer(), { routes: [webhook], sep: ap })).toEqual([{ kind: 'webhook', route: webhook }]);
  });

  it('never targets the SEP route for an outbound transfer', () => {
    const out = sampleTransfer({ direction: 'outbound', hook: withAnchorTx });
    expect(route(out, { routes: [webhook], sep: ap })).toEqual([{ kind: 'webhook', route: webhook }]);
  });

  it('targets the webhook routes when no SEP route is configured', () => {
    expect(route(sampleTransfer({ hook: withAnchorTx }), { routes: [webhook] })).toEqual([{ kind: 'webhook', route: webhook }]);
  });

  it('puts a callback SEP route ahead of the webhooks for an inbound transfer with an anchorTransactionId', () => {
    const cb: SepRoute = { id: 'cb', adapter: 'callback', url: 'https://anchor.example/cb', secret: SECRET };
    expect(route(sampleTransfer({ hook: withAnchorTx }), { routes: [webhook], sep: cb })).toEqual([
      { kind: 'sep', route: cb },
      { kind: 'webhook', route: webhook },
    ]);
  });
});
