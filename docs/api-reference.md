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
13. [Outbound `send()`](#13-outbound-send)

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
| `max404Retries` | `number` | Unlimited | Consecutive 404s before giving up. Unlimited by default, because Iris answers 404 until a burn is indexed. |
| `signal` | `AbortSignal` | None | Aborts attestation polling for every `receive()` of this client. |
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

`onDegraded` is the spec's `transfer.degraded` event. It fires once per `receive()` when Iris reports one of these `delayReason` values. Polling continues within the existing deadline.

| `reason` | Meaning | What to do |
|---|---|---|
| `insufficient_fee` | `maxFee` was too low for Fast, so the burn was downgraded to Standard. | Wait. Set a higher `maxFee` on the next burn. |
| `amount_above_max` | The amount exceeds the maximum allowance limit, so the transfer is delayed or downgraded to Standard. | Wait. Burn smaller amounts next time. |
| `insufficient_allowance_available` | The amount exceeds the remaining allowance, so the transfer is delayed or downgraded to Standard. | Wait. Check the allowance before the next Fast burn. |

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
| `anchor-cctp send` | Burns USDC on Stellar, waits for attestation, optionally mints on EVM (`--mint`). Secrets come from `ANCHOR_CCTP_SENDER_SECRET` and `ANCHOR_CCTP_EVM_MINTER_KEY`, never flags. `--dry-run` prints the plan. The signer refuses any transaction that is not the planned burn or approve, or whose fee exceeds `--max-xlm-fee` (default 10 XLM): `UNEXPECTED_TRANSACTION`. | `SendResult` JSON to `stdout` |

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

### `prepareBurn(params)`

The recommended way to plan a burn. It reads Circle's fee quote and, for a Fast burn from a Fast source, the remaining Fast allowance, then returns a `BurnPlan`. It takes the `planBurn` params, with `chainId` required, plus `feeBufferBps`, `irisBaseUrl` and `fetch`. `network` defaults to `'testnet'`. Use the forwarder for your network (`resolveForwarder(network)`); the other network's is refused.

* Omit `maxFee` to use the quote. A `maxFee` below the quote is refused with `BurnError` (`INVALID_BURN_AMOUNT`).
* It throws `FeeUnavailableError` or `FastTransferUnavailableError` when Circle cannot be read or the amount is above the allowance. It never switches to Standard on its own.
* `planBurn` makes no request. It refuses a Fast burn with `maxFee` `0n` from a Fast source.

```ts
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { prepareBurn, executeBurn } from '@anchor-cctp/core-sdk';

const account = privateKeyToAccount(process.env.EVM_PRIVATE_KEY as `0x${string}`);
const publicClient = createPublicClient({ chain: baseSepolia, transport: http() });
const walletClient = createWalletClient({ account, chain: baseSepolia, transport: http() });

const plan = await prepareBurn({
  amount: 1_000_000n, // 1 USDC
  chainId: 84532,
  stellarDestination: 'GCX2EQXSPCHMBSEGYZRVTZWOIDRXWRWYEFRTCNVOZPYXE4QEFPKNUF3V',
  forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
});
const { burnTxHash } = await executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 });
```

`executeBurn` throws `BurnError`. It refuses a plan addressed to the other network's forwarder (`INVALID_BURN_AMOUNT`) before any wallet transaction. On `BURN_FAILED`, `burnTxHash` is set when the burn was broadcast but not confirmed: check that transaction before burning again. It is unset when the burn reverted.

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

---

## 13. Outbound `send()`

Stellar (domain 27) to another CCTP domain, Standard transfers only.

### `send(params, ctx)`

```ts
send(params: SendParams, ctx: SendContext): Promise<SendResult>
```

Plans the burn, approves the USDC SAC for the TokenMessengerMinterV2 if the allowance is short, burns, polls Iris v2, and mints through `params.destinationMinter` when given. Resumes from the persisted state for the same `idempotencyKey`; a minted record returns without any network call.

### `SendParams`

| Field | Type | Notes |
|---|---|---|
| `amountStroops` | `bigint` | 7-decimal units. Must be > 0 and at least `10n`. |
| `destinationDomain` | `number` | Allow-listed, not 27. |
| `mintRecipient` | `string` | In the destination's own format: 20- or 32-byte hex for EVM, base58 for Solana-type destinations; not all zero. |
| `destinationCaller` | `string?` | Same format; defaults to 32 zero bytes (anyone may relay). |
| `mode` | `'standard' \| 'fast'?` | `'fast'` throws `FastTransferUnsupportedError`. |
| `maxFee` | `bigint?` | Optional. 6-decimal canonical units, `0n <= maxFee < cctpAmount`. When omitted, `send()` quotes the fee from Iris. |
| `feeBufferBps` | `number?` | Buffer added to the quoted minimum fee when `maxFee` is omitted. Defaults to 1 bp. |
| `metadata` | `HookMetadata?` | AnchorCCTP metadata; `send()` encodes it into hookData. Omit for a plain burn. |
| `idempotencyKey` | `string` | Required, non-empty. |
| `sourceAccount` | `string` | `G...` account that burns. |
| `signer` | `SignerCallback` | Signs the approve and burn XDR; receives the assembled XDR. |
| `destinationMinter` | `DestinationMinter?` | e.g. `createEvmMinter(...)`. Omit to stop at `attested`. |

### `SendResult`

`idempotencyKey`, `status` (`'burned' | 'attested' | 'minted'`), `burnTxHash`, `cctpAmount` (6-dp), `dustStroops`, `maxFee`, `destinationDomain`, and when available `message`, `attestation`, `mintTxHash`. A record still `pending` with a burn hash reports `burned`.

### `SendContext`

| Field | Notes |
|---|---|
| `network` | `'testnet' \| 'mainnet'`. |
| `networkPassphrase` | Matching Stellar passphrase. |
| `rpc` | `SorobanTransport`; `getAccountSequence` is required, `getLatestLedger` is required when an approve is needed, `restoreFootprint` is used when simulation asks for a restore. |
| `attestationClient` | `AttestationClient`; use the sandbox base on testnet. |
| `outboundStore` | `OutboundStore`. |
| `emitter`, `logger` | Emits `onSendBurned` and `onSendAttested`. |
| `confirmMaxAttempts`, `confirmPollMs` | Confirmation polling; defaults 20 and 2000 ms. |
| `now` | Clock override for tests. |

### `planSend(input)`

Pure planner. Validates the domain, mode, amount, `maxFee` and addresses, splits the amount with `convert7to6`, and returns a `SendPlan` (`cctpAmount`, `dustStroops`, `mintRecipient` and `destinationCaller` as 32-byte buffers, `minFinalityThreshold` 2000, `hookData`, `tokenMessengerMinterV2`, `burnToken`). It never touches the network. `anchor-cctp send --dry-run` prints it.

### `resolveOutboundContracts(network)`

Returns `{ tokenMessengerMinterV2, messageTransmitterV2, usdcSac, evmMessageTransmitterV2 }`. Fails closed with `InvalidConfigError` on any other network value.

| | Testnet | Mainnet |
|---|---|---|
| TokenMessengerMinterV2 | `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` | `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL` |
| MessageTransmitterV2 | `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY` | `CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV` |
| USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` |
| EVM MessageTransmitterV2 | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | `0x81D40F21F12A8F0E3252Bccb954D722d4c464B64` |

The EVM singleton does not apply to EDGE (domain 28).

### `OutboundStore` and `FileOutboundStore`

`OutboundStore` has `get(key)`, `put(record)` and an optional `lock(key)` that returns a release function or `null` when the key is held. Record states only move forward: `pending` to `burned` to `attested` to `minted`. A `pending` record may carry `burnTxHash` and `burnValidUntil`; the hash is persisted before submission so a crash never causes a second burn. A different parameter fingerprint for the same key throws `IdempotencyConflictError`.

`FileOutboundStore(path)` writes atomically (tmp file and rename) with mode `0600` and fails closed with `ReplayStoreError`. `put` holds `<path>.lock`, and `lock(key)` holds `<path>.<sha256(key)[:16]>.lock`. Stale lockfiles are not reclaimed: delete one by hand after confirming no `send()` runs. `InMemoryOutboundStore` is for tests only.

### `createEvmMinter(opts)`

```ts
createEvmMinter({ walletClient, publicClient, chainId }): DestinationMinter
```

Calls `receiveMessage` on the pinned EVM MessageTransmitterV2 for a `chainId` in the pinned `EVM_CHAINS_BY_CHAIN_ID` table (otherwise `InvalidConfigError`; look one up with `evmDomainForChainId`). `mint` refuses, with `DestinationMintError` and before any client call, a message whose destination domain differs from the table's domain for that chain. `mint(message, attestation)` returns `{ txHash }`, or `{ txHash: '', alreadyMinted: true }` when the nonce was already used and nothing was sent. Failures throw `DestinationMintError` carrying the message's destination domain; `-1` means unknown (undecodable message or invalid input).

### Outbound error codes

| Error Class | Code |
|---|---|
| `FastTransferUnsupportedError` | `FAST_TRANSFER_UNSUPPORTED` |
| `DestinationNotSupportedError` | `DESTINATION_NOT_SUPPORTED` |
| `BurnFailedError` | `BURN_FAILED` |
| `IdempotencyConflictError` | `IDEMPOTENCY_CONFLICT` |
| `DestinationMintError` | `DESTINATION_MINT_FAILED` |
| `InvalidAmountError`, `InvalidAddressError`, `InvalidDomainError`, `InvalidConfigError` | `INVALID_AMOUNT`, `INVALID_ADDRESS`, `INVALID_DOMAIN`, `INVALID_CONFIG` |
| `AttestationTimeoutError` | `ATTESTATION_TIMEOUT` |
| `ReplayStoreError` | `REPLAY_STORE_UNAVAILABLE` |
