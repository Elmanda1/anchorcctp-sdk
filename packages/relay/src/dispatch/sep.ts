import type { SepAuth, SettledTransfer } from '../types.js';
import type { WebhookResult } from './webhook.js';

const TIMEOUT_MS = 10_000;
const METHOD = 'notify_onchain_funds_sent';
const GET_METHOD = 'get_transaction';
/** Stellar amounts carry 7 decimal places. */
const STELLAR_DECIMALS = 7;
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

type RpcOutcome = { ok: true; statusCode: number; result: unknown } | (WebhookResult & { ok: false });

/** One JSON-RPC call to Anchor Platform. A JSON-RPC `error` is a failure; a malformed 2xx body is a retryable one. Never throws; never echoes the auth secret. */
async function callRpc(args: { url: string; auth: SepAuth; requestId: string; body: string; fetchFn: typeof fetch }): Promise<RpcOutcome> {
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
    return { ok: true, statusCode: res.status, result: reply.result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : 'request failed' };
  }
}

/** POSTs `notify_onchain_funds_sent` to Anchor Platform. */
export async function postNotifyOnchainFundsSent(args: { url: string; auth: SepAuth; requestId: string; body: string; fetchFn: typeof fetch }): Promise<WebhookResult> {
  const out = await callRpc(args);
  return out.ok ? { ok: true, statusCode: out.statusCode } : out;
}

/** Builds the single-element JSON-RPC batch for `get_transaction`; its parameter is named `id`. */
export function buildGetTransactionBody(args: { requestId: string; anchorTransactionId: string }): string {
  return JSON.stringify([{ jsonrpc: '2.0', id: args.requestId, method: GET_METHOD, params: { id: args.anchorTransactionId } }]);
}

/** Parses a non-negative decimal string into 7-dp integer units without floats; undefined for anything else or when digits would be lost. */
export function parseStellarAmount(text: string): bigint | undefined {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return undefined;
  const [, whole = '', fraction = ''] = m;
  const trimmed = fraction.replace(/0+$/, '');
  if (trimmed.length > STELLAR_DECIMALS) return undefined;
  return BigInt(whole) * 10n ** BigInt(STELLAR_DECIMALS) + BigInt(trimmed.padEnd(STELLAR_DECIMALS, '0'));
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The first field of an Anchor Platform deposit that does not match the settled transfer, by name only. */
export function bindingMismatch(record: unknown, transfer: SettledTransfer, usdcIssuer: string): string | undefined {
  if (!isObj(record)) return 'record';
  const kind = str(record.kind);
  if (kind !== 'deposit' && kind !== 'deposit-exchange') return 'kind';
  const status = str(record.status);
  if (status !== 'pending_anchor' && status !== 'pending_stellar') return 'status';
  if (str(record.destination_account) !== transfer.recipient) return 'destination_account';
  const out = isObj(record.amount_out) ? record.amount_out : undefined;
  const amount = parseStellarAmount(str(out?.amount) ?? '');
  if (amount === undefined || amount !== BigInt(transfer.amount)) return 'amount_out';
  if (str(out?.asset) !== `stellar:USDC:${usdcIssuer}`) return 'asset';
  return undefined;
}

/**
 * Fetches the Anchor Platform transaction a burn's hookData names and checks that it is a pending deposit of exactly this transfer.
 * `hookData` is controlled by whoever burns, so it proves nothing about the deposit. A mismatch is final and names only the field.
 */
export async function verifyDepositBinding(args: {
  url: string;
  auth: SepAuth;
  requestId: string;
  anchorTransactionId: string;
  transfer: SettledTransfer;
  usdcIssuer: string;
  fetchFn: typeof fetch;
}): Promise<WebhookResult> {
  const out = await callRpc({ url: args.url, auth: args.auth, requestId: args.requestId, body: buildGetTransactionBody(args), fetchFn: args.fetchFn });
  if (!out.ok) return out;
  const field = bindingMismatch(out.result, args.transfer, args.usdcIssuer);
  return field === undefined ? { ok: true, statusCode: out.statusCode } : { ok: false, error: `ap_binding_mismatch:${field}`, final: true };
}
