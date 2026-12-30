import { createRelay } from '../src/relay.js';
import { deliveryIdFor } from '../src/delivery-id.js';
import { signWebhook, verifyWebhookSignature } from '../src/dispatch/signature.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, toHeaders, type Receiver } from './support/receiver.js';

const now = () => Math.floor(Date.now() / 1000);

function headersFor(body: string, opts: { id?: string; timestamp?: number; secret?: string } = {}): Headers {
  const id = opts.id ?? 'msg_1';
  const timestamp = opts.timestamp ?? now();
  return new Headers({
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signWebhook({ id, timestamp, body, secret: opts.secret ?? SECRET }),
  });
}

describe('createRelay.ingest', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });

  it('delivers a signed webhook for an ingested transfer', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'anchor-main', url: receiver.url, secret: SECRET }] });
    const transfer = sampleTransfer();

    await relay.ingest(transfer);

    expect(receiver.requests).toHaveLength(1);
    const req = receiver.requests[0];
    if (!req) throw new Error('no request received');
    expect(req.method).toBe('POST');
    expect(req.headers['content-type']).toBe('application/json');
    expect(verifyWebhookSignature(toHeaders(req.headers), req.body, SECRET)).toBe(true);
    const deliveryId = deliveryIdFor(transfer.transferId, 'anchor-main');
    expect(req.headers['webhook-id']).toBe(deliveryId);
    expect(JSON.parse(req.body)).toEqual({ type: 'cctp.transfer.settled', version: 1, id: deliveryId, data: transfer });
    const [entry] = relay.deliveries.list();
    expect(entry).toMatchObject({ id: deliveryId, routeId: 'anchor-main', status: 'delivered', statusCode: 200 });
  });

  it('sends one delivery per route and never a second one for the same transfer', async () => {
    receiver = await startReceiver();
    const relay = createRelay({
      routes: [
        { id: 'a', url: receiver.url, secret: SECRET },
        { id: 'b', url: receiver.url, secret: SECRET },
      ],
    });
    await relay.ingest(sampleTransfer());
    await relay.ingest(sampleTransfer());
    expect(receiver.requests.map((r) => r.headers['webhook-id'])).toEqual([
      deliveryIdFor(sampleTransfer().transferId, 'a'),
      deliveryIdFor(sampleTransfer().transferId, 'b'),
    ]);
  });

  it('records a failed delivery for a non-2xx response without throwing', async () => {
    receiver = await startReceiver(() => ({ status: 500 }));
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    await relay.ingest(sampleTransfer());
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'retrying', statusCode: 500 });
  });

  it('records a failed delivery when the receiver is unreachable', async () => {
    receiver = await startReceiver();
    const url = receiver.url;
    await receiver.close();
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'a', url, secret: SECRET }] });
    await relay.ingest(sampleTransfer());
    const [entry] = relay.deliveries.list();
    expect(entry?.status).toBe('retrying');
    expect(entry?.statusCode).toBeUndefined();
  });

  it('rejects a malformed transfer before any delivery', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    await expect(relay.ingest({ ...sampleTransfer(), amount: '-5' })).rejects.toThrow(/amount/);
    expect(receiver.requests).toHaveLength(0);
  });

  it('never writes the secret or signature headers into the delivery log', async () => {
    receiver = await startReceiver();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    await relay.ingest(sampleTransfer());
    const dump = JSON.stringify(relay.deliveries.list());
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain(String(receiver.requests[0]?.headers['webhook-signature']));
  });

  it('treats a redirect response as a failed delivery and does not follow it', async () => {
    const target = await startReceiver();
    receiver = await startReceiver(() => ({ status: 302, headers: { location: target.url + '/elsewhere' } }));
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    await relay.ingest(sampleTransfer());
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'dead', statusCode: 302 });
    expect(target.requests).toHaveLength(0);
    await target.close();
  });

  it('logs a warning with the route id and no URL when a delivery fails', async () => {
    receiver = await startReceiver(() => ({ status: 503 }));
    const warn = jest.fn();
    const logger = { info: jest.fn(), warn, error: jest.fn(), debug: jest.fn() };
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], logger });
    await relay.ingest(sampleTransfer());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(receiver.url);
  });
});

