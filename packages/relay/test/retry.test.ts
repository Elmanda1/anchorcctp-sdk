import { deliveryIdFor } from '../src/delivery-id.js';
import { InMemoryDeliveryLog } from '../src/log/memory.js';
import { createRelay } from '../src/relay.js';
import { decideRetry, isRetryable, MAX_ATTEMPTS, MAX_DELAY_MS, parseRetryAfter } from '../src/retry.js';
import type { DeliveryEntry, SettledTransfer } from '../src/types.js';
import { sampleTransfer, SECRET } from './support/fixtures.js';
import { startReceiver, type Receiver } from './support/receiver.js';

describe('isRetryable', () => {
  it('retries 5xx, 408, 429 and network errors; everything else is final', () => {
    for (const s of [500, 502, 503, 599, 408, 429, undefined]) expect(isRetryable(s)).toBe(true);
    for (const s of [301, 302, 307, 400, 401, 403, 404, 410, 422]) expect(isRetryable(s)).toBe(false);
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-21T10:00:00Z');
  it('reads delay seconds', () => {
    expect(parseRetryAfter('7', now)).toBe(7000);
  });
  it('reads an HTTP date relative to now', () => {
    expect(parseRetryAfter('Mon, 21 Dec 2026 10:00:30 GMT', now)).toBe(30_000);
  });
  it('treats a past date as zero', () => {
    expect(parseRetryAfter('Mon, 21 Dec 2026 09:00:00 GMT', now)).toBe(0);
  });
  it('ignores garbage and absence', () => {
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
  });
});

describe('decideRetry', () => {
  const base = { nowMs: 0, random: () => 1 };
  it('backs off exponentially, never beyond the cap', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7].map((attempts) => decideRetry({ ...base, attempts, statusCode: 503 }));
    const ms = delays.map((d) => (d.kind === 'retry' ? d.delayMs : -1));
    expect(ms.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(Math.max(...ms)).toBeLessThanOrEqual(MAX_DELAY_MS);
  });
  it('applies jitter from the injected random source', () => {
    const low = decideRetry({ nowMs: 0, random: () => 0, attempts: 3, statusCode: 500 });
    const high = decideRetry({ nowMs: 0, random: () => 1, attempts: 3, statusCode: 500 });
    expect(low).toEqual({ kind: 'retry', delayMs: 2000 });
    expect(high).toEqual({ kind: 'retry', delayMs: 4000 });
  });
  it('honours Retry-After, clamped to the cap', () => {
    expect(decideRetry({ ...base, attempts: 1, statusCode: 429, retryAfter: '5' })).toEqual({ kind: 'retry', delayMs: 5000 });
    expect(decideRetry({ ...base, attempts: 1, statusCode: 429, retryAfter: '999999' })).toEqual({ kind: 'retry', delayMs: MAX_DELAY_MS });
  });
  it('is dead for a non-retryable status and after the last attempt', () => {
    expect(decideRetry({ ...base, attempts: 1, statusCode: 404 })).toEqual({ kind: 'dead' });
    expect(decideRetry({ ...base, attempts: MAX_ATTEMPTS, statusCode: 503 })).toEqual({ kind: 'dead' });
  });
});

/** A scheduler that never sleeps: tests fire the pending timers by hand. */
function manualScheduler() {
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  return {
    timers,
    setTimeout(fn: () => void, ms: number) {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => {
        t.cancelled = true;
      };
    },
    pending: () => timers.filter((t) => !t.cancelled),
    async fireNext() {
      const t = timers.filter((x) => !x.cancelled).shift();
      if (!t) throw new Error('no pending timer');
      t.cancelled = true;
      t.fn();
    },
  };
}

async function waitFor(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!cond()) throw new Error('condition not met');
}

