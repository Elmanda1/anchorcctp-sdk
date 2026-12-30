import { deliveryIdFor } from './delivery-id.js';
import { buildNotifyBody, postNotifyOnchainFundsSent, verifyDepositBinding } from './dispatch/sep.js';
import { buildWebhookBody, postWebhook, type WebhookResult } from './dispatch/webhook.js';
import { InMemoryDeliveryLog } from './log/memory.js';
import { decideRetry } from './retry.js';
import { route } from './router.js';
import { defaultScheduler } from './scheduler.js';
import type { DeliveryEntry, DeliveryLog, RelayConfig, SepRoute, SettledTransfer, WebhookRoute } from './types.js';
import { validateSettledTransfer } from './validate.js';

export interface Relay {
  /** Resumes retries that were still pending when the log was written. */
  start(): Promise<void>;
  /** Cancels every pending retry and log-write timer. */
  stop(): Promise<void>;
  /** Re-validates the transfer at runtime (callers may pass parsed JSON), then delivers it to every route once. Webhook failures are never thrown: they are retried, then dead-lettered. A delivery-log write failure rejects after every route was tried; call ingest again to resume. */
  ingest(t: SettledTransfer): Promise<void>;
  /** Resets a dead delivery to pending and attempts it again. Rejects for an unknown or non-dead delivery. */
  redeliver(deliveryId: string): Promise<void>;
  /** Calls `listener` with every delivery entry the relay writes (pending, retrying, delivered, dead). A throwing listener is ignored. Returns an unsubscribe function. */
  subscribe(listener: (entry: DeliveryEntry) => void): () => void;
  deliveries: DeliveryLog;
}

const LOG_FAILURE_DELAY_MS = 60_000;

/**
 * Creates a notify-only relay: it signs and POSTs settled transfers to configured webhooks and holds no keys.
 * If the log refuses an attempt's result, only the write is retried, never the send. A held result lives in memory,
 * so a restart before it is written may send once more (delivery is at least once).
 */
