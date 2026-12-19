# anchor-cctp send

For ops staff: burn USDC on Stellar, wait for the attestation, and optionally mint on an EVM chain.

```bash
export ANCHOR_CCTP_SENDER_SECRET=S...        # Stellar secret seed
export ANCHOR_CCTP_EVM_MINTER_KEY=0x...      # only for --mint

anchor-cctp send --amount 1 --to-domain 6 \
  --recipient 0x000000000000000000000000000000000000dEaD \
  --idempotency-key invoice-42 --max-fee 0.01 --dry-run

anchor-cctp send --amount 1 --to-domain 6 --recipient 0x... \
  --idempotency-key invoice-42 --mint --rpc-url https://sepolia.base.org
```

Keys come only from the environment. A secret passed as a flag is refused with `SECRET_FLAG_REFUSED`. With `--dry-run` the command prints the plan and submits nothing. Run it again with the same `--idempotency-key` to resume an interrupted transfer.

| Flag | Use | Default |
|---|---|---|
| `--amount` | USDC, up to 7 decimals (required) | |
| `--to-domain` | Destination CCTP domain (required) | |
| `--recipient` | Destination address (required) | |
| `--idempotency-key` | Unique non-empty key (required) | |
| `--network` | `testnet` or `mainnet` | `testnet` |
| `--max-fee` | Max fee in USDC, up to 6 decimals. Without it the fee is quoted at send time, and retries with the same `--idempotency-key` resume. With it the value is fixed for that key | |
| `--fee-buffer-bps` | Extra basis points on the quoted fee | `1` |
| `--max-xlm-fee` | Refuse to sign a transaction whose fee exceeds this many XLM (decimal, 7 places). Errors with `UNEXPECTED_TRANSACTION` if the RPC returns a different transaction | `10` |
| `--memo`, `--anchor-tx-id`, `--route-id` | Hook metadata | |
| `--mint` | Mint on EVM. Needs `--rpc-url` and `ANCHOR_CCTP_EVM_MINTER_KEY` | |
| `--rpc-url` | EVM RPC URL | |
| `--soroban-rpc-url` | Soroban RPC. Mainnet needs this or `SOROBAN_RPC_URL` | testnet public RPC |
| `--base-url` | Iris base URL (https, or localhost) | sandbox on testnet |
| `--store` | Idempotency store path | `.anchor-cctp/outbound.json` |
| `--dry-run` | Validate and print the plan | |

Stdout is the send result, with every bigint as a decimal string:

```json
{
  "idempotencyKey": "invoice-42",
  "status": "attested",
  "burnTxHash": "...",
  "cctpAmount": "1000000",
  "dustStroops": "0",
  "maxFee": "10000",
  "destinationDomain": 6
}
```

`message`, `attestation` and `mintTxHash` appear when available. An error prints JSON with `error`, `code` and `remediation`, and exits 1. CLI codes: `SECRET_FLAG_REFUSED`, `MISSING_SENDER_SECRET`, `INVALID_SENDER_SECRET`, `MISSING_EVM_MINTER_KEY`, `MISSING_RPC_URL`, `MISSING_SOROBAN_RPC_URL`, `INVALID_AMOUNT`, `UNSUPPORTED_MINT_CHAIN`, `MINT_CHAIN_MISMATCH`, `MINT_NETWORK_MISMATCH` (the `--mint` RPC chain is unknown, not the `--to-domain` chain, or on the wrong `--network`; all raised before the burn). Core error codes pass through.

Stellar cannot send Fast transfers, so there is no `--fast` flag. See [Outbound send](../core/send).
