# AnchorCCTP SDK — Full API Reference

Comprehensive reference documentation for `@anchor-cctp/core` and `@anchor-cctp/cli`.

---

## Table of Contents
1. [Core Engine (`createAnchorCCTP`)](#1-core-engine-createanchorcctp)
2. [Receive Lifecycle (`receive`)](#2-receive-lifecycle-receive)
3. [Domain Registry (`CCTP_DOMAINS`)](#3-domain-registry-cctp_domains)
4. [Decimal Arithmetic & Dust](#4-decimal-arithmetic--dust)
5. [Forwarder & Address Translation](#5-forwarder--address-translation)
6. [Trustline Management](#6-trustline-management)
7. [Replay Protection Store](#7-replay-protection-store)
8. [Circle Iris Attestation Client](#8-circle-iris-attestation-client)
9. [Lifecycle Events](#9-lifecycle-events)
10. [Error Classes & Codes](#10-error-classes--codes)
11. [CLI Commands](#11-cli-commands)
12. [Source Hashes, Hooks and Fast Transfers](#12-source-hashes-hooks-and-fast-transfers)

---

## 1. Core Engine (`createAnchorCCTP`)

Factory function that creates an instance of the AnchorCCTP client.

```ts
import { createAnchorCCTP, AnchorCCTP, AnchorCCTPConfig } from '@anchor-cctp/core';

const client: AnchorCCTP = createAnchorCCTP(config: AnchorCCTPConfig);
```

### `AnchorCCTPConfig` Interface
| Property | Type | Default | Description |
|---|---|---|---|
| `attestationBaseUrl` | `string` | `https://iris-api.circle.com` | Circle Iris Attestation API base endpoint. |
| `pollIntervalMs` | `number` | `2000` | Initial polling interval in milliseconds. |
| `maxRetries` | `number` | `60` | Max attempts before throwing `AttestationTimeoutError`. |
| `dustCollectorAddress`| `string` | Destination address | Stellar account designated to receive sub-stroop dust. |
| `signer` | `SignerCallback` | Simulated signer | Custom transaction signing callback `(xdr: string) => Promise<string>`. |
| `trustline` | `TrustlineConfig` | `{ allowCreation: false }` | Trustline auto-creation and reserve spend cap policy. |
| `replayStore` | `ReplayStore` | In-memory store | Custom persistence store for processed transaction hashes. |

---

## 2. Receive Lifecycle (`receive`)

Executes the atomic 4-step deposit workflow: attestation polling → cryptographic verification → trustline check/creation → forwarder mint → decimal scaling.

```ts
const result: ReceiveResult = await client.receive(params: ReceiveParams);
```

### `ReceiveParams`
| Property | Type | Required | Description |
|---|---|---|---|
| `sourceDomain` | `number` | Yes | CCTP source chain domain ID (e.g. `0` for Ethereum, `6` for Base). |
| `burnTxHash` | `string` | Yes | 32-byte hexadecimal source burn transaction hash (`0x...`). |
| `destinationAddress` | `string` | Yes | Destination Stellar public key (`G...`) or 20/32-byte EVM address. |
| `amount` | `bigint` | No (default `1000000n`) | USDC amount in source 6-decimal base units ($1 \text{ USDC} = 10^6$). |
| `allowTrustlineCreation`| `boolean` | No (default `false`) | Opt-in flag to automatically sponsor missing USDC trustlines. |
| `spendCapXlm` | `number` | No (default `2`) | Maximum XLM reserve sponsorship cap. |

### `ReceiveResult`
| Property | Type | Description |
|---|---|---|
| `amount` | `bigint` | Credited Stellar amount in 7-decimal Stroops ($10^{-7}$). |
| `dust` | `bigint` | Fraction of raw units swept to dust collector ($< 10^{-6}$). |
| `txHash` | `string` | Stellar mint transaction hash. |
| `settled` | `boolean` | `true` when transfer successfully completed. |

---

## 3. Domain Registry (`CCTP_DOMAINS`)

Official CCTP V2 Domain ID Mapping for 31 mainnet and testnet blockchains (as of 2026-11-08).

```ts
import { CCTP_DOMAINS, getDomainMeta, isSupportedDomain, DomainMeta } from '@anchor-cctp/core';

const meta: DomainMeta = getDomainMeta(6); // Base: { domainId: 6, chain: 'base', name: 'Base', networkType: 'EVM' }
const isValid: boolean = isSupportedDomain(27); // true
```

---

## 4. Decimal Arithmetic & Dust

Integer math scaling between 6-decimal external CCTP chains and 7-decimal Stellar stroops.

```ts
import { convert6to7, convert7to6, formatStellarUnits, parseStellarUnits } from '@anchor-cctp/core';

// 6 to 7 decimal scaling
const { stellarAmount, dust } = convert6to7(100_000_000n); // 100 USDC -> 1_000_000_000n stroops, dust: 0n

// Format for display
const formatted: string = formatStellarUnits(1_000_000_000n); // "100.0000000"
```

---

## 5. Forwarder & Address Translation

Translates EVM hexadecimal addresses into Stellar StrKey Ed25519 addresses and submits delegated mint transactions.

```ts
import { translateToStellar, submitMint } from '@anchor-cctp/core';
import { Networks } from '@stellar/stellar-sdk';

const stellarAddr: string = translateToStellar('0x1234567890123456789012345678901234567890');
// Returns "GB..."

const { txHash } = await submitMint(
  {
    message,
    signature,
    sourceAccount: sponsor,              // funded G... sponsor
    sourceSequence: '123456789',         // or provide transport.getAccountSequence()
    forwarderContractId: 'CA66Q2...',    // required; no implicit network default
    networkPassphrase: Networks.TESTNET, // required; pass Networks.PUBLIC on mainnet
  },
  signer,  // (xdr) => Promise<signedXdr>; secrets stay in your KMS/wallet
  rpc,
);
```

---

## 6. Trustline Management

Validates and creates USDC trustlines with reserve spending cap validation.

```ts
import { ensureTrustline } from '@anchor-cctp/core';

await ensureTrustline({
  destination: 'GB...',
  allowCreation: true,
  spendCapXlm: 2
});
```

---

## 7. Replay Protection Store

Idempotency tracking ensuring no burn transaction hash is credited more than once.

```ts
import { ReplayStore, SettlementRecord } from '@anchor-cctp/core';

const store = new ReplayStore();
const processed: boolean = await store.isProcessed('0xburn_hash...');
```

---

## 8. Circle Iris Attestation Client

Polls the Circle Iris Attestation API with exponential backoff. Message and signature hex shape
is validated locally; the Soroban `MessageTransmitter` performs cryptographic verification
on-chain during `mint_and_forward`.

```ts
import { AttestationClient } from '@anchor-cctp/core';

const client = new AttestationClient({ maxRetries: 30, pollIntervalMs: 2000 });
const result = await client.pollAttestation('0xburn_hash...');
const wellFormed = client.isWellFormedAttestation(result.message, result.signature);
```

---

## 9. Lifecycle Events

Strongly typed lifecycle event system.

```ts
client.on('onReceiving', ({ burnTxHash, status, attempt, sourceDomain }) => { ... });
client.on('onSettled', ({ amount, dust, txHash, destinationAddress, timestamp }) => { ... });
client.on('onDustCollected', ({ amount, collector, burnTxHash }) => { ... });
client.on('onError', ({ error, burnTxHash }) => { ... });
client.on('onDegraded', ({ burnTxHash, sourceDomain, reason }) => { ... });
```

`onDegraded` is the spec's `transfer.degraded` event. It fires once per `receive()` when Iris reports `delayReason: 'insufficient_fee'`: a Fast burn whose `maxFee` was too low was downgraded to Standard. Polling continues within the existing deadline.

---

## 10. Error Classes & Codes

All errors inherit from `AnchorCCTPError` and include structured `code` and `remediation` fields.

| Error Class | Code | Remediation |
|---|---|---|
| `InvalidDomainError` | `INVALID_DOMAIN` | Provide a supported sourceDomain (e.g. 0 for Ethereum, 6 for Base, 27 for Stellar). |
| `InvalidAmountError` | `INVALID_AMOUNT` | Ensure the amount is a positive BigInt value (> 0n). |
| `AttestationTimeoutError` | `ATTESTATION_TIMEOUT` | Increase `maxRetries` or retry once the source chain burn transaction has finalized. |
| `TrustlineMissingError` | `TRUSTLINE_MISSING` | Pass allowTrustlineCreation: true or establish a USDC trustline on the destination account. |
| `MintFailedError` | `MINT_FAILED` | Verify forwarder contract deployment, destination account status, or retry mint transaction. |
| `TrustlineCreationError` | `TRUSTLINE_CREATION_FAILED` | Ensure destination account is funded with sufficient XLM to cover base reserves or increase spendCapXlm. |
| `ReplayTransferError` | `REPLAY_TRANSFER` | This burn transaction has already been processed and settled. Check existing settlement records. |
| `InvalidSourceTxHashError` | `INVALID_SOURCE_TX_HASH` | Pass the burn hash in its source chain's native form: `0x` + 64 hex for EVM, base58 for Solana and Sui, `0x` hex for Aptos and Starknet. |
| `HookDataError` | `INVALID_HOOK_DATA` | Check hookData limits: memo text up to 28 bytes, `anchorTransactionId` up to 64 bytes, `routeId` `[a-z0-9-]` up to 32, `opaque` up to 256 bytes, and a valid G/C/M forward recipient. |
| `FastTransferUnavailableError` | `FAST_TRANSFER_UNAVAILABLE` | Circle's Fast allowance could not be read or is too low. Lower the amount or request `'standard'`. The SDK never downgrades silently. |

---

## 11. CLI Commands

| Command | Description | Output |
|---|---|---|
| `anchor-cctp domains` | Lists 31 supported CCTP V2 domain IDs and chain names. | JSON array to `stdout` |
| `anchor-cctp init` | Generates standard `stellar.toml` CCTP block. | JSON config summary to `stdout` |
| `anchor-cctp verify <txHash>` | Queries and verifies Circle Iris attestation status. | JSON attestation status to `stdout` |
| `anchor-cctp listen <address>` | Streams inbound CCTP transfers for a Stellar address. | NDJSON event stream to `stdout` |

---

## 12. Source Hashes, Hooks and Fast Transfers

### `normalizeSourceTxHash(sourceDomain, hash)`

Returns the canonical burn hash for a source domain. Throws `InvalidDomainError` or `InvalidSourceTxHashError`.

| Source | Accepted form | Canonical form |
|---|---|---|
| EVM | `0x` + 64 hex | lowercase |
| Solana (5) | base58, 64-byte signature | unchanged, case-sensitive |
| Sui (8) | base58, 32-byte digest | unchanged, case-sensitive |
| Aptos (9), Starknet (25) | `0x` + 1..64 hex | lowercase, left-padded to 64 hex |

```ts
import { normalizeSourceTxHash } from '@anchor-cctp/core-sdk';

normalizeSourceTxHash(9, '0xABC'); // '0x000...0abc' (64 hex digits)
```

Replay keys: EVM keeps the v1 lowercased `0x` key. Non-EVM sources use `${sourceDomain}:${canonicalHash}`. For Aptos and Starknet the legacy v1 key is also checked, so an upgrade never credits a transfer twice.

### `encodeHookData(input)` and `decodeHookData(hex)`

`encodeHookData({ forwardRecipient?, metadata? })` returns `0x` hookData. It throws `HookDataError` on invalid input or when both fields are missing. `decodeHookData(hex)` returns `DecodedHookData`. It never throws on a foreign or malformed envelope, only on non-hex input. Byte layout: see `docs/SEP-CCTP.md`.

Types: `Memo` (`{ type: 'text'; value: string } | { type: 'id'; value: bigint } | { type: 'hash'; value: Uint8Array }`), `HookMetadata` (`memo?`, `anchorTransactionId?`, `routeId?`, `opaque?`) and `DecodedHookData` (`forwardRecipient?`, `metadata?`, `unknownEntries`, `raw`).

```ts
import { encodeHookData, decodeHookData } from '@anchor-cctp/core-sdk';

const hookData = encodeHookData({ metadata: { routeId: 'demo' } });
// '0x414354500103000464656d6f'
decodeHookData(hookData).metadata; // { routeId: 'demo' }
```

The hookData is chosen by the burner. Treat it as a routing hint, never as authority for an amount or a recipient.

### `ReceiveResult.hook`, `finality` and `fee`

`receive()` returns these extra fields:

- `hook: DecodedHookData`: the decoded hookData of the attested burn.
- `finality: { requested: number; executed: number; mode: 'fast' | 'standard' }`: `requested` is the `minFinalityThreshold` of the burn, `executed` is `finalityThresholdExecuted` from the attested frame, and `mode` is `'fast'` when `executed <= 1000`.
- `fee: { max: bigint; executed: bigint }`: the burn's `maxFee` and the fee actually charged, in 6-decimal base units.

```ts
const result = await cctp.receive({ burnTxHash, sourceDomain: 5, destinationAddress });
console.log(result.finality.mode, result.fee.executed, result.hook.metadata?.routeId);
```

### `DomainMeta.fastSource`

`CCTP_DOMAINS[id].fastSource` is `true` when Circle supports Fast Transfer from that source. Stellar (27) is `false`. `instantFinality` is informational only. The default transfer mode is `'standard'` for sources where `fastSource` is `false`.

```ts
import { CCTP_DOMAINS } from '@anchor-cctp/core-sdk';

CCTP_DOMAINS[6]?.fastSource; // true (Base)
```

### `resolveMaxFee(amount, minimumFeeBps, opts?)`

Converts Circle's `minimumFee` (basis points, a ratio such as `1.3`) to a `maxFee` in base units. Exact integer math, rounds up, adds a `1` bp buffer by default. `opts.bufferBps` replaces the buffer. A zero quote returns `0n`. Throws `BurnError` (`INVALID_BURN_AMOUNT`) when the fee is not below the amount.

```ts
import { resolveMaxFee } from '@anchor-cctp/core-sdk';

resolveMaxFee(1_000_000n, 1.3); // 230n (1.3 bps + 1 bp buffer)
resolveMaxFee(1_000_000n, 1.3, { bufferBps: 0 }); // 130n
```

### `fetchFastBurnAllowance(options?)`

Reads Circle's remaining Fast allowance (`GET /v2/fastBurn/USDC/allowance`) into `{ allowance: bigint; lastUpdated: string }`, in 6-decimal base units, without floats. It fails closed with `FastTransferUnavailableError`; it never falls back to Standard. Options: `baseUrl`, `fetch`.

```ts
import { fetchFastBurnAllowance } from '@anchor-cctp/core-sdk';

const { allowance } = await fetchFastBurnAllowance();
```

### `assertWithinFastAllowance(amount, allowance)`

Throws `FastTransferUnavailableError` when `amount` is above `allowance`. `planBurn` applies the same check when you pass `fastAllowance` and the mode is `'fast'`.

```ts
import { assertWithinFastAllowance } from '@anchor-cctp/core-sdk';

assertWithinFastAllowance(5_000_000n, 10_000_000n); // passes
```
