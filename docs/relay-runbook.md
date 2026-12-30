# Relay operator runbook

For the operator of `@anchor-cctp/relay`: install it, configure it, host it, and handle incidents.

The relay is notify-only. It holds no signing keys and moves no funds. When a CCTP transfer settles, it POSTs a signed webhook to your systems and, optionally, tells Anchor Platform that a SEP-6/24 deposit is funded. Everything below describes what the code in `packages/relay` does today.

## 1. Install

Requires Node 20.19 or newer (the repository's `engines.node` is `>=20.19`; the relay package declares none of its own).

```bash
npm install -g @anchor-cctp/relay      # or: npx @anchor-cctp/relay --help
anchor-cctp-relay --help
```

The package is not yet published to npm. Until it is, build it from a clone of the repository:

```bash
git clone https://github.com/Elmanda1/anchorcctp-sdk.git
cd anchorcctp-sdk
npm ci
npm run build:relay
node packages/relay/dist/bin.js --help      # same as anchor-cctp-relay
```

Commands:

```text
anchor-cctp-relay start --config <path>
anchor-cctp-relay deliveries [--status pending|retrying|delivered|dead] [--url http://127.0.0.1:8787]
anchor-cctp-relay redeliver <id> [--url http://127.0.0.1:8787]
```

`deliveries` and `redeliver` read the bearer token from `RELAY_API_TOKEN`. stdout carries JSON only; messages for people go to stderr. Exit codes: 0 ok, 1 runtime error, 2 usage error. A failure prints `{"error":{"code","message","hint"}}` on stdout.

## 2. Config

`start` reads one JSON file. Start from `packages/relay/relay.example.json`:

```json
{
  "allowedHosts": ["hooks.anchor.example"],
  "routes": [
    { "id": "anchor-main", "url": "https://hooks.anchor.example/cctp", "secretEnv": "ANCHOR_WH_SECRET" }
  ],
  "server": { "host": "127.0.0.1", "port": 8787, "tokenEnv": "RELAY_API_TOKEN" },
  "log": { "path": "./relay-data/deliveries.jsonl" }
}
```

Unknown fields are rejected. The first invalid field stops startup with `config_invalid` and names the field. Secret values never appear in error messages.

| Field | Rule |
|---|---|
| `allowedHosts` | Required array of non-empty host names, lowercased on load. A route or sep URL on `https` must have a hostname in this list, by exact match (no wildcards, port ignored). |
| `allowInsecureLocalhost` | Optional boolean, default `false`. Development only. When `true`, `http://localhost` and `http://127.0.0.1` URLs are accepted. Any other `http` URL is always rejected. |
| `routes` | Required array (may be empty). Each route is a webhook destination. |
| `routes[].id` | Matches `[a-z0-9-]{1,32}`. Unique. Not `sep` (reserved when a `sep` block exists). |
| `routes[].url` | Absolute `https` URL on an allowed host, no embedded `user:password@`. |
| `routes[].secretEnv` | The NAME of an environment variable (`[A-Za-z_][A-Za-z0-9_]*`), not the secret. The variable must be set and start with `whsec_` followed by something. |
| `sep` | Optional. Settles Anchor Platform deposits. See below. |
| `sep.adapter` | `anchor-platform` or `callback`. |
| `sep.url` | Same URL rules as a route. |
| `sep.authType` | `anchor-platform` only. `api_key` (sent as `X-Api-Key`) or `jwt` (sent as `Authorization: Bearer`). Must match Anchor Platform's `PLATFORM_API_AUTH_TYPE`. |
| `sep.authEnv` | `anchor-platform` only. NAME of the env var holding the Platform API key or JWT. Must be set. |
| `sep.usdcIssuer` | `anchor-platform` only. The `G...` address (56 characters, `^G[A-Z2-7]{55}$`) that issues the USDC your anchor pays out. |
| `sep.secretEnv` | `callback` only. NAME of an env var holding a `whsec_` secret. The callback receives the same signed webhook as a route. |
| `server.host` | Optional string, default `127.0.0.1`. |
| `server.port` | Optional integer 1 to 65535, default `8787`. |
| `server.tokenEnv` | Required. NAME of the env var holding the API bearer token, at least 32 characters. |
| `log.path` | Required non-empty string. The delivery log file; its directory is created if missing. |

An `anchor-platform` block looks like this:

```json
"sep": {
  "adapter": "anchor-platform",
  "url": "https://platform.anchor.example/rpc",
  "authType": "api_key",
  "authEnv": "AP_PLATFORM_KEY",
  "usdcIssuer": "G...56 characters..."
}
```

Add the Platform API host to `allowedHosts` too.

## 3. Secrets

The config file names environment variables. It never holds a secret value, so it is safe to keep in version control. The values live in the environment of the relay process.

| Variable | Format | How to make one |
|---|---|---|
| Webhook secret (`routes[].secretEnv`, `sep.secretEnv`) | `whsec_` + base64 | `node -e "console.log('whsec_'+require('crypto').randomBytes(24).toString('base64'))"` |
| API bearer token (`server.tokenEnv`) | at least 32 characters | `openssl rand -hex 32` |
| Anchor Platform key or JWT (`sep.authEnv`) | whatever Anchor Platform issues | from your Anchor Platform deployment |

The HMAC key is the base64-decoded part after `whsec_`. Give the receiver the same `whsec_` string over a secure channel.

Rules:

- Put values in `/etc/anchor-cctp-relay/env` (mode `0600`, owned by the relay user), not in the config file, shell history, tickets or chat.
- Never commit an env file or paste a secret into a log.
- One secret per route. Do not reuse the token as a webhook secret.
- The delivery log files hold no headers, URLs or secrets. They do hold transfer payloads (recipient, amount, hook data), so give them the same file permissions as any financial record. The relay creates them with mode `0600`. Files that already exist keep their mode: if your log is from an older build, run `chmod 600` on the three files.

## 4. Rotating secrets

What the code supports, and what it does not:

- The relay signs each webhook with exactly one secret per route. It cannot send two signatures and cannot hold two secrets for one route.
- The receiver can accept an overlap. `verifyWebhookSignature(headers, body, secret)` checks one secret, but you can call it with the new secret and then the old one. It also accepts a `webhook-signature` header carrying several space-separated `v1,...` signatures, if some other sender produces them; this relay does not.
- Each attempt is signed afresh, with a new timestamp, using the secret loaded when the relay started.

### Rotating a webhook secret (`routes[].secretEnv`, `sep.secretEnv`)

1. Generate a new `whsec_` secret (section 3).
2. On the receiver, accept both: `verifyWebhookSignature(h, body, newSecret) || verifyWebhookSignature(h, body, oldSecret)`. Deploy that.
3. Set the new value in `/etc/anchor-cctp-relay/env` and restart the relay: `sudo systemctl restart anchor-cctp-relay`. Pending and retrying deliveries resume after the restart and are signed with the new secret.
4. Watch `anchor-cctp-relay deliveries --status dead`. After deliveries verify against the new secret, remove the old secret from the receiver.

Without step 2 there is a gap: any request signed with the new secret fails on a receiver that only knows the old one, and a 401 or 403 from the receiver is a final failure (section 6) that dead-letters the delivery. Redeliver those afterwards (section 7).

### Rotating the bearer token or the Anchor Platform key

There is no overlap window. Set the new value in the env file and restart the relay. For the bearer token, also update `RELAY_API_TOKEN` wherever you run `anchor-cctp-relay deliveries` or `redeliver`, and any ingest client. A relay restart drops open `/deliveries/stream` connections; clients must reconnect.

## 5. Hosting on a DomaiNesia VPS behind Caddy

Target: `https://relay.anchorcctp.dev` served by Caddy, with the relay bound to loopback only. These are the steps this runbook recommends; none are enforced by the code.

### User, files, env

```bash
sudo useradd --system --home /var/lib/anchor-cctp-relay --create-home --shell /usr/sbin/nologin relay
sudo mkdir -p /etc/anchor-cctp-relay /var/lib/anchor-cctp-relay/data
sudo cp relay.json /etc/anchor-cctp-relay/relay.json          # server.host 127.0.0.1, server.port 8787
sudo chown -R relay:relay /var/lib/anchor-cctp-relay
```

In `relay.json`, set `"log": { "path": "/var/lib/anchor-cctp-relay/data/deliveries.jsonl" }` so the log sits on the persistent disk.

`/etc/anchor-cctp-relay/env`:

```text
ANCHOR_WH_SECRET=whsec_...
RELAY_API_TOKEN=...at least 32 characters...
```

```bash
sudo chown root:relay /etc/anchor-cctp-relay/env
sudo chmod 0600 /etc/anchor-cctp-relay/env
```

systemd reads `EnvironmentFile` as root, so `0600 root:root` also works. Keep it unreadable by other users.

### systemd unit

`/etc/systemd/system/anchor-cctp-relay.service`:

```ini
[Unit]
Description=AnchorCCTP relay
After=network-online.target
Wants=network-online.target

[Service]
User=relay
Group=relay
EnvironmentFile=/etc/anchor-cctp-relay/env
ExecStart=/usr/bin/anchor-cctp-relay start --config /etc/anchor-cctp-relay/relay.json
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/anchor-cctp-relay
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Adjust `ExecStart` to where `anchor-cctp-relay` is installed (`which anchor-cctp-relay`), or to `/usr/bin/node /opt/anchorcctp-sdk/packages/relay/dist/bin.js start --config ...` when running from a repository build.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now anchor-cctp-relay
journalctl -u anchor-cctp-relay -f        # structured JSON log lines on stderr
```

A config error exits non-zero with `config_invalid`, and `Restart=on-failure` would loop on it. Check `journalctl` after every config change. On startup the relay prints `{"listening":"http://127.0.0.1:8787"}` on stdout.

### Caddy

`/etc/caddy/Caddyfile`:

```caddyfile
relay.anchorcctp.dev {
    reverse_proxy 127.0.0.1:8787 {
        flush_interval -1
    }
}
```

`flush_interval -1` turns off response buffering. Without it, Server-Sent Events from `GET /deliveries/stream` stall behind the proxy. Caddy obtains and renews the certificate itself; the DNS A record for `relay.anchorcctp.dev` must point at the VPS first.

### Firewall

Open only 22, 80 and 443. Port 8787 stays closed because the relay listens on `127.0.0.1`.

```bash
sudo ufw default deny incoming
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Every route except `GET /health` needs the bearer token, but the proxy still exposes `/ingest` and `/deliveries` to the internet. If you do not call them from outside, restrict them in Caddy (for example `@private not remote_ip ...` with `respond 403`).

### Backups

The delivery log is three append-only files, written next to `log.path`:

| File | Holds |
|---|---|
| `<path>` (for example `deliveries.jsonl`) | One line per delivery state change. |
| `<path>.transfers` | The transfer payload per delivery, needed to resume retries after a restart. |
| `<path>.claims` | Which transfer claimed which Anchor Platform transaction. Losing it removes the one-claim-per-transaction protection (section 8). |

Back up all three together, for example a nightly `rsync` or `cp` of `/var/lib/anchor-cctp-relay/data/` to storage off the VPS. Copy while the relay runs: files only ever grow by appended lines, and a torn last line is tolerated on load (the relay logs `skipped an unreadable delivery log line` and carries on). To restore, stop the relay, put the files back, start it.

## 6. Delivery lifecycle and statuses

Every settled transfer produces one delivery per webhook route, plus one for the `sep` route when it applies. A delivery id is `sha256("<transferId>:<routeId>")` in hex, so the same transfer is never delivered twice to the same route, even across restarts or from two sources.

| Status | Meaning |
|---|---|
| `pending` | Recorded, first attempt not finished yet. A redeliver also resets to `pending` with `attempts: 0`. |
| `retrying` | An attempt failed and another is scheduled at `nextAttemptAt`. |
| `delivered` | The receiver answered 2xx. Final. |
| `dead` | Gave up. Final until you redeliver it. |

Each log entry has `id`, `transferId`, `routeId`, `status`, `attempts`, `at`, and when present `statusCode`, `error` (a short class such as `non-2xx response`, `TimeoutError`, `redirect not followed`) and `nextAttemptAt`.

Rules in `src/retry.ts`:

- 8 attempts in total, then `dead`.
- Each attempt times out after 10 seconds. Redirects are not followed; any 3xx is a failure.
- Retried: network errors, timeouts, 5xx, 408 and 429. Final at once: every other 4xx (400, 401, 403, 404, 410 and so on) and every 3xx.
- Backoff: the ceiling for the wait after attempt `n` is `min(300 s, 1 s * 2^(n-1))`, and the actual wait is a random value between half the ceiling and the ceiling. After 7 waits that is roughly 1 to 2 minutes in total, so a receiver outage longer than about two minutes dead-letters the transfer. Do not assume hours of retries.
- A `Retry-After` header (seconds or an HTTP date) on a failed response replaces the computed wait, capped at 300 s.
- Retries survive a restart: on start the relay reloads `pending` and `retrying` deliveries and schedules them. A `dead` delivery stays dead.

Known limitation: the JSONL files are append-only and are never compacted or rotated by the relay. Each state change is one line of a few hundred bytes (an estimate, not a measured figure), and a delivery that fails fully writes up to 9 lines (pending plus 8 attempts). Size the disk for your volume, watch `du -sh /var/lib/anchor-cctp-relay/data`, and plan an offline archive: stop the relay, archive the three files, start fresh files. Starting fresh forgets delivery ids and Anchor Platform claims, so only do it for transfers you know are finished.

## 7. Redelivering dead letters

List them, then redeliver one at a time:

```bash
export RELAY_API_TOKEN=...            # the token the relay was started with
anchor-cctp-relay deliveries --status dead
anchor-cctp-relay redeliver <id>
```

`--url` defaults to `http://127.0.0.1:8787`; pass `--url https://relay.anchorcctp.dev` from another machine. Output is `{"deliveries":[...]}` for the list and `{"id":"<id>"}` for a redeliver.

The same with curl:

```bash
curl -s -H "Authorization: Bearer $RELAY_API_TOKEN" 'https://relay.anchorcctp.dev/deliveries?status=dead'
curl -s -X POST -H "Authorization: Bearer $RELAY_API_TOKEN" https://relay.anchorcctp.dev/deliveries/<id>/redeliver
```

| Answer | Meaning |
|---|---|
| `202 {"id":"..."}` | Accepted. The delivery is reset to `pending` with `attempts: 0` and tried again in the background. |
| `404 {"error":"not_found"}` | No delivery with that id. |
| `409 {"error":"not_dead","status":"..."}` | Only `dead` deliveries can be redelivered. |
| `401` | Wrong or missing bearer token. |
| `400 {"error":"invalid_status"}` | `?status=` is not one of `pending`, `delivered`, `retrying`, `dead`. |

Redeliver is asynchronous: 202 only means it was accepted, not that the receiver answered 2xx. Watch the outcome on the stream, or list again:

```bash
curl -N -H "Authorization: Bearer $RELAY_API_TOKEN" https://relay.anchorcctp.dev/deliveries/stream
```

Each state change arrives as `event: delivery` with the entry as JSON `data`. Comments (`: heartbeat`) keep the connection alive every 15 s. A redelivered delivery follows the full retry policy again, with a fresh budget of 8 attempts.

Before redelivering, fix the cause (receiver down, wrong secret, wrong URL in the config). Redelivering into the same fault only dead-letters it again. The receiver must tolerate a repeat: dedupe on `webhook-id` (section 9).

## 8. SEP and Anchor Platform

With a `sep` block of adapter `anchor-platform`, an inbound transfer whose hook carries an `anchorTransactionId` is also sent to Anchor Platform as `notify_onchain_funds_sent` (with `stellar_transaction_id` set to the mint transaction). Outbound transfers never go to Anchor Platform. The webhook routes still receive every settled transfer alongside it: the SEP call is an extra delivery, not a replacement.

`anchorTransactionId` comes from hookData, which whoever burned the USDC controls. The relay therefore never trusts it. Before notifying, it calls `get_transaction` on the Platform API and requires all of:

| Field | Required value |
|---|---|
| `kind` | `deposit` or `deposit-exchange` |
| `status` | `pending_anchor` or `pending_stellar` |
| `destination_account` | equals the transfer's recipient |
| `amount_out.amount` | equals the settled amount exactly (7-decimal) |
| `amount_out.asset` | `stellar:USDC:<sep.usdcIssuer>` |

It then records a claim, in `<path>.claims`, that this transfer is the one allowed to settle that Anchor Platform transaction. A second transfer naming the same `anchorTransactionId` is refused. The claim survives restarts.

A failed check dead-letters the delivery at once, with `error` set to `ap_binding_mismatch:<field>`, where `<field>` is `record`, `kind`, `status`, `destination_account`, `amount_out`, `asset`, or `anchorTransactionId` (the claim is held by another transfer). Only the field name is recorded.

Treat a mismatch as a possible attack. Someone may have burned USDC naming a deposit that is not theirs, for a different amount or recipient. Do not blindly redeliver:

1. Look up the Anchor Platform transaction and the burn (`sourceTxHash` in the delivery's transfer).
2. `status` can be benign: the deposit may not have reached `pending_anchor` yet. Redeliver once it has, if the burn is genuinely the user's.
3. A mismatch on `destination_account`, `amount_out`, `asset` or `anchorTransactionId` means the burn does not match the deposit it names. Do not redeliver; the funds are with the recipient on Stellar, so decide the remediation by hand.

A JSON-RPC error from Anchor Platform is final, except the internal error code `-32603`, which is retried like a network failure.

## 9. Receiver verification

Each webhook is a `POST` with `content-type: application/json` and these headers:

| Header | Value |
|---|---|
| `webhook-id` | The delivery id. The same for every attempt and every redeliver. |
| `webhook-timestamp` | Unix seconds when this attempt was signed. |
| `webhook-signature` | `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`. |

The body is `{"type":"cctp.transfer.settled","version":1,"id":"<delivery id>","data":{...}}`. The `data` schema is `packages/relay/schemas/settled-transfer.v1.json`.

Verify against the exact raw body string. Parsing and re-serialising it changes the bytes and breaks the signature. `verifyWebhookSignature(headers: Headers, body: string, secret: string, toleranceSec = 300)` returns `false` for a missing header, a timestamp more than `toleranceSec` seconds from now (either direction), or no matching signature. It compares in constant time.

```js
// receiver.mjs: node receiver.mjs
import { createServer } from 'node:http';
import { verifyWebhookSignature } from '@anchor-cctp/relay';

const secret = process.env.ANCHOR_WH_SECRET; // the same whsec_ value the relay uses
const seen = new Set(); // use a database or Redis in production

createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8'); // raw body, before JSON.parse
    const headers = new Headers(req.headers); // Node lowercases header names
    if (!verifyWebhookSignature(headers, body, secret)) {
      res.writeHead(401).end();
      return;
    }
    const id = headers.get('webhook-id');
    if (!seen.has(id)) {
      seen.add(id); // dedupe on webhook-id
      const event = JSON.parse(body);
      console.log('settled', event.data.transferId, event.data.amount);
    }
    res.writeHead(200).end(); // answer 2xx for a duplicate too
  });
}).listen(8080);
```

Notes:

- Answer 2xx quickly; the relay waits 10 s per attempt.
- Answer 2xx for a duplicate. Returning an error for a repeat only makes the relay retry or dead-letter it.
- A 4xx from the receiver (other than 408 and 429) is final: the relay does not retry it. Use 5xx for a transient fault you want retried.
- Dedupe by `webhook-id`. Delivery is at least once: a crash after the receiver acted but before it answered, or a manual redeliver, repeats the same id.
- Keep the clocks on both hosts synced (NTP). The default tolerance is 300 s.

## 10. Ingest sources

The relay does not watch any chain by itself. Transfers reach it through one of these:

- `POST /ingest` with a bearer token and `content-type: application/json`. The body is one transfer matching `settled-transfer.v1.json`, at most 64 KiB. Answers: `202 {"accepted":true}` (the first attempt has been made by then), `400 invalid_json`, `400 invalid_transfer` with the offending `field`, `413 payload_too_large`, `415 unsupported_media_type`. An id already seen is skipped silently, so re-posting a transfer never sends it twice.
- In-process, with the library: `ingestReceiveResult(relay, { sourceDomain, burnTxHash, recipient, result })` after a `receive()`, `ingestSendResult(relay, { result, recipient })` after a `send()` that reached `minted`, and `watchCore(emitter, relay)` which relays each core `onSettled` event. See `packages/relay/README.md`.
- The forwarder source, `createForwarderSource`, polls Soroban RPC for `mint_and_forward` events. The event does not say which burn it settled, so you must supply `resolveTransfer(event)` that maps it to the burn tx hash, source domain and hook. There is no built-in resolver. That is a known gap: until you write one, this source relays nothing, and the `anchor-cctp-relay` binary does not start it.

The `anchor-cctp-relay start` command runs only the delivery engine and the HTTP API. To feed it without writing code, call `/ingest` from your own settlement service.

## 11. Incident checklist

**The relay is down.**
`systemctl status anchor-cctp-relay`, then `journalctl -u anchor-cctp-relay -n 100`. A `config_invalid` or `listen_failed` line names the cause. After it is back, pending and retrying deliveries resume on their own. Transfers that settled while it was down were not delivered: re-ingest them (section 10).

**Many dead letters.**
`anchor-cctp-relay deliveries --status dead`: group by `routeId`, `statusCode` and `error`. A 401/403/404 from one route means a wrong secret, URL or receiver config. A burst of timeouts or 5xx means the receiver was down for more than about two minutes. Fix the cause, then redeliver (section 7).

**Signature failures at the receiver.**
Check that the receiver verifies the raw body, uses the right `whsec_` value (it must match the env var of that route), and that its clock is within 300 s. After a rotation, confirm the receiver accepted the new secret (section 4).

**A secret may have leaked.**
Rotate it now (section 4): a webhook secret lets anyone forge settlement notices to your receiver. For the bearer token, set a new one and restart; whoever held it could ingest transfers and read the delivery list. For the Anchor Platform key, rotate it in Anchor Platform too. Review the receiver's and Anchor Platform's records for unexpected entries.

**`ap_binding_mismatch` dead letters.**
See section 8. Treat as a possible attack; investigate before redelivering.

**Disk full.**
The relay appends to the log files synchronously, so when a write fails, `/ingest` answers 500 and deliveries cannot record their state. A result that cannot be written is kept in memory and only the write is retried every 60 s; the webhook is not sent again. Restarting while a result is still unwritten may send it once more. Free space by archiving old JSONL files only when you accept losing delivery history and claims (section 6), or grow the disk. Then restart and check for lines the relay skipped.

**Clock skew.**
The relay stamps each attempt with its own clock. A receiver whose clock differs by more than the tolerance (300 s by default) rejects every webhook with a signature failure. Sync both hosts with NTP (`timedatectl status`). Failed deliveries retry and are re-signed with a fresh timestamp each time, so once the clock is right new attempts pass.

## 12. Monitoring

- Liveness: `GET /health` returns `200 {"ok":true}` without a token. Point your uptime probe at `https://relay.anchorcctp.dev/health` and at `http://127.0.0.1:8787/health` from the VPS. It proves the process is up, not that deliveries succeed.
- Dead letters: poll `GET /deliveries?status=dead` with the token and alert when the count is above zero. For example:

```bash
curl -s -H "Authorization: Bearer $RELAY_API_TOKEN" 'http://127.0.0.1:8787/deliveries?status=dead' \
  | node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const n=JSON.parse(s).deliveries.length;console.log(n);process.exit(n>0?1:0)})"
```

- Stuck retries: alert when an entry stays `retrying` or `pending` for longer than a few minutes. With the retry policy of section 6 it should be `delivered` or `dead` within about two minutes, unless the receiver sends large `Retry-After` values.
- Logs: the relay logs to stderr as JSON lines. `webhook delivery dead-lettered` is logged at warn level with `routeId`, `deliveryId`, `statusCode` and `error`, and never with a secret, header or payload. Ship the journal to your log system and alert on that message.
- Disk: alert on the free space of the volume that holds the log files.