describe('createRelay retries', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });
  const setup = (respond?: Parameters<typeof startReceiver>[0]) => startReceiver(respond);

  it('delivers on attempt 2 after a 503', async () => {
    let n = 0;
    receiver = await setup(() => ({ status: ++n === 1 ? 503 : 200 }));
    const scheduler = manualScheduler();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler, random: () => 0 });
    await relay.ingest(sampleTransfer());
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'retrying', attempts: 1, statusCode: 503 });
    expect(relay.deliveries.list()[0]?.nextAttemptAt).toBeDefined();
    await scheduler.fireNext();
    await waitFor(() => relay.deliveries.list()[0]?.status === 'delivered');
    expect(relay.deliveries.list()[0]).toMatchObject({ attempts: 2, statusCode: 200 });
    expect(receiver.requests).toHaveLength(2);
    expect(receiver.requests[1]?.headers['webhook-id']).toBe(receiver.requests[0]?.headers['webhook-id']);
  });

  it('honours Retry-After on a 429', async () => {
    receiver = await setup(() => ({ status: 429, headers: { 'retry-after': '42' } }));
    const scheduler = manualScheduler();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler });
    await relay.ingest(sampleTransfer());
    expect(scheduler.pending().map((t) => t.ms)).toEqual([42_000]);
  });

  it('dead-letters a 4xx without retry', async () => {
    receiver = await setup(() => ({ status: 404 }));
    const scheduler = manualScheduler();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler });
    await relay.ingest(sampleTransfer());
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'dead', attempts: 1, statusCode: 404 });
    expect(scheduler.pending()).toHaveLength(0);
    expect(receiver.requests).toHaveLength(1);
  });

  it('goes dead after 8 failed attempts', async () => {
    receiver = await setup(() => ({ status: 500 }));
    const scheduler = manualScheduler();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler });
    await relay.ingest(sampleTransfer());
    for (let i = 2; i <= MAX_ATTEMPTS; i++) {
      await scheduler.fireNext();
      await waitFor(() => relay.deliveries.list()[0]?.attempts === i && relay.deliveries.list()[0]?.status !== 'pending');
    }
    await waitFor(() => relay.deliveries.list()[0]?.status === 'dead');
    expect(relay.deliveries.list()[0]?.attempts).toBe(MAX_ATTEMPTS);
    expect(receiver.requests).toHaveLength(MAX_ATTEMPTS);
    expect(scheduler.pending()).toHaveLength(0);
  });

  it('stop() cancels pending retry timers', async () => {
    receiver = await setup(() => ({ status: 503 }));
    const scheduler = manualScheduler();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler });
    await relay.ingest(sampleTransfer());
    expect(scheduler.pending()).toHaveLength(1);
    await relay.stop();
    expect(scheduler.pending()).toHaveLength(0);
  });

  it('redeliver resets a dead delivery and attempts it again', async () => {
    let n = 0;
    receiver = await setup(() => ({ status: ++n === 1 ? 400 : 200 }));
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], scheduler: manualScheduler() });
    await relay.ingest(sampleTransfer());
    const [dead] = relay.deliveries.list();
    expect(dead?.status).toBe('dead');
    await relay.redeliver(dead?.id ?? '');
    expect(relay.deliveries.list()[0]).toMatchObject({ status: 'delivered', attempts: 1 });
    expect(receiver.requests).toHaveLength(2);
  });

  it('redeliver refuses an unknown or non-dead delivery', async () => {
    receiver = await setup();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    await relay.ingest(sampleTransfer());
    await expect(relay.redeliver('nope')).rejects.toThrow(/unknown delivery/);
    await expect(relay.redeliver(relay.deliveries.list()[0]?.id ?? '')).rejects.toThrow(/not dead/);
  });
});

