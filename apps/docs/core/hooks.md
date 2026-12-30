# Hooks

For anchor engineers: attach a memo, an anchor transaction ID, or a route ID to a burn, and read it back after `receive()`.

Circle's forwarder reads the start of the CCTP `hookData` and ignores the rest. AnchorCCTP puts an `ACTP` envelope in those trailing bytes. The envelope starts with the bytes `ACTP`, a version byte `1`, and then typed entries.

| Field | Limit |
|---|---|
| `memo` | text 1 to 28 bytes, or an id (`bigint`, u64), or a 32-byte hash |
| `anchorTransactionId` | 1 to 64 bytes |
| `routeId` | 1 to 32 characters from `a-z`, `0-9`, `-` |
| `opaque` | 1 to 256 bytes |

The whole envelope is at most 1024 bytes. The byte layout is in the [SEP-CCTP specification](../sep/overview).

```ts
import { encodeHookData, decodeHookData } from '@anchor-cctp/core-sdk';

const hookData = encodeHookData({
  forwardRecipient: 'G...', // optional: Circle forwarder segment
  metadata: { routeId: 'demo', memo: { type: 'id', value: 42n } },
});

const decoded = decodeHookData(hookData);
decoded.metadata?.routeId; // 'demo'
```

`encodeHookData` throws `HookDataError` (`INVALID_HOOK_DATA`) on a field outside its limit. `decodeHookData` never throws on an unknown or malformed envelope. It returns no `metadata` and keeps `raw`. Unknown entry types appear in `unknownEntries`. It throws only when the input is not hex.

After `receive()`, the decoded hookData is on `result.hook`. The `onSettled` event carries the same decoded `hook` plus the `burnTxHash` (see [Events and errors](./events-errors)). The [relay](../relay/overview) uses an `anchorTransactionId` from it to settle an Anchor Platform deposit, but only after checking the deposit against the attested amount and recipient.

## Trust rule

The burner chose the hookData. Treat it as a routing hint. Never use it to decide an amount or a recipient. The amount comes from the attested burn message, and the recipient comes from the attested frame and the forwarder.

CLI: [anchor-cctp hook](../cli/hook).

Next: [Fast transfers](./fast-transfers).
