# Outbound send

For anchor engineers: burn USDC on Stellar, wait for the Circle attestation, and optionally mint on an EVM chain. This is Standard transfer only. Stellar cannot be a Fast source, so `mode: 'fast'` throws `FastTransferUnsupportedError`.

`send()` is idempotent per `idempotencyKey`. Call it again with the same key and the same parameters to resume. It never burns twice.

```ts
import { Keypair, Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import {
  AttestationClient,
  FileOutboundStore,
  createEventEmitter,
  createLogger,
  createSorobanTransport,
  parseStellarUnits,
  send,
} from '@anchor-cctp/core-sdk';

const keypair = Keypair.fromSecret(process.env.ANCHOR_CCTP_SENDER_SECRET!);
const passphrase = Networks.TESTNET;

const result = await send(
  {
    amountStroops: parseStellarUnits('1'),
    destinationDomain: 6, // Base
    mintRecipient: '0x000000000000000000000000000000000000dEaD',
    maxFee: 1_000n, // optional, 6-decimal units (0.001 USDC); omit it to use the Iris quote plus feeBufferBps
    idempotencyKey: 'invoice-42',
    sourceAccount: keypair.publicKey(),
    signer: async (xdr) => {
      const tx = TransactionBuilder.fromXDR(xdr, passphrase);
      tx.sign(keypair);
      return tx.toXDR();
    },
    metadata: { routeId: 'demo' }, // encoded into hookData by send()
  },
  {
    network: 'testnet',
    networkPassphrase: passphrase,
    rpc: createSorobanTransport(new rpc.Server('https://soroban-testnet.stellar.org'), passphrase),
    attestationClient: new AttestationClient({ baseUrl: 'https://iris-api-sandbox.circle.com' }),
    outboundStore: new FileOutboundStore('.anchor-cctp/outbound.json'),
    emitter: createEventEmitter(),
    logger: createLogger('send'),
  }
);
// result.status is 'attested' here, because no destinationMinter was given
```

## Amounts and fees

| Field | Unit |
|---|---|
| `amountStroops` | 7 decimals. At least `10n`. |
| `maxFee` | 6 decimals, optional, below the burn amount. When omitted, `send()` quotes the fee from Iris and adds `feeBufferBps` (default 1). |

The burn is in 6-decimal units. An amount that is not a multiple of 10 stroops leaves dust with the sender, and `result.dustStroops` reports it. Get a fee quote with `fetchTransferFee` and convert it with `resolveMaxFee`. See [Fast transfers](./fast-transfers).

## What happens

1. `planSend` validates the destination domain, amount, `maxFee` and addresses.
2. If the USDC allowance for the TokenMessengerMinter is short, `send()` submits an approve for exactly the burn amount. You do not call it.
3. The burn runs through `deposit_for_burn`, or `deposit_for_burn_with_hook` when `metadata` is set.
4. `send()` polls Iris for the attestation.
5. With a `destinationMinter`, it mints on the destination.

The burn hash is saved before the transaction is submitted. A crash after submission cannot lead to a second burn.

## Mint on EVM

```ts
import { createEvmMinter } from '@anchor-cctp/core-sdk';

const destinationMinter = createEvmMinter({ walletClient, publicClient, chainId });
```

Pass it as `destinationMinter`. It calls `receiveMessage` on the pinned MessageTransmitterV2. If the nonce was already used, it returns `{ txHash: '', alreadyMinted: true }` and sends nothing. A failure throws `DestinationMintError`. Its `destinationDomain` is `-1` when the domain could not be read from the message.

## Idempotency store

`FileOutboundStore` keeps the state in a file with mode 0600 and a lockfile per key. States move forward only: `pending`, `burned`, `attested`, `minted`. After a crash, delete a stale lockfile by hand once you know no `send()` is running. The same key with different parameters throws `IdempotencyConflictError`.

## Errors

| Error | Code |
|---|---|
| `FastTransferUnsupportedError` | `FAST_TRANSFER_UNSUPPORTED` |
| `DestinationNotSupportedError` | `DESTINATION_NOT_SUPPORTED` |
| `InvalidAmountError`, `InvalidAddressError`, `InvalidDomainError`, `InvalidConfigError` | `INVALID_AMOUNT`, `INVALID_ADDRESS`, `INVALID_DOMAIN`, `INVALID_CONFIG` |
| `IdempotencyConflictError` | `IDEMPOTENCY_CONFLICT` |
| `BurnFailedError` | `BURN_FAILED` |
| `AttestationTimeoutError` | `ATTESTATION_TIMEOUT` |
| `DestinationMintError` | `DESTINATION_MINT_FAILED` |

The signer is your callback. The SDK never reads or stores a key.

Once `result.status` is `minted`, the [relay](../relay/overview) can notify your systems with `ingestSendResult`.

CLI: [anchor-cctp send](../cli/send).

Next: [Events & errors](./events-errors).