export function createRelay(config: RelayConfig): Relay {
  const deliveries = config.log ?? new InMemoryDeliveryLog();
  const fetchFn = config.fetch ?? fetch;
  const scheduler = config.scheduler ?? defaultScheduler;
  const now = config.now ?? Date.now;
  const random = config.random ?? Math.random;
  const cancels = new Map<string, () => void>();
  const listeners = new Set<(entry: DeliveryEntry) => void>();
  const inFlight = new Set<string>();
  /** Attempt results the log has not accepted yet; such a delivery is never sent again until it is written. */
  const unrecorded = new Map<string, DeliveryEntry>();
  let stopped = false;

  /** A failing subscriber never affects delivery. */
  function announce(entry: DeliveryEntry): void {
    for (const listener of [...listeners]) {
      try {
        listener({ ...entry });
      } catch {
        // subscribers are observers only
      }
    }
  }

  /** Writes the entry to the log, then tells subscribers. */
  function record(entry: DeliveryEntry): void {
    deliveries.record(entry);
    announce(entry);
  }

  /** Writes an attempt's result and acts on it. A refused write is held, retried on a timer, and rethrown. */
  function commit(entry: DeliveryEntry, delayMs?: number): void {
    const { id, routeId, statusCode, error, nextAttemptAt } = entry;
    try {
      deliveries.record(entry);
    } catch (e) {
      unrecorded.set(id, entry);
      if (!stopped) schedule(id, LOG_FAILURE_DELAY_MS);
      throw e;
    }
    unrecorded.delete(id);
    // A write timer left over from a failed commit would otherwise send again.
    cancels.get(id)?.();
    cancels.delete(id);
    announce(entry);
    const detail = { routeId, deliveryId: id, statusCode, error };
    if (entry.status === 'dead') config.logger?.warn('webhook delivery dead-lettered', detail);
    if (entry.status !== 'retrying') return;
    config.logger?.warn('webhook delivery failed, will retry', detail);
    if (!stopped) schedule(id, delayMs ?? Math.max(0, Date.parse(nextAttemptAt ?? entry.at) - now()));
  }

  const routeFor = (id: string): WebhookRoute | SepRoute | undefined => (config.sep?.id === id ? config.sep : config.routes.find((r) => r.id === id));

  /** Sends one delivery to its route: Anchor Platform's JSON-RPC, or a signed Standard Webhooks POST (webhook and callback). */
  async function send(route: WebhookRoute | SepRoute, id: string, transfer: SettledTransfer): Promise<WebhookResult> {
    if ('adapter' in route && route.adapter === 'anchor-platform') {
      const anchorTransactionId = transfer.hook.metadata?.anchorTransactionId;
      if (anchorTransactionId === undefined) return { ok: false, error: 'no anchorTransactionId', final: true };
      // The anchorTransactionId comes from hookData, which the burner controls: bind it to a real pending deposit before settling it.
      const bound = await verifyDepositBinding({ url: route.url, auth: route.auth, requestId: `${id}:get`, anchorTransactionId, transfer, usdcIssuer: route.usdcIssuer, fetchFn });
      if (!bound.ok) return bound;
      if (!deliveries.claimAnchorTransaction(anchorTransactionId, transfer.transferId)) return { ok: false, error: 'ap_binding_mismatch:anchorTransactionId', final: true };
      return postNotifyOnchainFundsSent({ url: route.url, auth: route.auth, requestId: id, body: buildNotifyBody({ requestId: id, anchorTransactionId, transfer }), fetchFn });
    }
    return postWebhook({ url: route.url, secret: route.secret, deliveryId: id, body: buildWebhookBody(id, transfer), fetchFn });
  }

  function schedule(id: string, delayMs: number): void {
    cancels.get(id)?.();
    cancels.set(
      id,
      scheduler.setTimeout(() => {
        cancels.delete(id);
        if (stopped) return;
        // Nothing awaits a timer: an unhandled rejection here would end the process.
        attempt(id).catch((e: unknown) => {
          config.logger?.error('delivery attempt failed, will try again', { deliveryId: id, error: e instanceof Error ? e.name : 'error' });
          retryLater(id);
        });
      }, delayMs),
    );
  }

  /** After a failed attempt, makes sure something will pick the delivery up again. */
  function retryLater(id: string): void {
    if (!stopped && !cancels.has(id)) schedule(id, LOG_FAILURE_DELAY_MS);
  }

  /** At most one attempt per delivery runs at a time. A held result is written instead of sending. */
  async function attempt(id: string): Promise<void> {
    const held = unrecorded.get(id);
    if (held) {
      commit(held);
      return;
    }
    if (inFlight.has(id)) return;
    inFlight.add(id);
    let marked = true;
    // Once only: a later call must not clear the mark of an attempt that started in between.
    const release = (): void => {
      if (marked) inFlight.delete(id);
      marked = false;
    };
    try {
      await deliver(id, release);
    } finally {
      release();
    }
  }

  /** One delivery attempt for a recorded delivery, then the state change that follows. */
  async function deliver(id: string, sent: () => void): Promise<void> {
    const prior = deliveries.get(id);
    const transfer = deliveries.getTransfer(id);
    if (!prior || !transfer) return;
    const route = routeFor(prior.routeId);
    const attempts = prior.attempts + 1;
    if (!route) {
      sent();
      commit({ ...withoutNext(prior), status: 'dead', attempts, error: 'route removed', at: new Date(now()).toISOString() });
      return;
    }
    const result = await send(route, id, transfer);
    // Released before the result is announced, so a subscriber can redeliver from the 'dead' notification.
    sent();
    const base = {
      id,
      transferId: prior.transferId,
      routeId: prior.routeId,
      attempts,
      ...(result.statusCode !== undefined && { statusCode: result.statusCode }),
      ...(result.error !== undefined && { error: result.error }),
      at: new Date(now()).toISOString(),
    };
    if (result.ok) {
      commit({ ...base, status: 'delivered' });
      return;
    }
    const decision = result.final ? ({ kind: 'dead' } as const) : decideRetry({ attempts, ...(result.statusCode !== undefined && { statusCode: result.statusCode }), ...(result.retryAfter !== undefined && { retryAfter: result.retryAfter }), nowMs: now(), random });
    if (decision.kind === 'dead') commit({ ...base, status: 'dead' });
    else commit({ ...base, status: 'retrying', nextAttemptAt: new Date(now() + decision.delayMs).toISOString() }, decision.delayMs);
  }

  return {
    deliveries,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      stopped = false;
      for (const entry of deliveries.list()) {
        if ((entry.status !== 'retrying' && entry.status !== 'pending') || inFlight.has(entry.id)) continue;
        const due = unrecorded.has(entry.id) || entry.nextAttemptAt === undefined ? 0 : Math.max(0, Date.parse(entry.nextAttemptAt) - now());
        schedule(entry.id, due);
      }
      return Promise.resolve();
    },
    stop() {
      stopped = true;
      for (const cancel of cancels.values()) cancel();
      cancels.clear();
      return Promise.resolve();
    },
    async ingest(input) {
      const transfer = validateSettledTransfer(input);
      const ids: string[] = [];
      const errors: unknown[] = [];
      // Every route is recorded as pending before any attempt, so a crash mid-delivery loses none (start() resumes them).
      for (const { route: target } of route(transfer, config)) {
        const id = deliveryIdFor(transfer.transferId, target.id);
        // One route's failed write must not keep the others from being recorded and attempted.
        try {
          const entry = deliveries.get(id);
          if (!entry) {
            deliveries.saveTransfer(id, transfer);
            record({ id, transferId: transfer.transferId, routeId: target.id, status: 'pending', attempts: 0, at: new Date(now()).toISOString() });
            ids.push(id);
          } else if (unrecorded.has(id) || (entry.status === 'pending' && !inFlight.has(id) && !cancels.has(id))) {
            ids.push(id);
          }
        } catch (e) {
          errors.push(e);
        }
      }
      // Attempts run together so a slow route does not hold back the others.
      for (const result of await Promise.allSettled(ids.map((id) => attempt(id)))) {
        if (result.status === 'rejected') errors.push(result.reason);
      }
      if (errors.length > 0) throw errors[0];
    },
    async redeliver(id) {
      const entry = deliveries.get(id);
      if (!entry) throw new Error(`unknown delivery ${id}`);
      if (entry.status !== 'dead') throw new Error(`delivery ${id} is not dead (status ${entry.status})`);
      record({ id, transferId: entry.transferId, routeId: entry.routeId, status: 'pending', attempts: 0, at: new Date(now()).toISOString() });
      try {
        await attempt(id);
      } catch (e) {
        retryLater(id);
        throw e;
      }
    },
  };
}

function withoutNext(entry: DeliveryEntry): DeliveryEntry {
  const next = { ...entry };
  delete next.nextAttemptAt;
  return next;
}
