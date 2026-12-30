// apps/demo/server/relay-sink.ts
// The demo's webhook sink for @anchor-cctp/relay: a signed `cctp.transfer.settled` POST is
// verified with the relay's own verifier, validated, and kept (last 50) for the Relay panel,
// which reads it as JSON or as an SSE feed. Fetch-API handlers: Vercel runs them as-is and
// serve.ts bridges Node requests into them (web-adapter.ts), so there is one implementation.
// ponytail: server-only module — never bundled for browser.

import { validateSettledTransfer, verifyWebhookSignature } from '@anchor-cctp/relay';
import type { SettledTransfer } from '@anchor-cctp/relay';
import { RELAY_SINK_CAP } from './kv.js';
import type { BucketStore, RelayDelivery, RelaySinkStore, RelayTransferView } from './kv.js';

export { RELAY_SINK_CAP };
export type { RelayDelivery, RelayTransferView };

/** Webhook bodies are one settled transfer; anything larger is not one. */
export const RELAY_SINK_MAX_BODY_BYTES = 64 * 1024;

/** EventSource reconnects after this; the stream closes first so a 30 s function never gets cut off mid-event. */
const RETRY_MS = 3000;
const DEFAULT_POLL_MS = 2000;
const DEFAULT_LIFETIME_MS = 25_000;
const DEFAULT_HEARTBEAT_MS = 10_000;

export interface RelaySinkDeps {
  relaySink: RelaySinkStore;
  buckets: BucketStore;
  /** `RELAY_SINK_SECRET` (`whsec_…`). Absent: the sink answers 503. */
  secret?: string | undefined;
  now?: () => number;
}

export interface RelaySinkStreamOptions {
  pollMs?: number;
  lifetimeMs?: number;
  heartbeatMs?: number;
}

type SecurityHeaders = Record<string, string>;

function json(body: unknown, status: number, headers: SecurityHeaders): Response {
  return Response.json(body, { status, headers });
}

function problem(status: number, code: string, remediation: string, headers: SecurityHeaders): Response {
  return json({ error: { code, remediation } }, status, headers);
}

function clientIp(request: Request): string {
  return request.headers.get('x-real-ip') ?? 'unknown';
}

/** Reads the exact request bytes, refusing more than the cap. `null` means too large. */
async function readRawBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > RELAY_SINK_MAX_BODY_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > RELAY_SINK_MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  // ignoreBOM keeps a leading BOM, so the HMAC sees the same bytes the relay signed.
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(Buffer.concat(chunks));
}

function toView(transfer: SettledTransfer): RelayTransferView {
  const { hook, ...rest } = transfer;
  return { ...rest, hook: hook.metadata ? { metadata: hook.metadata } : {} };
}

/** Envelope of `buildWebhookBody` in the relay: `{ type, version, id, data }`. Throws on anything else. */
function parseEnvelope(raw: string): SettledTransfer {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) throw new Error('envelope must be an object');
  const env = parsed as Record<string, unknown>;
  if (env.type !== 'cctp.transfer.settled' || env.version !== 1) throw new Error('unsupported webhook type');
  return validateSettledTransfer(env.data);
}

const sseEncoder = new TextEncoder();

