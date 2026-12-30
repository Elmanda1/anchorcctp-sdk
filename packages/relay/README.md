# @anchor-cctp/relay

Notify-only relay for settled CCTP transfers. When a transfer settles, the relay POSTs a signed [Standard Webhooks](https://www.standardwebhooks.com/) request to your systems and, if you configure it, tells Anchor Platform that a SEP-6/24 deposit is funded. It retries failures, keeps a delivery log, and lets you redeliver dead letters. It holds no keys and signs no Stellar transactions.

Operating it in production: see the [operator runbook](../../docs/relay-runbook.md).

## Install

Requires Node 20.19 or newer.

```bash
npm install @anchor-cctp/relay      # library
npm install -g @anchor-cctp/relay   # anchor-cctp-relay command
```

The package is not yet published to npm. Until it is, build it from the repository: `npm ci && npm run build:relay`, then run `node packages/relay/dist/bin.js`.

## Quick start: the command line

Copy `relay.example.json`, point a route at a receiver you control, and export the secrets it names. The config holds environment variable names, never values.

```bash
export ANCHOR_WH_SECRET="whsec_$(openssl rand -base64 32)"
export RELAY_API_TOKEN="$(openssl rand -hex 32)"

anchor-cctp-relay start --config ./relay.example.json
# stdout: {"listening":"http://127.0.0.1:8787"}
```

In another terminal:

```bash
curl -s http://127.0.0.1:8787/health
# {"ok":true}

curl -s -X POST http://127.0.0.1:8787/ingest \
  -H "Authorization: Bearer $RELAY_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{
    "transferId": "0xabc123",
    "direction": "inbound",
    "sourceDomain": 6,
    "destinationDomain": 27,
    "sourceTxHash": "0xabc123",
    "settlementTxHash": "def456",
    "amount": "10000000",
    "recipient": "GDESTINATIONACCOUNT",
    "hook": { "raw": "0x" },
    "settledAt": "2026-12-22T10:00:00.000Z"
  }'
# {"accepted":true}

anchor-cctp-relay deliveries
anchor-cctp-relay deliveries --status dead
anchor-cctp-relay redeliver <id>
```

The example config sends to `https://hooks.anchor.example/cctp`; change the route `url` and `allowedHosts` to your receiver. For a local receiver set `"allowInsecureLocalhost": true` and use `http://127.0.0.1:<port>/...` (development only). The `/ingest` body must match `schemas/settled-transfer.v1.json`.

## Quick start: the library

```js
import { createServer } from 'node:http';
import { createEventEmitter } from '@anchor-cctp/core-sdk';
import { createRelay, ingestReceiveResult, verifyWebhookSignature, watchCore } from '@anchor-cctp/relay';

const secret = 'whsec_' + Buffer.from('a-demo-key-of-at-least-16-bytes').toString('base64');

// A receiver: verify the signature against the raw body, then dedupe on webhook-id.
const receiver = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const headers = new Headers(req.headers);
    const ok = verifyWebhookSignature(headers, body, secret);
    console.log('receiver:', ok ? 'signature ok' : 'signature REJECTED', headers.get('webhook-id')?.slice(0, 12), JSON.parse(body).data.amount);
    res.writeHead(ok ? 200 : 401).end();
  });
});
await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${receiver.address().port}/cctp`;

const relay = createRelay({ routes: [{ id: 'demo', url, secret }] });

// 1. After a receive(): hand the settled result to the relay.
await ingestReceiveResult(relay, {
  sourceDomain: 6,
  burnTxHash: '0xaaa111',
  recipient: 'GDESTINATIONACCOUNT',
  // a real ReceiveResult has more fields; only these are read
  result: { settled: true, txHash: 'mint-tx-1', amount: 10000000n, dust: 0n, hook: { raw: '0x' } },
});

// 2. Or relay every onSettled event of a core emitter.
const emitter = createEventEmitter();
const stop = watchCore(emitter, relay);
emitter.emit('onSettled', {
  amount: 25000000n, dust: 0n, txHash: 'mint-tx-2',
  sourceDomain: 6, burnTxHash: '0xbbb222', destinationAddress: 'GDESTINATIONACCOUNT',
});
await new Promise((r) => setTimeout(r, 200)); // watchCore ingests in the background
stop();

console.log(relay.deliveries.list().map((d) => `${d.transferId} ${d.status} attempts=${d.attempts}`));
receiver.close();
receiver.closeAllConnections(); // drop the keep-alive connection so the process can exit
