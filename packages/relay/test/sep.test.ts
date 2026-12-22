import { deliveryIdFor } from '../src/delivery-id.js';
import { verifyWebhookSignature } from '../src/dispatch/signature.js';
import { createRelay } from '../src/relay.js';
import { ANCHOR_TX_ID, depositRecord, fakeAnchorPlatform, methodsOf, notifyRequestFixture, notifyResponseFixture, USDC_ISSUER } from './support/anchor-platform.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, toHeaders, type Receiver } from './support/receiver.js';


const API_KEY = 'ap-secret-key-do-not-log';
const withAnchorTx = { raw: '0x', metadata: { anchorTransactionId: ANCHOR_TX_ID } };
const json = { 'content-type': 'application/json' };

describe('SEP-6/24 trigger', () => {
  let ap: Receiver;
  let hook: Receiver;
  afterEach(async () => {
    await ap.close();
    await hook.close();
  });

  const notifyRequests = () => ap.requests.filter((r) => methodsOf([r])[0] === 'notify_onchain_funds_sent');

  /** `notify` shapes the reply to notify_onchain_funds_sent; the fake answers get_transaction with a matching pending deposit. */
  const setup = async (notify?: NonNullable<Parameters<typeof fakeAnchorPlatform>[0]>['notify']) => {
    ap = await startReceiver(fakeAnchorPlatform(notify ? { notify } : {}));
    hook = await startReceiver();
    const warn = jest.fn();
    const relay = createRelay({
      routes: [{ id: 'main', url: hook.url, secret: SECRET }],
      sep: { id: 'sep', adapter: 'anchor-platform', url: ap.url, usdcIssuer: USDC_ISSUER, auth: { type: 'api_key', secret: API_KEY } },
      logger: { debug: jest.fn(), info: jest.fn(), warn, error: jest.fn() },
    });
    return { relay, warn };
  };

  it('fires notify_onchain_funds_sent for an inbound deposit', async () => {
    const { relay } = await setup();
    const transfer = sampleTransfer({ hook: withAnchorTx });

    await relay.ingest(transfer);

    expect(methodsOf(ap.requests)).toEqual(['get_transaction', 'notify_onchain_funds_sent']);
    const req = notifyRequests()[0];
    if (!req) throw new Error('no request');
    expect(req.method).toBe('POST');
    expect(req.headers['x-api-key']).toBe(API_KEY);
    const id = deliveryIdFor(transfer.transferId, 'sep');
    const body: unknown = JSON.parse(req.body);
    expect(body).toEqual([
      {
        jsonrpc: '2.0',
        id,
        method: notifyRequestFixture.method,
        params: {
          transaction_id: '1c186184-09ee-486c-82a7-aa7a0ab1119d',
          message: notifyRequestFixture.params.message,
          stellar_transaction_id: transfer.settlementTxHash,
        },
      },
    ]);
    expect(Object.keys((body as { params: object }[])[0]?.params ?? {})).toEqual(Object.keys(notifyRequestFixture.params));
    expect(hook.requests).toHaveLength(1);
    const hookReq = hook.requests[0];
    if (!hookReq) throw new Error('no webhook request');
    expect(verifyWebhookSignature(toHeaders(hookReq.headers), hookReq.body, SECRET)).toBe(true);
    expect(relay.deliveries.get(id)).toMatchObject({ id, routeId: 'sep', status: 'delivered', statusCode: 200 });
  });

  it('still delivers the webhook when the SEP delivery is dead-lettered', async () => {
    ap = await startReceiver(fakeAnchorPlatform({ record: depositRecord({ status: 'completed' }) }));
    hook = await startReceiver();
    const relay = createRelay({
      routes: [{ id: 'main', url: hook.url, secret: SECRET }],
      sep: { id: 'sep', adapter: 'anchor-platform', url: ap.url, usdcIssuer: USDC_ISSUER, auth: { type: 'api_key', secret: API_KEY } },
      logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    const transfer = sampleTransfer({ hook: withAnchorTx });
    await relay.ingest(transfer);
    expect(relay.deliveries.get(deliveryIdFor(transfer.transferId, 'sep'))).toMatchObject({ status: 'dead' });
    expect(hook.requests).toHaveLength(1);
    expect(relay.deliveries.get(deliveryIdFor(transfer.transferId, 'main'))).toMatchObject({ status: 'delivered' });
  });

  it('falls back to the webhook without an anchorTransactionId', async () => {
    const { relay } = await setup();
    await relay.ingest(sampleTransfer());
    expect(ap.requests).toHaveLength(0);
    expect(hook.requests).toHaveLength(1);
    expect(relay.deliveries.list().map((e) => e.routeId)).toEqual(['main']);
  });

  it('never calls Anchor Platform for an outbound transfer, even with an anchorTransactionId', async () => {
    const { relay } = await setup();
    await relay.ingest(sampleTransfer({ direction: 'outbound', hook: withAnchorTx }));
    expect(ap.requests).toHaveLength(0);
    expect(hook.requests).toHaveLength(1);
  });

  it('accepts an object response as well as an array', async () => {
    const { relay } = await setup(() => ({ status: 200, headers: json, body: `[${notifyResponseFixture}]` }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'delivered' });
  });

  it('records a JSON-RPC invalid-params error as a final failure without retrying', async () => {
    const err = JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } });
    const { relay, warn } = await setup(() => ({ status: 200, headers: json, body: err }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(notifyRequests()).toHaveLength(1);
    const [entry] = relay.deliveries.list();
    expect(entry).toMatchObject({ status: 'dead', attempts: 1 });
    expect(entry?.error).toContain('-32602');
    expect(warn).toHaveBeenCalled();
  });

  it('records a JSON-RPC business error inside an array response as a final failure', async () => {
    const err = JSON.stringify([{ jsonrpc: '2.0', id: 'x', error: { code: -32001, message: 'Transaction not found' } }]);
    const { relay } = await setup(() => ({ status: 200, headers: json, body: err }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'dead' });
  });

  it('retries a JSON-RPC internal error and a 5xx response', async () => {
    const internal = JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Internal error' } });
    const a = await setup(() => ({ status: 200, headers: json, body: internal }));
    await a.relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(a.relay.deliveries.list()[0]).toMatchObject({ status: 'retrying' });
    await ap.close();
    await hook.close();
    const b = await setup(() => ({ status: 503 }));
    await b.relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(b.relay.deliveries.list()[0]).toMatchObject({ status: 'retrying', statusCode: 503 });
  });

  it('retries a 200 whose body is not a JSON-RPC response', async () => {
    const { relay } = await setup(() => ({ status: 200, body: '<html>proxy</html>' }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'retrying' });
  });

  it.each([
    ['an error without a code', JSON.stringify({ jsonrpc: '2.0', id: 1, error: {} }), 'dead'],
    ['a response with no result', JSON.stringify({ jsonrpc: '2.0', id: 1 }), 'retrying'],
    ['an array with no matching response', JSON.stringify([{ jsonrpc: '2.0', id: 'a', result: {} }, { jsonrpc: '2.0', id: 'b', result: {} }]), 'retrying'],
    ['a JSON scalar', '42', 'retrying'],
  ])('handles %s', async (_name, body, status) => {
    const { relay } = await setup(() => ({ status: 200, headers: json, body }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(relay.deliveries.list()[0]).toMatchObject({ status });
  });

  it('does not follow a redirect from Anchor Platform', async () => {
    const { relay } = await setup(() => ({ status: 302, headers: { location: 'http://127.0.0.1:1/' } }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'dead', statusCode: 302, error: 'redirect not followed' });
  });

  it('retries when Anchor Platform is unreachable', async () => {
    const { relay } = await setup();
    await ap.close();
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'retrying' });
    ap = await startReceiver();
  });

  it('sends a JWT as a Bearer header', async () => {
    ap = await startReceiver(fakeAnchorPlatform());
    hook = await startReceiver();
    const relay = createRelay({ routes: [], sep: { id: 'sep', adapter: 'anchor-platform', url: ap.url, usdcIssuer: USDC_ISSUER, auth: { type: 'jwt', secret: 'jwt.abc.def' } } });
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(ap.requests.every((r) => r.headers.authorization === 'Bearer jwt.abc.def')).toBe(true);
    expect(ap.requests[0]?.headers['x-api-key']).toBeUndefined();
  });

  it('sends the auth header but never logs or persists it', async () => {
    const { relay, warn } = await setup(() => ({ status: 500 }));
    await relay.ingest(sampleTransfer({ hook: withAnchorTx }));
    expect(ap.requests.every((r) => r.headers['x-api-key'] === API_KEY)).toBe(true);
    expect(JSON.stringify(relay.deliveries.list())).not.toContain(API_KEY);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(API_KEY);
  });

  it('posts a signed webhook body to a callback SEP route', async () => {
    ap = await startReceiver();
    hook = await startReceiver();
    const relay = createRelay({ routes: [], sep: { id: 'cb', adapter: 'callback', url: ap.url, secret: SECRET } });
    const transfer = sampleTransfer({ hook: withAnchorTx });
    await relay.ingest(transfer);
    const req = ap.requests[0];
    if (!req) throw new Error('no request');
    expect(verifyWebhookSignature(toHeaders(req.headers), req.body, SECRET)).toBe(true);
    expect(req.headers['webhook-id']).toBe(deliveryIdFor(transfer.transferId, 'cb'));
    expect(relay.deliveries.list()[0]).toMatchObject({ routeId: 'cb', status: 'delivered' });
  });
});
