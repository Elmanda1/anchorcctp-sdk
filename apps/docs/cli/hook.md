# anchor-cctp hook

For ops staff: build or read the hookData of a burn. This command works offline and moves no funds.

```bash
anchor-cctp hook encode --route-id demo
anchor-cctp hook decode 0x414354500103000464656d6f
```

`encode` flags:

| Flag | Use |
|---|---|
| `--forward-recipient` | Stellar `G`, `C`, or `M` address for Circle's forwarder segment |
| `--memo` | Text memo, 1 to 28 bytes |
| `--memo-id` | Numeric memo, decimal integer up to 2^64-1 |
| `--memo-hash` | 32-byte hash memo, hex |
| `--anchor-tx-id` | Anchor transaction ID, 1 to 64 bytes |
| `--route-id` | Route ID, `a-z`, `0-9`, `-`, 1 to 32 characters |
| `--opaque` | Opaque bytes, hex, 1 to 256 bytes |

Use at most one of `--memo`, `--memo-id`, and `--memo-hash`.

Stdout for `encode --route-id demo`:

```json
{ "hookData": "0x414354500103000464656d6f" }
```

Stdout for `decode`:

```json
{
  "metadata": { "routeId": "demo" },
  "unknownEntries": [],
  "raw": "0x414354500103000464656d6f"
}
```

Memo ids print as decimal strings. Hashes and opaque bytes print as `0x` hex. An error prints JSON with `error`, `code`, and `remediation`, and exits 1.

Remember that the burner chose the hookData. See [Hooks](../core/hooks) for the trust rule.
