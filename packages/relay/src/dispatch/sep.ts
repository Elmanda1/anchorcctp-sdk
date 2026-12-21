import type { SepAuth, SettledTransfer } from '../types.js';
import type { WebhookResult } from './webhook.js';

const TIMEOUT_MS = 10_000;
const METHOD = 'notify_onchain_funds_sent';
const MESSAGE = 'Onchain funds sent';
/** JSON-RPC internal error: the only error code worth retrying. Invalid request/params and AP business errors are final. */
const INTERNAL_ERROR = -32603;

/** Builds the single-element JSON-RPC batch Anchor Platform expects (`notify_onchain_funds_sent`, by-name params). */
export function buildNotifyBody(args: { requestId: string; anchorTransactionId: string; transfer: SettledTransfer }): string {
  return JSON.stringify([
    {
      jsonrpc: '2.0',
      id: args.requestId,
      method: METHOD,
      params: {
        transaction_id: args.anchorTransactionId,
        message: MESSAGE,
        stellar_transaction_id: args.transfer.settlementTxHash,
      },
    },
  ]);
}

function authHeader(auth: SepAuth): Record<string, string> {
  return auth.type === 'api_key' ? { 'x-api-key': auth.secret } : { authorization: `Bearer ${auth.secret}` };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Picks our response out of an array or object body; `undefined` when it is not a JSON-RPC response. */
function pickResponse(body: unknown, requestId: string): Record<string, unknown> | undefined {
  if (isObj(body)) return body;
  if (!Array.isArray(body)) return undefined;
  const items = body.filter(isObj);
  return items.find((i) => i.id === requestId) ?? (items.length === 1 ? items[0] : undefined);
}

/** POSTs `notify_onchain_funds_sent` to Anchor Platform. A JSON-RPC `error` is a failure; a malformed 2xx body is a retryable one. Never throws; never echoes the auth secret. */
export async function postNotifyOnchainFundsSent(args: {
  url: string;
  auth: SepAuth;
  requestId: string;
  body: string;
  fetchFn: typeof fetch;
}): Promise<WebhookResult> {
  try {
    const res = await args.fetchFn(args.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/json', ...authHeader(args.auth) },
      body: args.body,
    });
    if (res.status < 200 || res.status >= 300) {
      const retryAfter = res.headers.get('retry-after');
      return { ok: false, statusCode: res.status, error: res.status >= 300 && res.status < 400 ? 'redirect not followed' : 'non-2xx response', ...(retryAfter !== null && { retryAfter }) };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await res.text());
    } catch {
      return { ok: false, error: 'response is not JSON' };
    }
    const reply = pickResponse(parsed, args.requestId);
    if (!reply) return { ok: false, error: 'response is not a JSON-RPC response' };
    if (reply.error !== undefined) {
      const code = isObj(reply.error) && typeof reply.error.code === 'number' ? reply.error.code : undefined;
      const error = `JSON-RPC error ${code === undefined ? 'without a code' : String(code)}`;
      // Without a status code the retry policy treats the failure like a transport error, which is what an internal error is.
      return code === INTERNAL_ERROR ? { ok: false, error } : { ok: false, statusCode: res.status, error, final: true };
    }
    if (reply.result === undefined) return { ok: false, error: 'JSON-RPC response has no result' };
    return { ok: true, statusCode: res.status };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : 'request failed' };
  }
}
