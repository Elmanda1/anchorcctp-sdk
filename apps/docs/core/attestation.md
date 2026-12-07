# Attestation polling

For anchor engineers: how the SDK waits for Circle Iris and decides when to proceed.

When a user burns USDC on the source chain, Circle Iris signs a mint proof after finality.
Timings depend on the source chain and tier: Fast `~8–20 s`; Standard from Ethereum or an L2
`15–19 min`; Standard from a Stellar source `1 block, ~5 s`.

The SDK follows four rules:

* It polls with exponential backoff and stops at `maxRetries`. It never polls forever on a hash that will never attest.
* It acts only on a `complete` attestation. The SDK validates message and signature hex shape only; the Soroban `MessageTransmitter` verifies the signature on-chain during `mint_and_forward`. A `pending` response means wait and poll again.
* It never treats a pending or malformed response as settlement. No such response authorizes a mint call. This is the invariant that protects funds.
* It validates `burnTxHash` format before it builds the request URL, encodes the hash, and applies a fetch timeout to every call.

Tune per client with `pollIntervalMs` and `maxRetries` in config. These are not per-call `receive()` overrides.

<!-- TODO(R11): state the default 25-minute SDK attestation budget once Lane A Task C2 merges. -->

If you see `ATTESTATION_TIMEOUT`, confirm the source transaction succeeded and finalized, confirm you used the matching Iris base URL for the network, then retry with the same hash. Do not create a second burn.

Next: [Decimals and dust](./decimals-dust) for amount math.
