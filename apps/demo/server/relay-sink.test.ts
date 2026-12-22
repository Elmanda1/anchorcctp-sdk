// The demo relay sink: verifies the relay's signed webhooks with the relay's own verifier,
// keeps the 50 most recent verified deliveries, and serves them as JSON and as SSE.
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRelay, signWebhook } from '@anchor-cctp/relay';
import type { SettledTransfer } from '@anchor-cctp/relay';
import { KvRelaySinkStore, MemoryBuckets, MemoryRelaySinkStore } from './kv.js';
import type { RedisLike } from './kv.js';
import type { RelaySinkStore } from './kv.js';
import { createRelaySinkRoutes, RELAY_SINK_CAP } from './relay-sink.js';
import type { RelayDelivery } from './relay-sink.js';
import sinkEntry from '../../../api/relay/sink.js';
import deliveriesEntry from '../../../api/relay/deliveries.js';
import eventsEntry from '../../../api/relay/events.js';
import { nodeToWebRequest, writeWebResponse } from './web-adapter.js';

const SECRET = 'whsec_' + Buffer.from('demo-sink-secret-0123456789abcdef').toString('base64');
const HEADERS = { 'Cache-Control': 'no-store' };

function transfer(overrides: Partial<SettledTransfer> = {}): SettledTransfer {
  return {
    transferId: '0x' + 'ab'.repeat(32),
    direction: 'inbound',
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTxHash: '0x' + 'ab'.repeat(32),
    settlementTxHash: 'cd'.repeat(32),
    amount: '25000000',
    recipient: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
    hook: { raw: '0x1234', metadata: { memo: { type: 'text', value: 'invoice 42' }, anchorTransactionId: 'tx-9' } },
    settledAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

function envelope(id: string, data: unknown): string {
  return JSON.stringify({ type: 'cctp.transfer.settled', version: 1, id, data });
}

function signedRequest(id: string, body: string, opts: { timestamp?: number; secret?: string } = {}): Request {
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  return new Request('https://demo.test/api/relay/sink', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signWebhook({ id, timestamp, body, secret: opts.secret ?? SECRET }),
    },
    body,
  });
}

function setup(over: { secret?: string | undefined; store?: RelaySinkStore } = {}) {
  const store = over.store ?? new MemoryRelaySinkStore();
  const routes = createRelaySinkRoutes(
    {
      relaySink: store,
      buckets: new MemoryBuckets({ limits: { status: 10_000 } }),
      secret: 'secret' in over ? over.secret : SECRET,
    },
    HEADERS,
    { pollMs: 20, lifetimeMs: 400, heartbeatMs: 100 },
  );
  return { store, routes };
}

async function listed(routes: ReturnType<typeof setup>['routes']): Promise<RelayDelivery[]> {
  const res = await routes.deliveries(new Request('https://demo.test/api/relay/deliveries'));
  return ((await res.json()) as { deliveries: RelayDelivery[] }).deliveries;
}

