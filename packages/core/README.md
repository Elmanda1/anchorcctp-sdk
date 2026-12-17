# @anchor-cctp/core-sdk

> Production-ready TypeScript core engine for Stellar Anchors & Wallets to ingest cross-chain USDC from 29 CCTP-connected blockchains via a single unified API call.

[![npm version](https://img.shields.io/npm/v/@anchor-cctp/core-sdk.svg)](https://www.npmjs.com/package/@anchor-cctp/core-sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Coverage Status](https://img.shields.io/badge/coverage-96.48%25-brightgreen.svg)](../../docs/evidence/coverage.md)

---

## ⚠️ Security & Non-Audit Disclaimer

> [!CAUTION]
> **Non-Audit Disclaimer (PRD §7.10):**
> This SDK is provided as-is for integration acceleration and has **not** undergone a third-party security audit. While built following strict security invariants (zero private key persistence, mandatory cryptographic attestation verification, replay guards, BigInt-only math, and allow-listed domains), integrators and custody-grade operators must review all signing paths and test thoroughly before handling substantial production value.

---

## Key Features

- ⚡ **Single-Function Integration**: `sdk.receive()` orchestrates polling, address translation, decimal conversion, trustlines, and settlement.
- 🔐 **Zero Private Key Storage**: All transaction signing is strictly delegated to caller-supplied callbacks or sponsor secret managers.
- 🛡️ **Cryptographic Replay Guards**: Pluggable idempotency store prevents double-crediting of burn transaction hashes.
- 🔢 **Lossless BigInt Arithmetic**: $6 \to 7$ decimal scaling ($10^6 \to 10^7$) with sub-stroop dust rounding.
- 🌐 **Full 30 CCTP Chain Registry**: Built-in support for Ethereum (`0`), Solana (`5`), Base (`6`), Arbitrum (`3`), Stellar (`27`), and more.
- 📡 **Typed Lifecycle Event Pipeline**: Real-time event streams (`onReceiving`, `onSettled`, `onDustCollected`, `onError`).

---

## Architecture & Lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant Source as Source Chain (EVM/SVM)
    participant Core as AnchorCCTP Core SDK
    participant Circle as Circle Attestation API
    participant Soroban as Soroban Forwarder Contract
    participant Stellar as Stellar Horizon / Network

    Source->>Core: Supply burnTxHash + destinationAddress
    Core->>Core: 1. Validate domain ID & positive BigInt amount
    Core->>Core: 2. Check ReplayStore (Idempotency Guard)
    Core->>Circle: 3. Poll /v1/attestations/{messageHash}
    Circle-->>Core: Return attestation status & signature
    Core->>Core: 4. Verify secp256k1 signature cryptographically
    Core->>Stellar: 5. Inspect & ensure USDC trustline (under spend cap)
    Core->>Soroban: 6. Submit mint transaction via delegated signer
    Soroban-->>Stellar: 7. Credit 7-decimal USDC stroops + sweep dust
    Core-->>Core: 8. Emit onSettled event & mark replay store processed
```

---

## Installation

```bash
npm install @anchor-cctp/core-sdk @stellar/stellar-sdk
```

---

## Quickstart Guide

```typescript
import { createAnchorCCTP } from '@anchor-cctp/core-sdk';

// 1. Initialize the Core SDK instance
const sdk = createAnchorCCTP({
  dustCollectorAddress: 'GDDUSTCOLLECTOR00000000000000000000000000000000000000000000',
  trustline: {
    allowCreation: true,
    spendCapXlm: 2.0, // Maximum XLM reserve spent for auto-trustline creation
  },
  signer: async (xdr: string) => {
    // Delegate transaction signing to your service account or Freighter wallet
    return mySigningService.sign(xdr);
  },
});

// 2. Subscribe to real-time lifecycle events
sdk.on('onReceiving', ({ burnTxHash, status, attempt, elapsedTimeMs }) => {
  console.log(`[CCTP Polling] ${burnTxHash} | Status: ${status} | Attempt #${attempt} (${elapsedTimeMs}ms)`);
});

sdk.on('onSettled', ({ amount, dust, txHash, destinationAddress }) => {
  console.log(`[Settlement Complete] Credited ${amount} stroops to ${destinationAddress} (Tx: ${txHash})`);
});

sdk.on('onDustCollected', ({ amount, collector }) => {
  console.log(`[Dust Swept] ${amount} sub-stroop dust routed to ${collector}`);
});

// 3. Process an inbound cross-chain deposit
async function handleDeposit() {
  const result = await sdk.receive({
    sourceDomain: 6, // Base (Domain ID 6)
    burnTxHash: '0x87a1c38e7f9b841a05234917f8a1290348719283471029834710928347109283',
    destinationAddress: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    amount: 10_000_000n, // 10 USDC (6 decimals, in base units)
  });

  console.log('Deposit Result:', result);
  /* Output:
    {
      amount: 100_000_000n, // 10 USDC credited on Stellar (7 decimals)
      dust: 0n,
      txHash: 'SIGNED_TX_HASH...',
      settled: true
    }
  */
}
```

---

## API Reference

### `createAnchorCCTP(config?: AnchorCCTPConfig): AnchorCCTP`

Creates an instance of the SDK client.

#### Config Options (`AnchorCCTPConfig`):
| Property | Type | Default | Description |
|---|---|---|---|
| `rpcUrl` | `string` | Soroban Mainnet URL | Stellar Soroban RPC Endpoint. |
| `horizonUrl` | `string` | Horizon Mainnet URL | Stellar Horizon Endpoint. |
| `dustCollectorAddress` | `string` | Destination address | Stellar account designated to receive remainder sub-stroop dust. |
| `trustline.allowCreation` | `boolean` | `false` | Whether to automatically create missing USDC trustlines. |
| `trustline.spendCapXlm` | `number` | `2.0` | Maximum XLM reserve spent for trustline creation. |
| `signer` | `SignerCallback` | Optional | Async callback receiving XDR string and returning signed transaction XDR string. |

---

### `sdk.receive(params: ReceiveParams): Promise<ReceiveResult>`

Orchestrates the entire 11-step cross-chain settlement flow.

#### Parameters (`ReceiveParams`):
| Parameter | Type | Required | Description |
|---|---|---|---|
| `sourceDomain` | `number` | Yes | Circle CCTP domain ID of origin chain (e.g. `0` for Ethereum, `6` for Base). |
| `burnTxHash` | `string` | Yes | Source transaction hash containing the CCTP `MessageSent` event. |
| `destinationAddress` | `string` | Yes | Target Stellar address (`G...` Strkey or EVM 32-byte hex). |
| `amount` | `bigint` | Optional | Source USDC amount in 6-decimal base units ($1\text{ USDC} = 1,000,000\text{n}$). |
| `dustCollectorAddress` | `string` | Optional | Overrides default dust collector address for this call. |
| `signer` | `SignerCallback` | Optional | Overrides default transaction signer for this call. |
| `allowTrustlineCreation` | `boolean` | Optional | Overrides default trustline auto-creation policy. |

---

## Outbound transfers: `send()`

`send()` burns USDC on Stellar (domain 27) through Circle's TokenMessengerMinterV2, polls Iris for the attestation, and can mint on an EVM destination. It is idempotent per `idempotencyKey`: call it again with the same key and the same parameters to resume without burning twice.

```bash
npm install @anchor-cctp/core-sdk @stellar/stellar-sdk viem
```

```typescript
import { Keypair, Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  AttestationClient,
  FileOutboundStore,
  createEventEmitter,
  createEvmMinter,
  createLogger,
  createSorobanTransport,
  encodeHookData,
  fetchTransferFee,
  parseStellarUnits,
  resolveMaxFee,
  send,
} from '@anchor-cctp/core-sdk';

const keypair = Keypair.fromSecret(process.env.ANCHOR_CCTP_SENDER_SECRET!); // env only, never a flag
const passphrase = Networks.TESTNET;

const emitter = createEventEmitter();
emitter.on('onSendBurned', (e) => console.log('burned', e.burnTxHash));
emitter.on('onSendAttested', (e) => console.log('attested', e.idempotencyKey));

// 1 USDC = 10_000_000 stroops (7 decimals). The burn is in 6-decimal units; dust stays with the sender.
const amountStroops = parseStellarUnits('1');
const cctpAmount = amountStroops / 10n;
// maxFee is required and uses 6-decimal canonical units. Quote it from Iris and add a buffer.
const quote = await fetchTransferFee(27, 6, { mode: 'standard' });
const maxFee = resolveMaxFee(cctpAmount, quote.minimumFeeBps);

// Optional mint on Base Sepolia. Remove destinationMinter to stop after attestation.
const evmRpc = 'https://sepolia.base.org';
const publicClient = createPublicClient({ transport: http(evmRpc) });
const walletClient = createWalletClient({
  account: privateKeyToAccount(process.env.ANCHOR_CCTP_EVM_MINTER_KEY as `0x${string}`),
  transport: http(evmRpc),
});
const destinationMinter = createEvmMinter({
  walletClient,
  publicClient,
  chainId: await publicClient.getChainId(),
});

const result = await send(
  {
    amountStroops,
    destinationDomain: 6, // Base
    mintRecipient: '0x000000000000000000000000000000000000dEaD', // 20- or 32-byte hex
    maxFee,
    idempotencyKey: 'invoice-42',
    sourceAccount: keypair.publicKey(),
    signer: async (xdr) => {
      const tx = TransactionBuilder.fromXDR(xdr, passphrase);
      tx.sign(keypair);
      return tx.toXDR();
    },
    destinationMinter,
    // Optional metadata: hookData is a Buffer built with encodeHookData.
    hookData: Buffer.from(
      encodeHookData({ metadata: { routeId: 'demo' } }).slice(2),
      'hex'
    ),
  },
  {
    network: 'testnet',
    networkPassphrase: passphrase,
    rpc: createSorobanTransport(new rpc.Server('https://soroban-testnet.stellar.org'), passphrase),
    attestationClient: new AttestationClient({ baseUrl: 'https://iris-api-sandbox.circle.com' }),
    outboundStore: new FileOutboundStore('.anchor-cctp/outbound.json'),
    emitter,
    logger: createLogger('send'),
  }
);

console.log(result.status, result.burnTxHash, result.mintTxHash);
```

Notes:

- `mode: 'fast'` throws `FastTransferUnsupportedError`. Stellar is a Standard-only source.
- The USDC `approve` for the TokenMessengerMinter runs automatically when the allowance is short. You do not call it.
- `status` is `burned`, `attested` or `minted`. Without `destinationMinter`, `send()` stops at `attested` and returns `message` and `attestation` for you to submit yourself.
- `createEvmMinter` returns `{ txHash: '', alreadyMinted: true }` when the nonce was already used.
- `FileOutboundStore` writes the state file with mode 0600 and holds a lockfile per key. After a crash, delete a stale `<path>.<hash>.lock` by hand once you know no `send()` is running.
- The CLI wraps this flow: `anchor-cctp send` (see the CLI README).

| Error | Code | When |
|---|---|---|
| `FastTransferUnsupportedError` | `FAST_TRANSFER_UNSUPPORTED` | `mode: 'fast'` |
| `DestinationNotSupportedError` | `DESTINATION_NOT_SUPPORTED` | Stellar (27) as destination |
| `InvalidDomainError` | `INVALID_DOMAIN` | Unknown destination domain |
| `InvalidAmountError` | `INVALID_AMOUNT` | Amount at or below zero, below 10 stroops, or `maxFee` not below the burn amount |
| `InvalidAddressError` | `INVALID_ADDRESS` | Bad `sourceAccount`, `mintRecipient` (or all zero), or `destinationCaller` |
| `InvalidConfigError` | `INVALID_CONFIG` | Missing `idempotencyKey`, transport without `getAccountSequence`, or unbounded burn timebounds |
| `IdempotencyConflictError` | `IDEMPOTENCY_CONFLICT` | Same key reused with different parameters |
| `BurnFailedError` | `BURN_FAILED` | Simulation, approve or burn failed, burn unconfirmed, or another `send()` holds the key |
| `AttestationTimeoutError` | `ATTESTATION_TIMEOUT` | Iris did not attest in time; retry with the same key |
| `DestinationMintError` | `DESTINATION_MINT_FAILED` | EVM mint failed; `destinationDomain` is `-1` when unknown |
| `ReplayStoreError` | `REPLAY_STORE_UNAVAILABLE` | The outbound store file cannot be read or written |

---

## Error Handling

All SDK errors inherit from `AnchorCCTPError` and include actionable remediation guidance:

```typescript
import { ReplayTransferError, AttestationTimeoutError, TrustlineCreationError } from '@anchor-cctp/core-sdk';

try {
  await sdk.receive(params);
} catch (err) {
  if (err instanceof ReplayTransferError) {
    console.error(`Replay blocked: Transaction ${err.burnTxHash} was already processed.`);
  } else if (err instanceof TrustlineCreationError) {
    console.error(`Trustline failed: ${err.message}. Remediation: ${err.remediation}`);
  } else {
    console.error('Unhandled AnchorCCTP error:', err);
  }
}
```

---

## Supported CCTP Domains

| Domain ID | Chain Name | Network Type | Standard USDC Decimals |
|---|---|---|---|
| **0** | Ethereum | EVM | 6 |
| **1** | Avalanche | EVM | 6 |
| **2** | OP Mainnet | EVM | 6 |
| **3** | Arbitrum | EVM | 6 |
| **4** | Noble | Cosmos | 6 |
| **5** | Solana | SVM | 6 |
| **6** | Base | EVM | 6 |
| **7** | Polygon PoS | EVM | 6 |
| **27** | **Stellar** | **Stellar (Classic & Soroban)** | **7** |
| **37** | X Layer | EVM | 6 |

*(All 30 mainnet & testnet domains included)*

---

## Security & Proof Invariants

- **Math Exactness**: Decimal conversion uses `BigInt` integer arithmetic exclusively ($S = 10C + D$), preventing floating-point rounding exploits.
- **Attestation Gate**: Mandatory cryptographic verification of Iris attestation signatures before contract interaction.
- **Replay Store**: Atomic check-and-set idempotency store ensures $|R(H)| \le 1$ for any transaction hash $H$.

For formal mathematical proofs, see [LOGIC_PROOF.md](../../docs/LOGIC_PROOF.md) and [Test Coverage Report](../../docs/evidence/coverage.md).

---

## License

MIT © [Mother's Grace / Stellar Indonesia](LICENSE)
