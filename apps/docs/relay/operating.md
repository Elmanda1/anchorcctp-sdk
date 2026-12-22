# Operating the relay

For operators: the short version. The full runbook is `docs/relay-runbook.md` in the [repository](https://github.com/Elmanda1/anchorcctp-sdk/blob/main/docs/relay-runbook.md).

- Host it on `127.0.0.1:8787` behind a TLS proxy such as Caddy. Turn off response buffering (`flush_interval -1`) so the `/deliveries/stream` event stream works.
- Keep secrets in a `0600` environment file. The config names variables only. A webhook secret is `whsec_` plus base64; the bearer token is at least 32 characters.
- Back up the three log files together: the file at `log.path`, `<path>.transfers` and `<path>.claims`. They are append-only and never compacted.
- Check `GET /health` for liveness. Alert when `GET /deliveries?status=dead` is not empty.

## Dead letters

```bash
anchor-cctp-relay deliveries --status dead
anchor-cctp-relay redeliver <id>
```

`redeliver` answers 202 (accepted, runs in the background), 404 (unknown id) or 409 (not dead). Watch the result on `GET /deliveries/stream`. Fix the cause first, and never blindly redeliver an `ap_binding_mismatch` entry.

## Rotating a webhook secret

The relay signs with one secret per route. Make the receiver accept both secrets, set the new value and restart the relay, then drop the old secret from the receiver.

Back to [Relay overview](./overview) or [Webhooks](./webhooks).
