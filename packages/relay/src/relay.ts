import { deliveryIdFor } from './delivery-id.js';
import { buildWebhookBody, postWebhook } from './dispatch/webhook.js';
import { InMemoryDeliveryLog } from './log/memory.js';
import type { DeliveryLog, RelayConfig, SettledTransfer } from './types.js';
import { validateSettledTransfer } from './validate.js';

export interface Relay {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Validates the transfer, then delivers it to every route once. Failed deliveries are recorded, not thrown. */
  ingest(t: SettledTransfer): Promise<void>;
  deliveries: DeliveryLog;
}

/** Creates a notify-only relay: it signs and POSTs settled transfers to configured webhooks and holds no keys. */
export function createRelay(config: RelayConfig): Relay {
  const deliveries = new InMemoryDeliveryLog();
  const fetchFn = config.fetch ?? fetch;
  return {
    deliveries,
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    async ingest(input) {
      const transfer = validateSettledTransfer(input);
      const body = (id: string) => buildWebhookBody(id, transfer);
      for (const route of config.routes) {
        const id = deliveryIdFor(transfer.transferId, route.id);
        const prior = deliveries.get(id);
        if (prior?.status === 'delivered') continue;
        const result = await postWebhook({ url: route.url, secret: route.secret, deliveryId: id, body: body(id), fetchFn });
        deliveries.record({
          id,
          transferId: transfer.transferId,
          routeId: route.id,
          status: result.ok ? 'delivered' : 'failed',
          attempts: (prior?.attempts ?? 0) + 1,
          ...(result.statusCode !== undefined && { statusCode: result.statusCode }),
          ...(result.error !== undefined && { error: result.error }),
          at: new Date().toISOString(),
        });
        if (!result.ok) config.logger?.warn('webhook delivery failed', { routeId: route.id, deliveryId: id, statusCode: result.statusCode, error: result.error });
      }
    },
  };
}
