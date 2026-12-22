# Webhooks

For receiver developers: what the relay sends and how to verify it.

Each settled transfer is one `POST` per route with `content-type: application/json`:

```json
{ "type": "cctp.transfer.settled", "version": 1, "id": "<delivery id>", "data": { "transferId": "0x...", "direction": "inbound", "sourceDomain": 6, "destinationDomain": 27, "sourceTxHash": "0x...", "settlementTxHash": "...", "amount": "10000000", "recipient": "G...", "hook": { "raw": "0x" }, "settledAt": "2026-12-22T10:00:00.000Z" } }
```

`amount` is an integer decimal string in base units: 7-decimal Stellar units for `inbound` (the minted amount, so `"10000000"` is 1 USDC), 6-decimal CCTP units for `outbound` (the burn amount). `hook.metadata` appears when the burn carried AnchorCCTP [hook](../core/hooks) data such as `anchorTransactionId`. The schema is `packages/relay/schemas/settled-transfer.v1.json` in the repository.

## Headers

| Header | Value |
|---|---|
| `webhook-id` | The delivery id, `sha256(transferId:routeId)`. Identical on every attempt and redeliver. |
| `webhook-timestamp` | Unix seconds when that attempt was signed. |
| `webhook-signature` | `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`. The key is the base64 part of your `whsec_` secret. |

## Verify

```js
import { verifyWebhookSignature } from '@anchor-cctp/relay';

// body must be the raw request text, before JSON.parse
const ok = verifyWebhookSignature(new Headers(req.headers), body, process.env.ANCHOR_WH_SECRET);
```

`verifyWebhookSignature(headers, body, secret, toleranceSec = 300)` returns `false` for a missing header, a timestamp outside the tolerance, or a signature mismatch. It compares in constant time and accepts several space-separated signatures in one header. To rotate, accept both the new and the old secret on the receiver for a while.

Dedupe on `webhook-id`: delivery is at least once. Answer 2xx for a duplicate.

## Retries

- Up to 8 attempts, each with a 10 second timeout, then the delivery is dead.
- Retried: network errors, timeouts, 5xx, 408, 429. Any other 4xx and any 3xx is final.
- Waits grow from 1 second with jitter and are capped at 300 seconds. `Retry-After` overrides the wait, up to 300 seconds.

That is roughly one to two minutes of retrying in total. Dead letters are listed and redelivered by the operator; see [Operating the relay](./operating).