describe('ingest and lost deliveries', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });

  it('attempts recorded routes even when recording a later route fails', async () => {
    receiver = await startReceiver();
    let saves = 0;
    const log = new (class extends InMemoryDeliveryLog {
      override saveTransfer(id: string, transfer: SettledTransfer): void {
        saves += 1;
        if (saves === 2) throw new Error('disk full');
        super.saveTransfer(id, transfer);
      }
    })();
    const routes = ['a', 'b'].map((id) => ({ id, url: `${receiver.url}/${id}`, secret: SECRET }));
    const relay = createRelay({ routes, log });

    await expect(relay.ingest(sampleTransfer())).rejects.toThrow('disk full');
    expect(receiver.requests.map((r) => r.path)).toEqual(['/a']);

    await relay.ingest(sampleTransfer());
    expect(receiver.requests.map((r) => r.path)).toEqual(['/a', '/b']);
  });

  it('a repeated ingest resumes a pending delivery nobody is attempting', async () => {
    receiver = await startReceiver();
    const log = new InMemoryDeliveryLog();
    const transfer = sampleTransfer();
    const id = deliveryIdFor(transfer.transferId, 'a');
    // What a crash or a failed write leaves behind: recorded, never sent, no timer.
    log.saveTransfer(id, transfer);
    log.record({ id, transferId: transfer.transferId, routeId: 'a', status: 'pending', attempts: 0, at: '2026-12-21T10:00:00.000Z' });
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], log, scheduler: manualScheduler() });

    await relay.ingest(transfer);

    expect(receiver.requests).toHaveLength(1);
    expect(log.get(id)?.status).toBe('delivered');
  });

  it('leaves a pending delivery that start() already scheduled to its timer', async () => {
    receiver = await startReceiver();
    const log = new InMemoryDeliveryLog();
    const transfer = sampleTransfer();
    const id = deliveryIdFor(transfer.transferId, 'a');
    log.saveTransfer(id, transfer);
    log.record({ id, transferId: transfer.transferId, routeId: 'a', status: 'pending', attempts: 0, at: '2026-12-21T10:00:00.000Z' });
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], log, scheduler: manualScheduler() });

    await relay.start();
    await relay.ingest(transfer);

    expect(receiver.requests).toHaveLength(0);
  });

  it('start does not resend a delivery that is in flight', async () => {
    receiver = await startReceiver();
    let calls = 0;
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const scheduler = manualScheduler();
    const relay = createRelay({
      routes: [{ id: 'a', url: receiver.url, secret: SECRET }],
      scheduler,
      fetch: async () => {
        calls += 1;
        await gate;
        return new Response('', { status: 200 });
      },
    });

    const ingesting = relay.ingest(sampleTransfer());
    await relay.start();
    for (const t of scheduler.pending()) t.fn();
    release();
    await ingesting;

    expect(calls).toBe(1);
  });

  it('a subscriber can redeliver synchronously from the dead notification', async () => {
    let n = 0;
    receiver = await startReceiver(() => ({ status: ++n === 1 ? 400 : 200 }));
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }] });
    let redelivered: Promise<void> | undefined;
    relay.subscribe((e) => {
      if (e.status === 'dead') redelivered = relay.redeliver(e.id);
    });

    await relay.ingest(sampleTransfer());
    await redelivered;

    expect(receiver.requests).toHaveLength(2);
    expect(relay.deliveries.list()[0]?.status).toBe('delivered');
  });
});