describe('createRelay.ingest with several routes', () => {
  const routes = [
    { id: 'slow', url: 'https://slow.example', secret: SECRET },
    { id: 'fast', url: 'https://fast.example', secret: SECRET },
  ];
  const ok = () => new Response(null, { status: 200 });

  /** A fetch whose answer to the first route is held until `release` is called. */
  function gatedFetch() {
    const called: string[] = [];
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchFn: typeof fetch = async (input) => {
      const url = input instanceof Request ? input.url : input.toString();
      called.push(url);
      if (url.startsWith('https://slow.')) await gate;
      return ok();
    };
    return { called, release, fetchFn };
  }
  /** Lets every already-runnable continuation run. */
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

  it('a slow route does not hold back the other routes', async () => {
    const { called, release, fetchFn } = gatedFetch();
    const relay = createRelay({ routes, fetch: fetchFn });
    const done = relay.ingest(sampleTransfer());
    await settle();
    const whileSlowIsOpen = [...called];
    release();
    await done;
    expect(whileSlowIsOpen).toEqual(['https://slow.example', 'https://fast.example']);
    expect(relay.deliveries.list().map((e) => e.status)).toEqual(['delivered', 'delivered']);
  });

  it('records every route as pending before the first attempt', async () => {
    let atFirstCall: { routeId: string; status: string }[] | undefined;
    const relay = createRelay({
      routes,
      fetch: () => {
        atFirstCall ??= relay.deliveries.list().map(({ routeId, status }) => ({ routeId, status }));
        return Promise.resolve(ok());
      },
    });
    await relay.ingest(sampleTransfer());
    expect(atFirstCall).toEqual([
      { routeId: 'slow', status: 'pending' },
      { routeId: 'fast', status: 'pending' },
    ]);
  });

  it('ingest waits for every route', async () => {
    const { release, fetchFn } = gatedFetch();
    const relay = createRelay({ routes, fetch: fetchFn });
    let resolved = false;
    const done = relay.ingest(sampleTransfer()).then(() => {
      resolved = true;
    });
    await settle();
    const resolvedWhileSlowIsOpen = resolved;
    release();
    await done;
    expect(resolvedWhileSlowIsOpen).toBe(false);
    expect(resolved).toBe(true);
  });
});

describe('relay lifecycle', () => {
  it('starts and stops without side effects', async () => {
    const relay = createRelay({ routes: [] });
    await expect(relay.start()).resolves.toBeUndefined();
    await expect(relay.stop()).resolves.toBeUndefined();
  });
});

describe('verifyWebhookSignature', () => {
  const body = '{"hello":"world"}';

  it('accepts a freshly signed body', () => {
    expect(verifyWebhookSignature(headersFor(body), body, SECRET)).toBe(true);
  });

  it('verifyWebhookSignature rejects a tampered body', () => {
    expect(verifyWebhookSignature(headersFor(body), body + ' ', SECRET)).toBe(false);
  });

  it('rejects a stale timestamp', () => {
    expect(verifyWebhookSignature(headersFor(body, { timestamp: now() - 301 }), body, SECRET)).toBe(false);
  });

  it('rejects a timestamp from the future', () => {
    expect(verifyWebhookSignature(headersFor(body, { timestamp: now() + 301 }), body, SECRET)).toBe(false);
  });

  it('honours a custom tolerance', () => {
    const h = headersFor(body, { timestamp: now() - 60 });
    expect(verifyWebhookSignature(h, body, SECRET, 30)).toBe(false);
    expect(verifyWebhookSignature(h, body, SECRET, 120)).toBe(true);
  });

  it('accepts when any one of several space-separated signatures matches (rotation)', () => {
    const oldSecret = 'whsec_' + Buffer.from('previous-secret-0123456789abcdef!').toString('base64');
    const id = 'msg_rot';
    const timestamp = now();
    const headers = new Headers({
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': `${signWebhook({ id, timestamp, body, secret: oldSecret })} ${signWebhook({ id, timestamp, body, secret: SECRET })}`,
    });
    expect(verifyWebhookSignature(headers, body, SECRET)).toBe(true);
    expect(verifyWebhookSignature(headers, body, oldSecret)).toBe(true);
  });

  it('rejects a signature made with a different secret', () => {
    const other = 'whsec_' + Buffer.from('some-other-secret-0123456789abcd!').toString('base64');
    expect(verifyWebhookSignature(headersFor(body, { secret: other }), body, SECRET)).toBe(false);
  });

  it('rejects missing headers, a non-numeric timestamp, unknown versions and garbage signatures', () => {
    expect(verifyWebhookSignature(new Headers(), body, SECRET)).toBe(false);
    const good = headersFor(body);
    const bad = (name: string, value: string) => {
      const h = new Headers(good);
      h.set(name, value);
      return h;
    };
    expect(verifyWebhookSignature(bad('webhook-timestamp', 'abc'), body, SECRET)).toBe(false);
    expect(verifyWebhookSignature(bad('webhook-signature', 'v2,AAAA'), body, SECRET)).toBe(false);
    expect(verifyWebhookSignature(bad('webhook-signature', 'v1,AAAA'), body, SECRET)).toBe(false);
    expect(verifyWebhookSignature(bad('webhook-signature', 'nonsense'), body, SECRET)).toBe(false);
  });

  it('refuses a secret without the whsec_ prefix with an actionable error', () => {
    expect(() => signWebhook({ id: 'x', timestamp: 1, body, secret: 'plain' })).toThrow(/whsec_/);
  });
});
