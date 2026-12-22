import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReceivedRequest } from './receiver.js';

const dir = join(__dirname, '..', 'fixtures', 'anchor-platform');
const read = (name: string): string => readFileSync(join(dir, name), 'utf8');

export const ANCHOR_TX_ID = '1c186184-09ee-486c-82a7-aa7a0ab1119d';
/** The USDC issuer used by the recorded Anchor Platform fixtures. */
export const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const RECIPIENT = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';

export const notifyRequestFixture = JSON.parse(read('notify_onchain_funds_sent.request.json')) as { method: string; params: Record<string, string> };
export const notifyResponseFixture = read('notify_onchain_funds_sent.response.json');
export const getTransactionRequestFixture = JSON.parse(read('get_transaction.request.json')) as { method: string; params: Record<string, string> };
const getTransactionResponseFixture = JSON.parse(read('get_transaction.response.json')) as { result: Record<string, unknown> };

/**
 * The recorded `get_transaction` result, edited into a pending SEP-24 deposit of 2.5 USDC to RECIPIENT
 * (the docs example is a SEP-31 `receive`). `overrides` replace top-level Transaction fields.
 */
export function depositRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...getTransactionResponseFixture.result,
    id: ANCHOR_TX_ID,
    sep: '24',
    kind: 'deposit',
    status: 'pending_anchor',
    amount_out: { amount: '2.5000000', asset: `stellar:USDC:${USDC_ISSUER}` },
    destination_account: RECIPIENT,
    ...overrides,
  };
}

const rpcBody = (req: ReceivedRequest): { id: unknown; method: string } => {
  const parsed: unknown = JSON.parse(req.body);
  const first = (Array.isArray(parsed) ? parsed[0] : parsed) as { id: unknown; method: string };
  return first;
};

export const methodsOf = (requests: readonly ReceivedRequest[]): string[] => requests.map((r) => rpcBody(r).method);
export const notifyCount = (requests: readonly ReceivedRequest[]): number => methodsOf(requests).filter((m) => m === 'notify_onchain_funds_sent').length;

/** A fake Anchor Platform: `get_transaction` answers with `record` (or `getTransaction`'s reply), `notify_onchain_funds_sent` with the recorded result. */
export function fakeAnchorPlatform(opts: { record?: Record<string, unknown>; getTransaction?: (req: ReceivedRequest) => { status: number; body?: string }; notify?: (req: ReceivedRequest) => { status: number; headers?: Record<string, string>; body?: string } } = {}) {
  const json = { 'content-type': 'application/json' };
  return (req: ReceivedRequest): { status: number; headers: Record<string, string>; body?: string } => {
    const { id, method } = rpcBody(req);
    if (method === 'get_transaction') {
      const reply = opts.getTransaction?.(req) ?? { status: 200, body: JSON.stringify([{ jsonrpc: '2.0', id, result: opts.record ?? depositRecord() }]) };
      return { headers: json, ...reply };
    }
    const reply = opts.notify?.(req) ?? { status: 200, body: notifyResponseFixture };
    return { headers: json, ...reply };
  };
}
