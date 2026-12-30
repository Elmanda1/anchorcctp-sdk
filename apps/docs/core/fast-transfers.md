# Fast transfers

For anchor engineers: what `receive()` reports about Fast and Standard transfers, and how to size a Fast burn.

## What receive() reports

```ts
const result = await cctp.receive({ burnTxHash, sourceDomain: 6, destinationAddress });

result.finality; // { requested: 1000, executed: 1000, mode: 'fast' }
result.fee;      // { max: 230n, executed: 100n }
```

* `finality.requested` is the `minFinalityThreshold` of the burn. `finality.executed` is the threshold Circle used, read from the attested frame. `mode` is `'fast'` when `executed` is 1000 or lower.
* `fee.max` is the `maxFee` the burner set. `fee.executed` is the fee charged. Both are 6-decimal base units.

## Degraded transfers

Iris reports a `delayReason` when it will not attest a Fast burn at the Fast tier for now. `receive()` emits `onDegraded` once and keeps polling within the existing deadline.

| `reason` | Meaning | What to do |
|---|---|---|
| `insufficient_fee` | `maxFee` was too low, so Circle downgrades the burn to Standard. | Wait. Size the next `maxFee` with `resolveMaxFee`. |
| `amount_above_max` | The amount exceeds the maximum allowance limit. The transfer is delayed or downgraded to Standard. | Wait. Burn smaller amounts next time. |
| `insufficient_allowance_available` | The amount exceeds the remaining allowance. The transfer is delayed or downgraded to Standard. | Wait. Check the [Fast allowance](#fast-allowance) before the next burn. |

```ts
cctp.on('onDegraded', ({ burnTxHash, sourceDomain, reason }) => {
  console.error('Fast burn delayed or downgraded', burnTxHash, reason);
});
```

## Fast sources

`CCTP_DOMAINS[id].fastSource` is `true` when Circle supports Fast Transfer from that chain. Stellar (27) is `false`. `instantFinality` is informational only. The default transfer mode is Standard for any source where `fastSource` is `false`. A mode you pass explicitly wins.

## Planning a burn

Use `prepareBurn`. It reads Circle's fee quote and the Fast allowance, then returns the burn plan. It refuses the burn before any wallet transaction if it could not run as Fast.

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

`network` defaults to `'testnet'`. Omit `maxFee` to use the quote. `planBurn` makes no request, so you supply the fee and allowance yourself. It refuses a Fast burn with `maxFee` `0n` from a Fast source. Use the forwarder for your network (`resolveForwarder(network)`); the other network's is refused.

The next two sections show the steps `prepareBurn` does for you.

## Sizing the fee

`resolveMaxFee` turns Circle's `minimumFee` in basis points into a `maxFee`. It uses integer math, rounds up, and adds a 1 bp buffer.

```ts
import { resolveMaxFee } from '@anchor-cctp/core-sdk';

resolveMaxFee(1_000_000n, 1.3); // 230n
resolveMaxFee(1_000_000n, 1.3, { bufferBps: 0 }); // 130n
```

It throws `BurnError` (`INVALID_BURN_AMOUNT`) if the fee is not below the amount.

## Fast allowance

Circle caps the total Fast volume. Read the remaining allowance before a Fast burn:

```ts
import { fetchFastBurnAllowance, assertWithinFastAllowance } from '@anchor-cctp/core-sdk';

const { allowance } = await fetchFastBurnAllowance();
assertWithinFastAllowance(5_000_000n, allowance);
```

Both fail closed with `FastTransferUnavailableError` (`FAST_TRANSFER_UNAVAILABLE`). The SDK never switches to Standard on its own. Pass `fastAllowance` to `planBurn` to apply the same check there.

Next: [Events & errors](./events-errors).
