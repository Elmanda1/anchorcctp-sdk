# @anchor-cctp/cli

> Terminal command suite for Stellar anchor CCTP integration.

## Installation

```bash
npm install -g @anchor-cctp/cli
# or run with npx
npx @anchor-cctp/cli --help
```

---

## Output Conventions

- **`stdout`**: Clean, machine-readable JSON (or NDJSON for streaming).
- **`stderr`**: Human diagnostics, progress logs, spinners, and debug info.
- **Exit Codes**: `0` on success, non-zero (`1`) on error.
- **Errors**: Structured JSON error object with `error`, `code`, and actionable `remediation` message.
- **Help**: `anchor-cctp --help` and `anchor-cctp <command> --help` (or `-h`) print usage to stderr and exit `0`, with no side effects.
- **Version**: `anchor-cctp --version` (or `-v`) prints `{ "version": "x.y.z" }` on stdout and exits `0`.
- **Argument errors** (exit `1`, JSON on stdout): `UNKNOWN_COMMAND`, `UNKNOWN_OPTION`, `MISSING_OPTION_VALUE` (a value flag with no value), `UNEXPECTED_ARGUMENT` (extra positional). A repeated flag uses its last value. `INVALID_ARGUMENT` (`listen`) and `INVALID_OPTION_VALUE` (`verify`) mean a count or interval flag was not a positive integer. `--limit`, `--rate-limit`, `--max-retries` and `--poll-interval` reject `0`, negatives, decimals and text. A non-integer `--domain` or `--source-domain` returns `INVALID_DOMAIN` echoing the value. `INTERNAL_ERROR` is emitted for unexpected failures (a bug; please report it).

---

## Commands

### 1. `anchor-cctp domains`

Lists all 30 supported CCTP domain IDs and chain mappings.

```bash
anchor-cctp domains
```

#### Output (stdout JSON)
```json
[
  {
    "domainId": 0,
    "chain": "ethereum",
    "name": "Ethereum",
    "networkType": "EVM"
  },
  {
    "domainId": 1,
    "chain": "avalanche",
    "name": "Avalanche",
    "networkType": "EVM"
  },
  {
    "domainId": 6,
    "chain": "base",
    "name": "Base",
    "networkType": "EVM"
  },
  {
    "domainId": 27,
    "chain": "stellar",
    "name": "Stellar",
    "networkType": "Stellar"
  }
]
```

---

### 2. `anchor-cctp init`

Generates standard `stellar.toml` CCTP configuration block for anchor operators.

```bash
anchor-cctp init --domain 27 --usdc-issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --output ./stellar.toml
```

#### Options
| Flag | Description | Default |
|---|---|---|
| `--domain` | Stellar CCTP Domain ID | `27` |
| `--usdc-issuer` | Circle Stellar USDC Issuer Public Key | from `--forwarder`, else testnet `GBBD47...` |
| `--forwarder` | Soroban Forwarder Contract ID | from `--usdc-issuer`, else testnet `CA66Q2...` |
| `--dust-collector`| Dust Sink Account Address | none |
| `--output` | Destination TOML file path | `./stellar.toml` |

Addresses are checked with the StrKey checksum before anything is written: `--usdc-issuer` and `--dust-collector` must be `G...` accounts and `--forwarder` a `C...` contract, otherwise `INVALID_CONFIG`.

Circle's testnet and mainnet addresses are matched by network:

