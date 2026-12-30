import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openRelayFeed, whileVisible, type FeedHandlers } from './relayFeed.js';

const DELIVERY = { webhookId: 'w1', receivedAt: '2026-01-01T00:00:00.000Z' };

class FakeSource extends EventTarget {
  static readonly CLOSED = 2;
  static instances: FakeSource[] = [];
  readyState = 0;
  closed = false;
  constructor(readonly url: string) {
    super();
    FakeSource.instances.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = FakeSource.CLOSED;
  }
  emit(type: string, data?: unknown) {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data ?? null) }));
  }
}

function handlers() {
  return {
    onSnapshot: vi.fn<FeedHandlers['onSnapshot']>(),
    onDelivery: vi.fn<FeedHandlers['onDelivery']>(),
    onStatus: vi.fn<FeedHandlers['onStatus']>(),
    onError: vi.fn<FeedHandlers['onError']>(),
  };
}

function firstSource(): FakeSource {
  const [source] = FakeSource.instances;
  if (!source) throw new Error('No source was opened.');
  return source;
}

const okFetch = () => vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ deliveries: [DELIVERY] })));

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.instances = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('openRelayFeed', () => {
  it('streams from the events endpoint and forwards its events', () => {
    const h = handlers();
    openRelayFeed(h, { EventSource: FakeSource, fetch: okFetch() });
    const [source] = FakeSource.instances;
    expect(source?.url).toBe('/api/relay/events');
    source?.emit('open');
    source?.emit('snapshot', [DELIVERY]);
    source?.emit('delivery', DELIVERY);
    expect(h.onStatus).toHaveBeenLastCalledWith('live');
    expect(h.onSnapshot).toHaveBeenLastCalledWith([DELIVERY]);
    expect(h.onDelivery).toHaveBeenLastCalledWith(DELIVERY);
  });

  it('does not poll on an error while the source is still reconnecting', async () => {
    const h = handlers();
    const fetch = okFetch();
    openRelayFeed(h, { EventSource: FakeSource, fetch });
    FakeSource.instances[0]?.emit('error');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('polls every 5 s once the source is CLOSED', async () => {
    const h = handlers();
    const fetch = okFetch();
    openRelayFeed(h, { EventSource: FakeSource, fetch });
    const source = firstSource();
    source.readyState = FakeSource.CLOSED;
    source.emit('error');
    source.emit('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenLastCalledWith('/api/relay/deliveries');
    expect(h.onStatus).toHaveBeenLastCalledWith('polling');
    expect(h.onSnapshot).toHaveBeenLastCalledWith([DELIVERY]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('polls when EventSource is missing and reports a failing list', async () => {
    const h = handlers();
    openRelayFeed(h, { EventSource: undefined, fetch: async () => new Response('', { status: 500 }) });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.onStatus).toHaveBeenLastCalledWith('polling');
    expect(h.onError).toHaveBeenLastCalledWith('The delivery list answered 500.');
  });

  it('calls no handler and leaves no timer after stop, even if a poll resolves later', async () => {
    const h = handlers();
    let respond: (r: Response) => void = () => {};
    const stop = openRelayFeed(h, {
      EventSource: undefined,
      fetch: () => new Promise<Response>((resolve) => { respond = resolve; }),
    });
    stop();
    for (const fn of Object.values(h)) fn.mockClear();
    respond(new Response(JSON.stringify({ deliveries: [DELIVERY] })));
    await vi.advanceTimersByTimeAsync(20_000);
    for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes the source on stop and ignores its late events', () => {
    const h = handlers();
    const stop = openRelayFeed(h, { EventSource: FakeSource, fetch: okFetch() });
    const source = firstSource();
    stop();
    source.emit('open');
    source.emit('snapshot', [DELIVERY]);
    source.emit('delivery', DELIVERY);
    source.emit('error');
    expect(source.closed).toBe(true);
    for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled();
  });
});

class FakeDocument extends EventTarget {
  visibilityState = 'visible';
  set(state: 'visible' | 'hidden') {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function setup({ observer = true } = {}) {
  let report: (entries: { isIntersecting: boolean }[]) => void = () => {};
  const seen = { rootMargin: '', disconnected: false };
  class FakeObserver {
    constructor(callback: typeof report, options: { rootMargin: string }) {
      report = callback;
      seen.rootMargin = options.rootMargin;
    }
    observe() {}
    disconnect() {
      seen.disconnected = true;
    }
  }
  const document = new FakeDocument();
  const feed = { started: 0, running: 0 };
  const start = () => {
    feed.started += 1;
    feed.running += 1;
    return () => { feed.running -= 1; };
  };
  // Only handed to the fake observer, which never reads it.
  const target = {} as Element;
  const dispose = whileVisible(target, start, {
    IntersectionObserver: observer ? FakeObserver : undefined,
    document,
  });
  const near = (isIntersecting: boolean) => { report([{ isIntersecting }]); };
  return { feed, document, near, dispose, seen };
}

describe('whileVisible', () => {
  it('does not start while the target is off screen', () => {
    const { feed, near, seen } = setup();
    near(false);
    expect(feed.started).toBe(0);
    expect(seen.rootMargin).toBe('600px 0px');
  });

  it('starts once when the target comes near', () => {
    const { feed, near } = setup();
    near(true);
    near(true);
    expect(feed).toEqual({ started: 1, running: 1 });
  });

  it('stops a hidden tab after the linger and starts again on return', () => {
    const { feed, near, document } = setup();
    near(true);
    document.set('hidden');
    vi.advanceTimersByTime(9_999);
    expect(feed.running).toBe(1);
    vi.advanceTimersByTime(1);
    expect(feed.running).toBe(0);
    document.set('visible');
    expect(feed).toEqual({ started: 2, running: 1 });
  });

  it('neither stops nor restarts on a leave shorter than the linger', () => {
    const { feed, near } = setup();
    near(true);
    near(false);
    vi.advanceTimersByTime(9_000);
    near(true);
    vi.advanceTimersByTime(60_000);
    expect(feed).toEqual({ started: 1, running: 1 });
  });

  it('stops everything at once when disposed during the linger', () => {
    const { feed, near, document, dispose, seen } = setup();
    near(true);
    near(false);
    dispose();
    expect(feed.running).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(seen.disconnected).toBe(true);
    document.set('visible');
    near(true);
    expect(feed.started).toBe(1);
  });

  it('treats the target as in view without IntersectionObserver', () => {
    const { feed } = setup({ observer: false });
    expect(feed).toEqual({ started: 1, running: 1 });
  });
});