describe('log failures after a send', () => {
  let receiver: Receiver;
  afterEach(async () => {
    await receiver.close();
  });

  const settle = (): Promise<unknown> => new Promise((r) => setTimeout(r, 100));

  /** Refuses to write the chosen entries while `failures` is above zero. */
  class FlakyLog extends InMemoryDeliveryLog {
    failures = 0;
    refuses = (entry: DeliveryEntry): boolean => entry.status !== 'pending';
    override record(entry: DeliveryEntry): void {
      if (this.failures > 0 && this.refuses(entry)) {
        this.failures -= 1;
        throw new Error(`disk full writing ${receiver.url}`);
      }
      super.record(entry);
    }
  }

  const relayWith = (log: FlakyLog, scheduler: ReturnType<typeof manualScheduler>, error: jest.Mock = jest.fn()) =>
    createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], log, scheduler, random: () => 0, logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error } });

  it('a log write failure during a scheduled retry does not crash the process', async () => {
    receiver = await startReceiver();
    const log = new FlakyLog();
    log.failures = 2;
    const transfer = sampleTransfer();
    const id = deliveryIdFor(transfer.transferId, 'a');
    log.saveTransfer(id, transfer);
    log.record({ id, transferId: transfer.transferId, routeId: 'a', status: 'pending', attempts: 0, at: '2026-12-21T10:00:00.000Z' });
    const scheduler = manualScheduler();
    const error = jest.fn();
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await relayWith(log, scheduler, error).start();
      for (let i = 0; i < 2; i++) {
        await scheduler.fireNext();
        await settle();
        expect(scheduler.pending().map((t) => t.ms)).toEqual([60_000]);
      }
      expect(error).toHaveBeenCalledWith(expect.any(String), { deliveryId: id, error: 'Error' });

      await scheduler.fireNext();
      await settle();
      expect(log.get(id)).toMatchObject({ status: 'delivered', attempts: 1 });
      expect(receiver.requests).toHaveLength(1);
      expect(scheduler.pending()).toHaveLength(0);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('a persistent log failure never sends more than once per recorded attempt', async () => {
    receiver = await startReceiver();
    const log = new FlakyLog();
    log.failures = Infinity;
    const scheduler = manualScheduler();
    const relay = relayWith(log, scheduler);

    await expect(relay.ingest(sampleTransfer())).rejects.toThrow('disk full');
    for (let i = 0; i < 3; i++) {
      await scheduler.fireNext();
      await settle();
    }
    await expect(relay.ingest(sampleTransfer())).rejects.toThrow('disk full');
    await relay.stop();
    await relay.start();
    await scheduler.fireNext();
    await settle();
    expect(receiver.requests).toHaveLength(1);

    log.failures = 0;
    await relay.ingest(sampleTransfer());
    expect(log.list()[0]).toMatchObject({ status: 'delivered', attempts: 1 });
    // A leftover write timer would fire later and send again.
    expect(scheduler.pending()).toHaveLength(0);
    expect(receiver.requests).toHaveLength(1);
  });

  it('continues with the next attempt once a held retry result is written', async () => {
    let n = 0;
    receiver = await startReceiver(() => ({ status: ++n === 1 ? 503 : 200 }));
    const log = new FlakyLog();
    log.failures = 1;
    const scheduler = manualScheduler();

    await expect(relayWith(log, scheduler).ingest(sampleTransfer())).rejects.toThrow('disk full');
    await scheduler.fireNext();
    await settle();
    expect(log.list()[0]).toMatchObject({ status: 'retrying', attempts: 1 });
    expect(receiver.requests).toHaveLength(1);

    await scheduler.fireNext();
    await settle();
    expect(log.list()[0]).toMatchObject({ status: 'delivered', attempts: 2 });
    expect(receiver.requests).toHaveLength(2);
  });

  it('retries only the write when a redeliver cannot record its result', async () => {
    let status = 400;
    receiver = await startReceiver(() => ({ status }));
    const log = new FlakyLog();
    const scheduler = manualScheduler();
    const relay = relayWith(log, scheduler);
    await relay.ingest(sampleTransfer());
    const id = log.list()[0]?.id ?? '';
    status = 200;
    log.failures = 1;

    await expect(relay.redeliver(id)).rejects.toThrow('disk full');
    await scheduler.fireNext();
    await settle();

    expect(log.get(id)?.status).toBe('delivered');
    expect(receiver.requests).toHaveLength(2);
  });

  it('keeps the entry dead when a redeliver cannot record it as pending', async () => {
    receiver = await startReceiver(() => ({ status: 400 }));
    const log = new FlakyLog();
    const scheduler = manualScheduler();
    const relay = relayWith(log, scheduler);
    await relay.ingest(sampleTransfer());
    const id = log.list()[0]?.id ?? '';
    log.refuses = () => true;
    log.failures = 1;

    await expect(relay.redeliver(id)).rejects.toThrow('disk full');

    expect(log.get(id)?.status).toBe('dead');
    expect(scheduler.pending()).toHaveLength(0);
    expect(receiver.requests).toHaveLength(1);
  });

  it('a redeliver that fails before sending is tried again later', async () => {
    receiver = await startReceiver(() => ({ status: 400 }));
    let broken = false;
    const log = new (class extends InMemoryDeliveryLog {
      override getTransfer(id: string): SettledTransfer | undefined {
        if (broken) throw new Error('read failed');
        return super.getTransfer(id);
      }
    })();
    const scheduler = manualScheduler();
    const relay = createRelay({ routes: [{ id: 'a', url: receiver.url, secret: SECRET }], log, scheduler });
    await relay.ingest(sampleTransfer());
    broken = true;

    await expect(relay.redeliver(log.list()[0]?.id ?? '')).rejects.toThrow('read failed');

    expect(scheduler.pending().map((t) => t.ms)).toEqual([60_000]);
  });
});
