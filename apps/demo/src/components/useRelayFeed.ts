import { useEffect, useState, type RefObject } from 'react';
import { applyDelivery } from '../catalog/relayView';
import { openRelayFeed, whileVisible, type RelayFeedStatus } from '../catalog/relayFeed';
import type { RelayDelivery } from '../../server/kv';

export type { RelayFeedStatus };

/**
 * Live feed of verified relay deliveries (see `openRelayFeed`), streaming only while `section` is near
 * the viewport of a visible tab. While paused it keeps the last deliveries and status; the snapshot on
 * reconnect replaces the list.
 */
export function useRelayFeed(section: RefObject<HTMLElement | null>): {
  deliveries: RelayDelivery[];
  status: RelayFeedStatus;
  error: string | null;
} {
  const [deliveries, setDeliveries] = useState<RelayDelivery[]>([]);
  const [status, setStatus] = useState<RelayFeedStatus>('connecting');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const target = section.current;
    if (!target) return;
    return whileVisible(target, () =>
      openRelayFeed({
        onSnapshot: setDeliveries,
        onDelivery: (next) => { setDeliveries((prev) => applyDelivery(prev, next)); },
        onStatus: setStatus,
        onError: setError,
      }),
    );
  }, [section]);

  return { deliveries, status, error };
}
