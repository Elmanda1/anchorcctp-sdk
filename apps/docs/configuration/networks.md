# Networks

For anchor engineers and ops staff: which URLs belong to which network.

Explicit-config paths (`createAnchorCCTP`, `receive`, `submitMint`) require a resolved network
for signing, XDR encoding, and settlement; a missing passphrase is refused at build time, never
silently defaulted. The env entry point (`createAnchorCCTPFromEnv`) is the exception: it defaults
`STELLAR_NETWORK` to `testnet`, so set it explicitly in production. The Iris host has its own
fallback, described below.

Testnet:

* Iris sandbox: `https://iris-api-sandbox.circle.com`
* Horizon: `https://horizon-testnet.stellar.org`
* Soroban RPC: `https://soroban-testnet.stellar.org`
* Testnet forwarder contract. `testnet-auto` also pins testnet hosts to block host substitution.

Mainnet:

* Iris: `https://iris-api.circle.com`
* Mainnet Horizon and RPC endpoints
* Mainnet forwarder contract. If you omit `network`, the SDK throws instead of falling back to testnet.

Set `CIRCLE_ATTESTATION_BASE_URL` explicitly and keep it consistent with the network you settle on. The full variable list is in `.env.example`.

The Iris host comes from `attestationBaseUrl` (config) or `CIRCLE_ATTESTATION_BASE_URL` (env), not
from `network`. If neither is set, the client falls back to the mainnet host, so a testnet
deployment must set the sandbox URL explicitly. There is no automatic remapping between networks.

If attestation calls fail with TLS or 404 errors, you likely mixed sandbox and mainnet URLs. Align all three endpoints to one network and retry.

Next: [Keys](./keys) for secret handling.