describe('relay sink', () => {
  it('relay sink rejects an unsigned webhook', async () => {
    const { routes, store } = setup();
    const res = await routes.sink(
      new Request('https://demo.test/api/relay/sink', { method: 'POST', body: envelope('d1', transfer()) }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'invalid_signature' });
    expect(await store.list()).toEqual([]);
  });

  it('rejects a body tampered after signing, and stores nothing', async () => {
    const { routes, store } = setup();
    const good = envelope('d1', transfer());
    const timestamp = Math.floor(Date.now() / 1000);
    const res = await routes.sink(
      new Request('https://demo.test/api/relay/sink', {
        method: 'POST',
        headers: {
          'webhook-id': 'd1',
          'webhook-timestamp': String(timestamp),
          'webhook-signature': signWebhook({ id: 'd1', timestamp, body: good, secret: SECRET }),
        },
        body: envelope('d1', transfer({ amount: '99000000' })),
      }),
    );
    expect(res.status).toBe(401);
    expect(await store.list()).toEqual([]);
  });

  it('rejects a webhook signed with another secret', async () => {
    const { routes } = setup();
    const other = 'whsec_' + Buffer.from('some-other-secret-0123456789abcde').toString('base64');
    const res = await routes.sink(signedRequest('d1', envelope('d1', transfer()), { secret: other }));
    expect(res.status).toBe(401);
  });

  it('rejects a stale timestamp', async () => {
    const { routes, store } = setup();
    const stale = Math.floor(Date.now() / 1000) - 3600;
    const res = await routes.sink(signedRequest('d1', envelope('d1', transfer()), { timestamp: stale }));
    expect(res.status).toBe(401);
    expect(await store.list()).toEqual([]);
  });

  it('accepts a signed webhook and lists it as verified', async () => {
    const { routes } = setup();
    const res = await routes.sink(signedRequest('d1', envelope('d1', transfer())));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [first] = await listed(routes);
    expect(first).toMatchObject({
      webhookId: 'd1',
      verified: true,
      transfer: {
        direction: 'inbound',
        amount: '25000000',
        hook: { metadata: { memo: { type: 'text', value: 'invoice 42' }, anchorTransactionId: 'tx-9' } },
      },
    });
    expect(first?.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // The raw hook bytes are not something the panel needs.
    expect(JSON.stringify(first)).not.toContain('0x1234');
  });

  it('stores a duplicate webhook-id once and still answers 200', async () => {
    const { routes } = setup();
    const body = envelope('dup', transfer());
    expect((await routes.sink(signedRequest('dup', body))).status).toBe(200);
    expect((await routes.sink(signedRequest('dup', body))).status).toBe(200);
    expect(await listed(routes)).toHaveLength(1);
  });

  it('keeps only the 50 most recent deliveries, newest first', async () => {
    const { routes } = setup();
    for (let i = 0; i < RELAY_SINK_CAP + 5; i++) {
      const id = `d${String(i)}`;
      expect((await routes.sink(signedRequest(id, envelope(id, transfer())))).status).toBe(200);
    }
    const list = await listed(routes);
    expect(list).toHaveLength(RELAY_SINK_CAP);
    expect(list[0]?.webhookId).toBe(`d${String(RELAY_SINK_CAP + 4)}`);
    expect(list.at(-1)?.webhookId).toBe('d5');
  });

  it('rejects a body over 64 KiB with 413', async () => {
    const { routes } = setup();
    const res = await routes.sink(signedRequest('big', 'x'.repeat(64 * 1024 + 1)));
    expect(res.status).toBe(413);
  });

  it('answers 503 SINK_UNAVAILABLE when no secret is configured', async () => {
    const { routes } = setup({ secret: undefined });
    const res = await routes.sink(signedRequest('d1', envelope('d1', transfer())));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('SINK_UNAVAILABLE');
  });

  it('answers 400 for a correctly signed body that is not a settled transfer', async () => {
    const { routes, store } = setup();
    const wrongType = JSON.stringify({ type: 'other', version: 1, id: 'x', data: transfer() });
    expect((await routes.sink(signedRequest('x', wrongType))).status).toBe(400);
    expect((await routes.sink(signedRequest('y', envelope('y', { nope: true })))).status).toBe(400);
    expect((await routes.sink(signedRequest('z', 'not json'))).status).toBe(400);
    expect(await store.list()).toEqual([]);
  });

  it('never echoes the secret or the body in an error response', async () => {
    const { routes } = setup();
    const res = await routes.sink(signedRequest('y', envelope('y', { nope: true })));
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('nope');
  });

  it('streams a snapshot first, then a delivery that arrives later', async () => {
    const { routes } = setup();
    await routes.sink(signedRequest('old', envelope('old', transfer())));
    const res = await routes.events(new Request('https://demo.test/api/relay/events'));
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    if (!res.body) throw new Error('no stream body');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    setTimeout(() => {
      void routes.sink(signedRequest('fresh', envelope('fresh', transfer({ amount: '5000000' }))));
    }, 60);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    expect(text).toContain('retry: 3000');
    const snapshotAt = text.indexOf('event: snapshot');
    const deliveryAt = text.indexOf('event: delivery');
    expect(snapshotAt).toBeGreaterThanOrEqual(0);
    expect(deliveryAt).toBeGreaterThan(snapshotAt);
    const snapshotData = /event: snapshot\ndata: (.*)\n/.exec(text)?.[1] ?? '';
    expect((JSON.parse(snapshotData) as RelayDelivery[]).map((d) => d.webhookId)).toEqual(['old']);
    const deliveryData = /event: delivery\ndata: (.*)\n/.exec(text)?.[1] ?? '';
    expect((JSON.parse(deliveryData) as RelayDelivery).webhookId).toBe('fresh');
    expect(text).not.toMatch(/event: delivery[\s\S]*event: delivery/);
    expect(text).toContain(': ping');
  });
});

describe('relay sink, end to end with a real relay', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => {
    if (!server) { resolve(); return; }
    server.close(() => { resolve(); });
    server = undefined;
  }));

  it('lists a transfer a real createRelay delivered over HTTP as verified', async () => {
    const { routes } = setup();
    const srv = createServer((req, res) => {
      void (async () => {
        const request = await nodeToWebRequest(req, 'http://127.0.0.1');
        await writeWebResponse(res, await routes.sink(request));
      })();
    });
    server = srv;
    await new Promise<void>((resolve) => { srv.listen(0, '127.0.0.1', resolve); });
    const { port } = srv.address() as AddressInfo;

    const relay = createRelay({
      routes: [{ id: 'demo-sink', url: `http://127.0.0.1:${String(port)}/api/relay/sink`, secret: SECRET }],
    });
    await relay.ingest(transfer({ direction: 'outbound', sourceDomain: 27, destinationDomain: 6 }));

    const [delivery] = await listed(routes);
    expect(delivery).toMatchObject({
      verified: true,
      transfer: { direction: 'outbound', transferId: '0x' + 'ab'.repeat(32), destinationDomain: 6 },
    });
  });
});