function sse(event: string, data: unknown): Uint8Array {
  return sseEncoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Snapshot of the current list, then every new webhookId as a `delivery` event. It closes after
 * `lifetimeMs` (the client's EventSource reconnects after `retry`) and cleans up on cancel.
 */
function deliveryStream(store: RelaySinkStore, signal: AbortSignal, opts: RelaySinkStreamOptions): ReadableStream<Uint8Array> {
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const lifetimeMs = opts.lifetimeMs ?? DEFAULT_LIFETIME_MS;
  const heartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  let stop: () => void = () => undefined;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const seen = new Set<string>();
      const state = { closed: false };
      const timers: ReturnType<typeof setInterval>[] = [];
      const finish = () => {
        if (state.closed) return;
        state.closed = true;
        for (const t of timers) clearInterval(t);
        clearTimeout(lifetime);
        try { controller.close(); } catch { /* already closed */ }
      };
      stop = finish;
      const lifetime = setTimeout(finish, lifetimeMs);
      signal.addEventListener('abort', finish, { once: true });

      controller.enqueue(sseEncoder.encode(`retry: ${String(RETRY_MS)}\n\n`));
      const initial = await store.list();
      for (const d of initial) seen.add(d.webhookId);
      if (state.closed) return;
      controller.enqueue(sse('snapshot', initial));

      let polling = false;
      timers.push(setInterval(() => {
        if (polling || state.closed) return;
        polling = true;
        store.list().then((list) => {
          if (state.closed) return;
          // Oldest first, so the feed reads in arrival order.
          for (const d of [...list].reverse()) {
            if (seen.has(d.webhookId)) continue;
            seen.add(d.webhookId);
            controller.enqueue(sse('delivery', d));
          }
        }).catch(() => undefined).finally(() => { polling = false; });
      }, pollMs));
      timers.push(setInterval(() => {
        if (!state.closed) controller.enqueue(sseEncoder.encode(': ping\n\n'));
      }, heartbeatMs));
    },
    cancel() { stop(); },
  });
}

/** The three relay routes as Fetch handlers: `sink` (POST), `deliveries` (GET JSON), `events` (GET SSE). */
export function createRelaySinkRoutes(deps: RelaySinkDeps, headers: SecurityHeaders, stream: RelaySinkStreamOptions = {}) {
  const now = deps.now ?? (() => Date.now());

  return {
    async sink(request: Request): Promise<Response> {
      if (!deps.secret) {
        return problem(503, 'SINK_UNAVAILABLE', 'Set RELAY_SINK_SECRET (a whsec_ value) on this deployment to accept relay webhooks.', headers);
      }
      if (!(await deps.buckets.consumeIp('status', clientIp(request)))) {
        return problem(429, 'RATE_LIMITED', 'Too many requests. Slow down.', headers);
      }
      const raw = await readRawBody(request);
      if (raw === null) return problem(413, 'PAYLOAD_TOO_LARGE', 'Webhook body must be 64 KiB or smaller.', headers);

      let verified: boolean;
      try {
        verified = verifyWebhookSignature(request.headers, raw, deps.secret);
      } catch {
        // keyFor() throws for a secret that is not whsec_<base64>: a deployment mistake, not the caller's.
        return problem(503, 'SINK_UNAVAILABLE', 'RELAY_SINK_SECRET is not a valid whsec_ secret.', headers);
      }
      if (!verified) return json({ error: 'invalid_signature' }, 401, headers);

      let transfer: SettledTransfer;
      try {
        transfer = parseEnvelope(raw);
      } catch {
        return problem(400, 'INVALID_WEBHOOK', 'The signed body is not a cctp.transfer.settled v1 webhook.', headers);
      }
      const webhookId = request.headers.get('webhook-id') ?? '';
      await deps.relaySink.add({
        webhookId,
        receivedAt: new Date(now()).toISOString(),
        verified: true,
        transfer: toView(transfer),
      });
      return json({ ok: true }, 200, headers);
    },

    async deliveries(request: Request): Promise<Response> {
      if (!(await deps.buckets.consumeIp('status', clientIp(request)))) {
        return problem(429, 'RATE_LIMITED', 'Too many requests. Slow down.', headers);
      }
      return json({ deliveries: await deps.relaySink.list() }, 200, headers);
    },

    async events(request: Request): Promise<Response> {
      if (!(await deps.buckets.consumeIp('status', clientIp(request)))) {
        return problem(429, 'RATE_LIMITED', 'Too many requests. Slow down.', headers);
      }
      return new Response(deliveryStream(deps.relaySink, request.signal, stream), {
        status: 200,
        headers: {
          ...headers,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    },
  };
}
