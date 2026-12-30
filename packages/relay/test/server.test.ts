import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRelay, type Relay } from '../src/relay.js';
import { createRelayServer } from '../src/server.js';
import type { DeliveryEntry } from '../src/types.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

const TOKEN = 't'.repeat(40);
const auth = { authorization: `Bearer ${TOKEN}` };

describe('relay http server', () => {
  let receiver: Receiver;
  let server: Server;
  let relay: Relay;
  let base: string;
  let hookStatus = 200;

  beforeEach(async () => {
    hookStatus = 200;
    receiver = await startReceiver(() => ({ status: hookStatus }));
    relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler: { setTimeout: () => () => undefined }, random: () => 0 });
    server = createRelayServer({ relay, token: TOKEN, heartbeatMs: 20 });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => { r(); }));
    await receiver.close();
  });

  const post = (path: string, body: string, headers: Record<string, string> = { 'content-type': 'application/json', ...auth }) => fetch(base + path, { method: 'POST', headers, body });

  it('rejects deliveries requests without a bearer token', async () => {
    const res = await fetch(`${base}/deliveries`);
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer');
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });

  it('rejects a wrong token, including one of a different length', async () => {
    for (const t of ['x'.repeat(40), 'x', '']) {
      const res = await fetch(`${base}/deliveries`, { headers: { authorization: `Bearer ${t}` } });
      expect(res.status).toBe(401);
    }
  });

  it('serves /health without auth and reveals nothing else', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('lists deliveries and filters by status', async () => {
    await relay.ingest(sampleTransfer());
    const all = (await (await fetch(`${base}/deliveries`, { headers: auth })).json()) as { deliveries: DeliveryEntry[] };
    expect(all.deliveries).toHaveLength(1);
    expect(all.deliveries[0]?.status).toBe('delivered');
    const dead = (await (await fetch(`${base}/deliveries?status=dead`, { headers: auth })).json()) as { deliveries: DeliveryEntry[] };
    expect(dead.deliveries).toEqual([]);
    expect((await fetch(`${base}/deliveries?status=bogus`, { headers: auth })).status).toBe(400);
  });

  it('streams a delivery event after an ingest, with heartbeats', async () => {
    const res = await fetch(`${base}/deliveries/stream`, { headers: auth });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let text = '';
    const pump = async (until: (t: string) => boolean): Promise<void> => {
      while (!until(text)) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value);
      }
    };
    await pump((t) => t.includes(': connected'));
    expect((await post('/ingest', JSON.stringify(sampleTransfer()))).status).toBe(202);
    await pump((t) => t.includes('"status":"delivered"'));
    await pump((t) => t.includes(': heartbeat'));
    await reader.cancel();
    expect(text).toContain('event: delivery\ndata: {');
    expect(text).toContain('"status":"pending"');
  });

  it('redelivers a dead delivery, 404 for unknown and 409 for a live one', async () => {
    hookStatus = 400;
    await relay.ingest(sampleTransfer());
    const entry = relay.deliveries.list()[0];
    if (!entry) throw new Error('no delivery');
    expect(entry.status).toBe('dead');
    hookStatus = 200;
    const ok = await fetch(`${base}/deliveries/${entry.id}/redeliver`, { method: 'POST', headers: auth });
    expect(ok.status).toBe(202);
    expect(await ok.json()).toEqual({ id: entry.id });
    for (let i = 0; i < 50 && relay.deliveries.get(entry.id)?.status !== 'delivered'; i++) await new Promise((r) => setTimeout(r, 10));
    expect(relay.deliveries.get(entry.id)?.status).toBe('delivered');
    expect((await fetch(`${base}/deliveries/${entry.id}/redeliver`, { method: 'POST', headers: auth })).status).toBe(409);
    expect((await fetch(`${base}/deliveries/nope/redeliver`, { method: 'POST', headers: auth })).status).toBe(404);
  });

  it('ingests a valid transfer and delivers the webhook', async () => {
    const res = await post('/ingest', JSON.stringify(sampleTransfer()));
    expect(res.status).toBe(202);
    expect(receiver.requests).toHaveLength(1);
  });

  it('rejects bad ingest input without echoing it', async () => {
    const bad = await post('/ingest', JSON.stringify({ ...sampleTransfer(), amount: 'SECRETISH' }));
    expect(bad.status).toBe(400);
    const text = await bad.text();
    expect(JSON.parse(text)).toEqual({ error: 'invalid_transfer', field: 'amount' });
    expect(text).not.toContain('SECRETISH');
    expect((await post('/ingest', '{nope')).status).toBe(400);
    expect((await post('/ingest', '{}', auth)).status).toBe(415);
    const big = await post('/ingest', JSON.stringify({ pad: 'x'.repeat(70 * 1024) }));
    expect(big.status).toBe(413);
  });

  it('answers 404 for unknown paths and 405 with Allow for wrong methods', async () => {
    expect((await fetch(`${base}/nope`, { headers: auth })).status).toBe(404);
    const res = await fetch(`${base}/deliveries`, { method: 'POST', headers: auth });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET');
    expect((await fetch(`${base}/ingest`, { headers: auth })).headers.get('allow')).toBe('POST');
    expect((await fetch(`${base}/health`, { method: 'POST' })).status).toBe(405);
  });

  it('answers 405 for the stream and redeliver routes with the wrong method', async () => {
    expect((await fetch(`${base}/deliveries/stream`, { method: 'POST', headers: auth })).headers.get('allow')).toBe('GET');
    expect((await fetch(`${base}/deliveries/x/redeliver`, { headers: auth })).headers.get('allow')).toBe('POST');
  });

  it('returns a bare 500 and logs only the error class when the relay throws', async () => {
    const warnings: unknown[] = [];
    const broken = { ...relay, ingest: () => Promise.reject(new Error('secret-detail')) } as Relay;
    const s2 = createRelayServer({ relay: broken, token: TOKEN, logger: { info: () => undefined, warn: () => undefined, debug: () => undefined, error: (_m, meta) => warnings.push(meta) } });
    await new Promise<void>((r) => {
      s2.listen(0, '127.0.0.1', r);
    });
    const url = `http://127.0.0.1:${String((s2.address() as AddressInfo).port)}`;
    const res = await fetch(`${url}/ingest`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(sampleTransfer()) });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal_error' });
    expect(JSON.stringify(warnings)).not.toContain('secret-detail');
    s2.closeAllConnections();
    await new Promise<void>((r) => {
      s2.close(() => {
        r();
      });
    });
  });
});
