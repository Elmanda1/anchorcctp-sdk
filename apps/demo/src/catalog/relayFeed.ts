import { mergeSnapshot } from './relayView';
import type { RelayDelivery } from '../../server/kv';

export type RelayFeedStatus = 'connecting' | 'live' | 'polling';

export interface FeedHandlers {
  onSnapshot(deliveries: RelayDelivery[]): void;
  onDelivery(delivery: RelayDelivery): void;
  onStatus(status: RelayFeedStatus): void;
  onError(error: string | null): void;
}

interface FeedSource extends EventTarget {
  readonly readyState: number;
  close(): void;
}

/** Timers that hand back their own cancel function. */
export interface Timers {
  after(ms: number, run: () => void): () => void;
  every(ms: number, run: () => void): () => void;
}

const globalTimers: Timers = {
  after: (ms, run) => {
    const id = setTimeout(run, ms);
    return () => { clearTimeout(id); };
  },
  every: (ms, run) => {
    const id = setInterval(run, ms);
    return () => { clearInterval(id); };
  },
};

export interface FeedDeps {
  /** Pass `undefined` explicitly for a browser without EventSource. */
  EventSource?: (new (url: string) => FeedSource) & { readonly CLOSED: number } | undefined;
  fetch?: typeof fetch;
  timers?: Timers;
}

const POLL_MS = 5000;
const LINGER_MS = 10_000;

function eventData(e: Event): string {
  return 'data' in e && typeof e.data === 'string' ? e.data : '';
}

/**
 * Opens the feed of verified relay deliveries: SSE from /api/relay/events (the server closes the stream
 * every ~25 s and EventSource reconnects on its own); without EventSource, or once the browser gives
 * up on it, it falls back to polling /api/relay/deliveries. Returns a function that stops it.
 */
export function openRelayFeed(handlers: FeedHandlers, deps: FeedDeps = {}): () => void {
  const Source = 'EventSource' in deps ? deps.EventSource : globalThis.EventSource;
  let source: FeedSource | undefined;
  let cancelPolling: (() => void) | undefined;
  const timers = deps.timers ?? globalTimers;
  let stopped = false;

  const poll = async () => {
    try {
      const res = await (deps.fetch ?? fetch)('/api/relay/deliveries');
      if (!res.ok) throw new Error(`The delivery list answered ${String(res.status)}.`);
      const body = (await res.json()) as { deliveries?: RelayDelivery[] };
      if (!stopped) {
        handlers.onSnapshot(mergeSnapshot(body.deliveries ?? []));
        handlers.onError(null);
      }
    } catch (e) {
      if (!stopped) handlers.onError(e instanceof Error ? e.message : 'Could not load deliveries.');
    }
  };

  const startPolling = () => {
    if (cancelPolling || stopped) return;
    handlers.onStatus('polling');
    void poll();
    cancelPolling = timers.every(POLL_MS, () => { void poll(); });
  };

  if (!Source) {
    startPolling();
  } else {
    source = new Source('/api/relay/events');
    source.addEventListener('open', () => {
      if (stopped) return;
      handlers.onStatus('live');
      handlers.onError(null);
    });
    source.addEventListener('snapshot', (e) => {
      if (stopped) return;
      handlers.onSnapshot(mergeSnapshot(JSON.parse(eventData(e)) as RelayDelivery[]));
    });
    source.addEventListener('delivery', (e) => {
      if (stopped) return;
      handlers.onDelivery(JSON.parse(eventData(e)) as RelayDelivery);
    });
    source.addEventListener('error', () => {
      // CLOSED means the browser stopped retrying (e.g. a 4xx/5xx on connect): poll instead.
      if (source?.readyState === Source.CLOSED) startPolling();
    });
  }

  return () => {
    stopped = true;
    source?.close();
    cancelPolling?.();
  };
}

export interface VisibilityDeps {
  /** Pass `undefined` explicitly for a browser without IntersectionObserver. */
  IntersectionObserver?:
    | (new (
        callback: (entries: readonly { isIntersecting: boolean }[]) => void,
        options: { rootMargin: string },
      ) => { observe(target: Element): void; disconnect(): void })
    | undefined;
  document?: FeedDocument;
  timers?: Timers;
}

interface FeedDocument extends EventTarget {
  readonly visibilityState: string;
}

/**
 * Runs `start` while `target` is within 600px of the viewport and the tab is visible. Once either
 * stops being true it lingers 10 s before stopping, so scrolling past or switching tabs briefly does
 * not reconnect (and eat into the per-IP rate limit). Returns a function that stops everything at once.
 */
export function whileVisible(target: Element, start: () => () => void, deps: VisibilityDeps = {}): () => void {
  const Observer = 'IntersectionObserver' in deps ? deps.IntersectionObserver : globalThis.IntersectionObserver;
  const doc: FeedDocument = deps.document ?? document;
  const timers = deps.timers ?? globalTimers;
  let inView = !Observer;
  let stop: (() => void) | undefined;
  let cancelLinger: (() => void) | undefined;
  let disposed = false;

  const halt = () => {
    cancelLinger?.();
    cancelLinger = undefined;
    stop?.();
    stop = undefined;
  };

  const update = () => {
    if (disposed) return;
    if (inView && doc.visibilityState === 'visible') {
      cancelLinger?.();
      cancelLinger = undefined;
      stop ??= start();
    } else if (stop && !cancelLinger) {
      cancelLinger = timers.after(LINGER_MS, halt);
    }
  };

  const observer = Observer
    ? new Observer(
        (entries) => {
          inView = entries.at(-1)?.isIntersecting ?? inView;
          update();
        },
        { rootMargin: '600px 0px' },
      )
    : undefined;
  observer?.observe(target);
  doc.addEventListener('visibilitychange', update);
  update();

  return () => {
    disposed = true;
    observer?.disconnect();
    doc.removeEventListener('visibilitychange', update);
    halt();
  };
}
