# Events and errors

For anchor engineers and ops staff: what to subscribe to and what to do when a call fails.

Subscribe to progress and settlement:

```ts
cctp.on('onReceiving', ({ burnTxHash, status, attempt, sourceDomain }) => {});
cctp.on('onSettled', ({ amount, dust, txHash, destinationAddress, timestamp, burnTxHash, hook }) => {});
cctp.on('onDustCollected', ({ amount, collector, burnTxHash }) => {});
cctp.on('onError', ({ error, burnTxHash }) => {});
cctp.on('onDegraded', ({ burnTxHash, sourceDomain, reason }) => {});
```

`onSettled` also carries two optional fields: `burnTxHash`, the source-chain burn this settlement credits, and `hook`, the hookData decoded from the attested frame (it may hold `anchorTransactionId`). Use them to correlate a settlement with its burn. To turn settlements into signed webhooks, see the [relay](../relay/overview).

`onDegraded` fires once per `receive()` when Iris reports `insufficient_fee` (downgraded to Standard), `amount_above_max` or `insufficient_allowance_available` (delayed or downgraded to Standard). Keep waiting for `receive()`, then fix the next burn: raise `maxFee`, lower the amount, or check the allowance first. See [Fast transfers](./fast-transfers).

Each listener runs isolated. A throwing handler logs but cannot break settlement. Handlers run synchronously, so keep them short and move heavy work to a queue.

| Error | Code | Fix |
|---|---|---|
| `InvalidDomainError` | `INVALID_DOMAIN` | Pass a supported `sourceDomain`. Examples: 0 for Ethereum, 6 for Base, 27 for Stellar. List all with `anchor-cctp domains`. |
| `InvalidAmountError` | `INVALID_AMOUNT` | Pass a positive `bigint`. Check for zero, negative, or overflow. |
| `AttestationTimeoutError` | `ATTESTATION_TIMEOUT` | Wait for source finality, confirm the Iris URL matches the network, then retry the same hash. |
| `TrustlineMissingError` | `TRUSTLINE_MISSING` | Add a USDC trustline first, or retry with creation enabled and a cap. |
| `TrustlineCreationError` | `TRUSTLINE_CREATION_FAILED` | Fund the sponsor with XLM or raise `spendCapXlm`. |
| `MintFailedError` | `MINT_FAILED` | Check forwarder deployment, destination status, and signer wiring. |
| `ReplayTransferError` | `REPLAY_TRANSFER` | Already settled. Read settlement records instead of resubmitting. |
| `InvalidSourceTxHashError` | `INVALID_SOURCE_TX_HASH` | Pass the hash in the source chain's own form. See [Non-EVM sources](./non-evm-sources). |
| `HookDataError` | `INVALID_HOOK_DATA` | Keep each hookData field inside its limit. See [Hooks](./hooks). |
| `FastTransferUnavailableError` | `FAST_TRANSFER_UNAVAILABLE` | Lower the amount or choose Standard. The SDK never downgrades silently. |

Every error carries `message`, `code`, and `remediation`. Show `remediation` to operators. Log to stderr and keep stdout JSON clean for scripts.

Next: [CLI overview](../cli/overview) if you operate from a terminal.