- Neither flag: testnet issuer and forwarder.
- One of Circle's issuers or forwarders: the other value comes from the same network.
- Issuer and forwarder from different networks: refused with `INVALID_CONFIG`.
- Custom issuer without `--forwarder`: refused with `INVALID_CONFIG`.
- Custom forwarder without `--usdc-issuer`: testnet issuer, with a `[WARN]` on stderr.
- Both set and either one custom: used as given.
- One of Circle's issuers with a forwarder that is not Circle's: written, with a `[WARN]` on stderr naming the expected forwarder.
- `--domain` other than `27` (Stellar's CCTP domain): written, with a `[WARN]` on stderr.

Mainnet (writes the mainnet forwarder):

```bash
anchor-cctp init --usdc-issuer GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN --output ./stellar.toml
```

#### Output (stdout JSON)
```json
{
  "success": true,
  "configBlock": "[[CURRENCIES]]\ncode = \"USDC\"...",
  "writtenPath": "./stellar.toml"
}
```

---

### 3. `anchor-cctp verify <txHash>`

Checks the burn-to-mint Iris attestation status for a source chain transaction hash.

```bash
anchor-cctp verify 0x3a4b... --source-domain 0
# Solana burn (base58 signature, case-sensitive)
anchor-cctp verify 3SX8qWb1...kbg --source-domain 5
```

The hash is validated for the source domain's network (EVM `0x` + 64 hex, Solana/Sui base58). A malformed hash prints `INVALID_HASH` JSON on stdout with the expected format as `remediation` (human line on stderr) and exits `1`.

#### Options
| Flag | Description | Default |
|---|---|---|
| `<txHash>` / `--tx-hash` | Source chain burn transaction hash | *(Required)* |
| `--source-domain` | Source CCTP domain ID | `0` |
| `--base-url` | Circle Iris Attestation API URL | `https://iris-api.circle.com` |
| `--max-retries` | Maximum polling attempts | `30` |
| `--poll-interval` | Initial poll interval in milliseconds | `1000` |

#### Output (stdout JSON)
```json
{
  "txHash": "0x3a4b...",
  "attested": true,
  "status": "complete",
  "sourceDomain": 0,
  "destinationDomain": 27,
  "attestation": "0x...",
  "message": "0x...",
  "finality": { "requested": 2000, "executed": 2000, "mode": "standard" },
  "fee": { "max": "0", "executed": "0" },
  "hook": { "forwardRecipient": "G...", "unknownEntries": [], "raw": "0x..." },
  "delayReason": null
}
```

`destinationDomain`, `finality`, `fee` and `hook` are decoded from the attested CCTP message (`mode` is `fast` when executed finality is 1000 or below). `fee` values are decimal strings. All four are `null` if the message is not a canonical CCTP v2 frame. `hook` has the same shape as `hook decode`.

---

### 4. `anchor-cctp listen <address>`

Streams real-time inbound CCTP transfers targeting a Stellar address as newline-delimited JSON (NDJSON).

```bash
anchor-cctp listen GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --limit 10
```

#### Options
| Flag | Description | Default |
|---|---|---|
| `<address>` / `--address` | Stellar destination public key (G...) | *(Required)* |
| `--limit` | Exit stream after receiving N events | `Infinity` |
| `--rate-limit` | Maximum events emitted per second | `5` |
| `--simulate` | Emit simulated test transfer lifecycle | `false` |

#### Output (stdout NDJSON)
```json
{"event":"inbound_burn_detected","sourceChain":"Ethereum","sourceDomain":0,"amount":"100.000000","status":"attesting","timestamp":"2026-08-25T02:00:00.000Z"}
{"event":"settled","sourceChain":"Ethereum","destination":"GBBD47...","amount":"100.0000000","dust":"0","txHash":"0x8f1e...","timestamp":"2026-08-25T02:00:05.000Z"}
```

---

### 5. `anchor-cctp hook <encode|decode>`

Build or inspect CCTP hookData carrying AnchorCCTP metadata.

```bash
anchor-cctp hook encode --forward-recipient G... --memo hi --route-id demo
anchor-cctp hook decode 0x414354500103000464656d6f
```

`encode` options: `--forward-recipient`, one of `--memo` / `--memo-id` / `--memo-hash`, `--anchor-tx-id`, `--route-id`, `--opaque`. Prints `{ "hookData": "0x..." }`. `decode` prints `forwardRecipient`, `metadata` (memo ids as decimal strings, hashes and opaque as 0x hex), `unknownEntries` and `raw`.

---

### 6. `anchor-cctp send`

Burns USDC on Stellar through core `send()`, waits for the Iris attestation and, with `--mint`, mints on an EVM destination.

```bash
export ANCHOR_CCTP_SENDER_SECRET=S...        # Stellar secret seed (env only)
export ANCHOR_CCTP_EVM_MINTER_KEY=0x...      # EVM key, only needed with --mint
anchor-cctp send --amount 1 --to-domain 6 \
  --recipient 0x000000000000000000000000000000000000dEaD \
  --idempotency-key invoice-42 --max-fee 0.01 --dry-run   # plan only, submits nothing
anchor-cctp send --amount 1 --to-domain 6 --recipient 0x... --idempotency-key invoice-42 \
  --mint --rpc-url https://sepolia.base.org
```

Keys are read only from the environment. Passing a secret as a flag (`--secret`, `--private-key`, ... or any Stellar seed value) is refused with `SECRET_FLAG_REFUSED`. Reuse the same `--idempotency-key` to resume an interrupted transfer. Without `--max-fee` the fee is quoted at send time and retries with the same key resume; if Iris moves the quote between attempts the signer refuses (`UNEXPECTED_TRANSACTION`) and a retry with the same key resumes. With `--max-fee` the value is fixed for that key.

#### Options
| Flag | Description | Default |
|---|---|---|
| `--amount <usdc>` | Decimal USDC, up to 7 decimals (required) | |
| `--to-domain <int>` | Destination CCTP domain (required) | |
| `--recipient <addr>` | Destination address (required) | |
| `--idempotency-key <str>` | Unique non-empty key (required) | |
| `--network testnet\|mainnet` | Stellar network | `testnet` |
| `--max-fee <usdc>` | Max CCTP fee (6 decimals); without it the fee is quoted at send time and retries with the same key resume; with it the value is fixed for that key | |
| `--fee-buffer-bps <n>` | Extra bps added to the quoted fee | `1` |
| `--max-xlm-fee <xlm>` | Refuse to sign a transaction whose fee exceeds this many XLM (decimal, 7 places). Errors with `UNEXPECTED_TRANSACTION` if the RPC returns a different transaction | `10` |
| `--memo`, `--anchor-tx-id`, `--route-id` | Hook metadata | |
| `--mint` | Mint on the EVM destination (needs `--rpc-url` and `ANCHOR_CCTP_EVM_MINTER_KEY`) | |
| `--rpc-url <url>` | EVM RPC URL | |
| `--soroban-rpc-url <url>` | Soroban RPC (mainnet: flag or `SOROBAN_RPC_URL`) | testnet public RPC |
| `--base-url <url>` | Iris base URL (https, or localhost) | sandbox on testnet |
| `--store <path>` | Outbound idempotency store | `.anchor-cctp/outbound.json` |
| `--dry-run` | Validate and print the plan; never submits | |

#### Output (stdout JSON)
The `SendResult` with every bigint as a decimal string (`idempotencyKey`, `status`, `burnTxHash`, `cctpAmount`, `dustStroops`, `maxFee`, `destinationDomain`, and `message`, `attestation`, `mintTxHash` when available). Errors: `SECRET_FLAG_REFUSED`, `MISSING_SENDER_SECRET`, `INVALID_SENDER_SECRET`, `MISSING_EVM_MINTER_KEY`, `MISSING_RPC_URL`, `MISSING_SOROBAN_RPC_URL`, `INVALID_AMOUNT`, `INVALID_OPTION_VALUE`, `UNEXPECTED_TRANSACTION`, `UNSUPPORTED_MINT_CHAIN`, `MINT_CHAIN_MISMATCH`, `MINT_NETWORK_MISMATCH` (the `--mint` RPC chain is unknown, not the `--to-domain` chain, or on the wrong `--network`; all raised before the burn), plus any core error code.

---

## ⚠️ Security & Non-Audit Disclaimer

> **Non-Audit Disclaimer (PRD §7.10):**
> This CLI is provided as-is for integration acceleration and has **not** undergone a third-party security audit. Review all signing paths and test thoroughly before handling substantial production value.

---

## License

MIT © Mother's Grace (Juen)
