# anchor-cctp init

For anchor operators: generate a valid `stellar.toml` CCTP block.

```bash
anchor-cctp init --domain 27 --usdc-issuer GBBD47IF6... --output ./stellar.toml
```

Replace `GBBD47IF6...` with your full Circle Stellar USDC issuer key starting with `G`.

| Flag | Use | Default |
|---|---|---|
| `--domain` | Stellar CCTP domain ID | `27` |
| `--usdc-issuer` | Circle Stellar USDC issuer, full `G...` key | from `--forwarder`, else testnet |
| `--forwarder` | Soroban forwarder contract, full `C...` ID | from `--usdc-issuer`, else testnet |
| `--dust-collector` | Dust sink account, full `G...` key | none |
| `--output` | Destination TOML path | `./stellar.toml` |

Circle's testnet and mainnet addresses are matched by network:

- Neither flag: testnet issuer and forwarder.
- One of Circle's issuers or forwarders: the other value comes from the same network.
- Issuer and forwarder from different networks: refused with `INVALID_CONFIG`.
- Custom issuer without `--forwarder`: refused with `INVALID_CONFIG`.
- Custom forwarder without `--usdc-issuer`: testnet issuer, with a `[WARN]` on stderr.
- Both set and either one custom: used as given.
- One of Circle's issuers with a forwarder that is not Circle's: written, with a `[WARN]` on stderr naming the expected forwarder. USDC sent to a wrong forwarder is stuck.
- `--domain` other than `27` (Stellar's CCTP domain): written, with a `[WARN]` on stderr.

Mainnet (writes the mainnet forwarder):

```bash
anchor-cctp init --usdc-issuer GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN --output ./stellar.toml
```

`--domain` must be an integer. Run `anchor-cctp init --help` for usage.

Stdout example:

```json
{ "success": true, "configBlock": "[[CURRENCIES]]\ncode = \"USDC\"...", "writtenPath": "./stellar.toml" }
```

The command checks every address with the StrKey checksum before it writes: the issuer and dust collector must be `G...` accounts and the forwarder a `C...` contract. If it rejects an address, confirm you pasted the full key with no line breaks or mistyped characters. The published schema lives in [SEP-CCTP](../sep/overview).

If `--output` points outside the current directory, confirm the path first to avoid overwriting an unrelated file.

Next: [verify](./verify) to check a burn.
