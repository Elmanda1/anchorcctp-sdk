# Non-EVM sources

For anchor engineers: how to receive a burn that started on Solana, Sui, Aptos, or Starknet.

Pass the source chain's own transaction hash and its `sourceDomain`. The SDK normalizes the hash for that chain before it polls Iris.

| Source | Domain | Hash form | Canonical form |
|---|---|---|---|
| EVM chains | for example 0, 6 | `0x` plus 64 hex | lowercase |
| Solana | 5 | base58, 64-byte signature | unchanged, case-sensitive |
| Sui | 8 | base58, 32-byte digest | unchanged, case-sensitive |
| Aptos | 9 | `0x` plus 1 to 64 hex | lowercase, left-padded to 64 hex |
| Starknet | 25 | `0x` plus 1 to 64 hex | lowercase, left-padded to 64 hex |

```ts
import { createAnchorCCTP, normalizeSourceTxHash } from '@anchor-cctp/core-sdk';

normalizeSourceTxHash(9, '0xABC'); // '0x' plus 61 zeros plus 'abc'

const result = await cctp.receive({ burnTxHash: solanaSignature, sourceDomain: 5, destinationAddress });
```

A bad hash throws `InvalidSourceTxHashError` (`INVALID_SOURCE_TX_HASH`) before any network call.

## Replay keys

EVM sources keep the v1 key: the lowercased `0x` hash. Other sources use `<sourceDomain>:<canonicalHash>`, so a Solana signature can never collide with a hash from another chain. For Aptos and Starknet the SDK also checks the legacy v1 key, so upgrading never credits the same transfer twice. See [Replay protection](./replay).

Next: [Hooks](./hooks).
