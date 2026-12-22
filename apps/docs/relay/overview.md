# Relay overview

For anchor engineers: get a signed webhook when a CCTP transfer settles, instead of polling.

`@anchor-cctp/relay` is a notify-only service. It takes a settled transfer, POSTs it to the webhook URLs you configure, retries failures, and keeps a delivery log. For SEP-6/24 deposits it can also tell Anchor Platform that the deposit is funded. It holds no keys and signs no Stellar transactions.

The package is not yet published to npm. Until it is, build it from the repository with `npm run build:relay`.

## How a transfer reaches it

| Source | How |
|---|---|
| Inbound `receive()` | `ingestReceiveResult(relay, { sourceDomain, burnTxHash, recipient, result })` |
| Core events | `watchCore(emitter, relay)` relays each `onSettled`, which now carries `burnTxHash` and the decoded `hook`. See [Events and errors](../core/events-errors). |
| Outbound `send()` | `ingestSendResult(relay, { result, recipient })` once the result is `minted`. See [Outbound send](../core/send). |
| Any service | `POST /ingest` with the bearer token. |

## Run it

```bash
export ANCHOR_WH_SECRET="whsec_$(openssl rand -base64 32)"
export RELAY_API_TOKEN="$(openssl rand -hex 32)"
anchor-cctp-relay start --config ./relay.json
```

The config names environment variables for secrets and never holds a secret value. The full field list and a library example are in the package README in the repository (`packages/relay/README.md`).

## Where next

- [Webhooks](./webhooks): payload, headers, signature check, retries.
- [SEP and Anchor Platform](./sep): the deposit trigger and its binding check.
- [Operating the relay](./operating): hosting, rotation, dead letters.
