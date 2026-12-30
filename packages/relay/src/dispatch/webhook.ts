import type { SettledTransfer } from '../types.js';
import { signWebhook } from './signature.js';

export interface WebhookResult {
  ok: boolean;
  statusCode?: number;
  /** Short, secret-free reason for a failure. */
  error?: string;
  /** Raw `Retry-After` header of a failed response, for the retry policy only; never persisted. */
  retryAfter?: string;
  /** True when retrying cannot help (a JSON-RPC error answered with HTTP 200), whatever the status code. */
  final?: boolean;
}

const TIMEOUT_MS = 10_000;

/** Builds the v1 webhook body string. */
export function buildWebhookBody(deliveryId: string, data: SettledTransfer): string {
  return JSON.stringify({ type: 'cctp.transfer.settled', version: 1, id: deliveryId, data });
}

/** POSTs one signed webhook. Redirects are never followed and any 3xx counts as a failure. Never throws. */
export async function postWebhook(args: {
  url: string;
  secret: string;
  deliveryId: string;
  body: string;
  fetchFn: typeof fetch;
  timestamp?: number;
}): Promise<WebhookResult> {
  const timestamp = args.timestamp ?? Math.floor(Date.now() / 1000);
  try {
    const res = await args.fetchFn(args.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'webhook-id': args.deliveryId,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signWebhook({ id: args.deliveryId, timestamp, body: args.body, secret: args.secret }),
      },
      body: args.body,
    });
    if (res.status >= 200 && res.status < 300) return { ok: true, statusCode: res.status };
    const reason = res.status >= 300 && res.status < 400 ? 'redirect not followed' : 'non-2xx response';
    const retryAfter = res.headers.get('retry-after');
    return { ok: false, statusCode: res.status, error: reason, ...(retryAfter !== null && { retryAfter }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : 'request failed' };
  }
}
