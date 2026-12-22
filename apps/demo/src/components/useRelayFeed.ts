import { useEffect, useState } from 'react';
import { applyDelivery, mergeSnapshot } from '../catalog/relayView';
import type { RelayDelivery } from '../../server/kv';

export type RelayFeedStatus = 'connecting' | 'live' | 'polling';

const POLL_MS = 5000;

/**
 * Live feed of verified relay deliveries: SSE from /api/relay/events (the server closes the stream
 * every ~25 s and EventSource reconnects on its own); without EventSource, or once the browser gives
 * up on it, it falls back to polling /api/relay/deliveries.
 */
export function useRelayFeed(): { deliveries: RelayDelivery[]; status: RelayFeedStatus; error: string | null } {
  const [deliveries, setDeliveries] = useState<RelayDelivery[]>([]);
  const [status, setStatus] = useState<RelayFeedStatus>('connecting');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let source: EventSource | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let disposed = false;

    const poll = async () => {
      try {
        const res = await fetch('/api/relay/deliveries');
        if (!res.ok) throw new Error(`The delivery list answered ${String(res.status)}.`);
        const body = (await res.json()) as { deliveries?: RelayDelivery[] };
        if (!disposed) {
          setDeliveries(mergeSnapshot(body.deliveries ?? []));
          setError(null);
        }
      } catch (e) {
        if (!disposed) setError(e instanceof Error ? e.message : 'Could not load deliveries.');
      }
    };

    const startPolling = () => {
      if (timer !== undefined || disposed) return;
      setStatus('polling');
      void poll();
      timer = setInterval(() => { void poll(); }, POLL_MS);
    };

    if (typeof EventSource === 'undefined') {
      startPolling();
    } else {
      source = new EventSource('/api/relay/events');
      source.addEventListener('open', () => { setStatus('live'); setError(null); });
      source.addEventListener('snapshot', (e) => {
        setDeliveries(mergeSnapshot(JSON.parse((e as MessageEvent<string>).data) as RelayDelivery[]));
      });
      source.addEventListener('delivery', (e) => {
        const next = JSON.parse((e as MessageEvent<string>).data) as RelayDelivery;
        setDeliveries((prev) => applyDelivery(prev, next));
      });
      source.addEventListener('error', () => {
        // CLOSED means the browser stopped retrying (e.g. a 4xx/5xx on connect): poll instead.
        if (source?.readyState === EventSource.CLOSED) startPolling();
      });
    }

    return () => {
      disposed = true;
      source?.close();
      if (timer !== undefined) clearInterval(timer);
    };
  }, []);

  return { deliveries, status, error };
}
