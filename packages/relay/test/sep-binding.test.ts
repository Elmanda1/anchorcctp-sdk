import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileDeliveryLog } from '../src/log/file.js';
import { createRelay } from '../src/relay.js';
import type { DeliveryLog, SettledTransfer } from '../src/types.js';
import { ANCHOR_TX_ID, depositRecord, fakeAnchorPlatform, getTransactionRequestFixture, methodsOf, notifyCount, USDC_ISSUER } from './support/anchor-platform.js';
import { sampleTransfer } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

const withAnchorTx = { raw: '0x', metadata: { anchorTransactionId: ANCHOR_TX_ID } };
const OTHER_ACCOUNT = 'GDIN5ZULIOT5YPBIXJXFGNH4TCNTDKIA4ZF6QQE3S2P5P44BHCQQJNDC';
const OTHER_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

describe('SEP-6/24 binding to the Anchor Platform transaction', () => {
  let ap: Receiver | undefined;
  let dir: string | undefined;
  afterEach(async () => {
    await ap?.close();
    ap = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const start = async (record: Record<string, unknown>) => {
    ap = await startReceiver(fakeAnchorPlatform({ record }));
    return ap;
  };
  const relayFor = (receiver: Receiver, log?: DeliveryLog) => {
    const warn = jest.fn();
    const relay = createRelay({
      routes: [],
      sep: { id: 'sep', adapter: 'anchor-platform', url: receiver.url, usdcIssuer: USDC_ISSUER, auth: { type: 'api_key', secret: 'k' } },
      logger: { debug: jest.fn(), info: jest.fn(), warn, error: jest.fn() },
      ...(log && { log }),
    });
    return { relay, warn };
  };
  const ingest = (relay: ReturnType<typeof relayFor>['relay'], overrides: Partial<SettledTransfer> = {}) => relay.ingest(sampleTransfer({ hook: withAnchorTx, ...overrides }));

  it('asks get_transaction by id, then notifies, for a matching pending deposit', async () => {
    const receiver = await start(depositRecord());
    const { relay } = relayFor(receiver);
    await ingest(relay);
    expect(methodsOf(receiver.requests)).toEqual(['get_transaction', 'notify_onchain_funds_sent']);
    const [first] = JSON.parse(receiver.requests[0]?.body ?? '[]') as { jsonrpc: string; method: string; params: unknown }[];
    expect(first).toMatchObject({ jsonrpc: '2.0', method: getTransactionRequestFixture.method, params: { id: ANCHOR_TX_ID } });
    expect(Object.keys((first?.params ?? {}))).toEqual(Object.keys(getTransactionRequestFixture.params));
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'delivered' });
  });

  it('accepts deposit-exchange, pending_stellar and an amount written with trailing zeros or without a fraction', async () => {
    for (const record of [
      depositRecord({ kind: 'deposit-exchange' }),
      depositRecord({ status: 'pending_stellar' }),
      depositRecord({ amount_out: { amount: '2.5', asset: `stellar:USDC:${USDC_ISSUER}` } }),
    ]) {
      const receiver = await start(record);
      const { relay } = relayFor(receiver);
      await ingest(relay);
      expect(notifyCount(receiver.requests)).toBe(1);
      await receiver.close();
      ap = undefined;
    }
  });

  it.each([
    ['kind', depositRecord({ kind: 'receive' })],
    ['kind', depositRecord({ kind: 'withdrawal' })],
    ['status', depositRecord({ status: 'completed' })],
    ['status', depositRecord({ status: 'pending_user_transfer_start' })],
    ['destination_account', depositRecord({ destination_account: OTHER_ACCOUNT })],
    ['destination_account', (() => { const r = depositRecord(); delete r.destination_account; return r; })()],
    ['amount_out', depositRecord({ amount_out: { amount: '2.4999999', asset: `stellar:USDC:${USDC_ISSUER}` } })],
    ['amount_out', depositRecord({ amount_out: { amount: '25.0000000', asset: `stellar:USDC:${USDC_ISSUER}` } })],
    ['amount_out', depositRecord({ amount_out: { amount: '2.50000001', asset: `stellar:USDC:${USDC_ISSUER}` } })],
    ['amount_out', depositRecord({ amount_out: { amount: '2.5e0', asset: `stellar:USDC:${USDC_ISSUER}` } })],
    ['amount_out', depositRecord({ amount_out: { amount: '-2.5', asset: `stellar:USDC:${USDC_ISSUER}` } })],
    ['amount_out', depositRecord({ amount_out: undefined })],
    ['asset', depositRecord({ amount_out: { amount: '2.5000000', asset: 'iso4217:USD' } })],
    ['asset', depositRecord({ amount_out: { amount: '2.5000000', asset: `stellar:USDC:${OTHER_ISSUER}` } })],
    ['asset', depositRecord({ amount_out: { amount: '2.5000000', asset: `stellar:EURC:${USDC_ISSUER}` } })],
  ])('dead-letters a mismatch on %s without notifying', async (field, record) => {
    const receiver = await start(record);
    const { relay, warn } = relayFor(receiver);
    await ingest(relay);
    expect(notifyCount(receiver.requests)).toBe(0);
    const [entry] = relay.deliveries.list();
    expect(entry).toMatchObject({ status: 'dead', attempts: 1, error: `ap_binding_mismatch:${field}` });
    const seen = JSON.stringify([relay.deliveries.list(), warn.mock.calls]);
    for (const value of [OTHER_ACCOUNT, OTHER_ISSUER, '2.4999999', '25.0000000']) expect(seen).not.toContain(value);
  });

  it('does not notify when get_transaction fails: a JSON-RPC error is final, a 5xx is retried', async () => {
    ap = await startReceiver(fakeAnchorPlatform({ getTransaction: () => ({ status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'not found' } }) }) }));
    const a = relayFor(ap);
    await ingest(a.relay);
    expect(notifyCount(ap.requests)).toBe(0);
    expect(a.relay.deliveries.list()[0]).toMatchObject({ status: 'dead' });
    await ap.close();
    ap = await startReceiver(fakeAnchorPlatform({ getTransaction: () => ({ status: 503 }) }));
    const b = relayFor(ap);
    await ingest(b.relay);
    expect(notifyCount(ap.requests)).toBe(0);
    expect(b.relay.deliveries.list()[0]).toMatchObject({ status: 'retrying' });
  });

  it('refuses to notify the same anchorTransactionId for a different transfer', async () => {
    const receiver = await start(depositRecord());
    const { relay } = relayFor(receiver);
    await ingest(relay);
    await ingest(relay, { transferId: '0x' + 'ee'.repeat(32), sourceTxHash: '0x' + 'ee'.repeat(32) });
    expect(notifyCount(receiver.requests)).toBe(1);
    const second = relay.deliveries.list().find((e) => e.transferId === '0x' + 'ee'.repeat(32));
    expect(second).toMatchObject({ status: 'dead', error: 'ap_binding_mismatch:anchorTransactionId' });
  });

  it('keeps refusing a reused anchorTransactionId after a restart', async () => {
    dir = mkdtempSync(join(tmpdir(), 'relay-claims-'));
    const path = join(dir, 'deliveries.jsonl');
    const receiver = await start(depositRecord());
    await ingest(relayFor(receiver, new FileDeliveryLog(path)).relay);
    expect(notifyCount(receiver.requests)).toBe(1);

    const restarted = relayFor(receiver, new FileDeliveryLog(path)).relay;
    await ingest(restarted, { transferId: '0x' + 'ee'.repeat(32), sourceTxHash: '0x' + 'ee'.repeat(32) });
    expect(notifyCount(receiver.requests)).toBe(1);
  });

  it('still lets the same transfer redeliver its own notify', async () => {
    let first = true;
    ap = await startReceiver(
      fakeAnchorPlatform({
        notify: () => {
          const failing = first;
          first = false;
          return failing
            ? { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'busy' } }) }
            : { status: 200, body: JSON.stringify([{ jsonrpc: '2.0', id: 'x', result: {} }]) };
        },
      }),
    );
    const { relay } = relayFor(ap);
    await ingest(relay);
    const [entry] = relay.deliveries.list();
    expect(entry).toMatchObject({ status: 'dead' });
    await relay.redeliver(entry?.id ?? '');
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'delivered' });
    expect(notifyCount(ap.requests)).toBe(2);
  });

  it('does not claim an anchorTransactionId for a transfer whose binding failed', async () => {
    const bad = await start(depositRecord({ destination_account: OTHER_ACCOUNT }));
    const { relay } = relayFor(bad);
    await ingest(relay, { transferId: '0x' + 'ee'.repeat(32), sourceTxHash: '0x' + 'ee'.repeat(32) });
    expect(notifyCount(bad.requests)).toBe(0);
    // the genuine transfer for the same deposit is not blocked by the attacker's failed attempt
    await bad.close();
    const good = await start(depositRecord());
    const second = relayFor(good, relay.deliveries);
    await ingest(second.relay);
    expect(notifyCount(good.requests)).toBe(1);
  });
});