describe('relay sink deployed entrypoints', () => {
  it('refuse the wrong method before touching any env or store', async () => {
    expect((await sinkEntry.fetch(new Request('https://x/api/relay/sink'))).status).toBe(405);
    expect((await deliveriesEntry.fetch(new Request('https://x/api/relay/deliveries', { method: 'POST' }))).status).toBe(405);
    expect((await eventsEntry.fetch(new Request('https://x/api/relay/events', { method: 'POST' }))).status).toBe(405);
  });
});

describe('KvRelaySinkStore', () => {
  /** The Upstash list/NX semantics the store relies on, over plain maps. */
  function fakeRedis(): RedisLike {
    const kv = new Map<string, string>();
    const lists = new Map<string, string[]>();
    return {
      get: (k) => Promise.resolve(kv.get(k) ?? null),
      set: (k, v, o) => {
        if (o?.nx && kv.has(k)) return Promise.resolve(null);
        kv.set(k, v);
        return Promise.resolve('OK');
      },
      lpush: (k, ...els) => {
        lists.set(k, [...els.reverse(), ...(lists.get(k) ?? [])]);
        return Promise.resolve(lists.get(k)?.length);
      },
      ltrim: (k, a, b) => {
        lists.set(k, (lists.get(k) ?? []).slice(a, b + 1));
        return Promise.resolve('OK');
      },
      lrange: (k, a, b) => Promise.resolve((lists.get(k) ?? []).slice(a, b + 1)),
    };
  }

  it('keeps the newest 50, newest first, and dedupes by webhook-id', async () => {
    const store = new KvRelaySinkStore(fakeRedis());
    const view = { ...transfer(), hook: {} };
    const mk = (id: string): RelayDelivery => ({ webhookId: id, receivedAt: '2026-12-21T10:00:00.000Z', verified: true, transfer: view });
    for (let i = 0; i < RELAY_SINK_CAP + 3; i++) expect(await store.add(mk(`k${String(i)}`))).toBe(true);
    expect(await store.add(mk('k52'))).toBe(false);
    const list = await store.list();
    expect(list).toHaveLength(RELAY_SINK_CAP);
    expect(list[0]?.webhookId).toBe(`k${String(RELAY_SINK_CAP + 2)}`);
  });
});
