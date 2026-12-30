# SEP and Anchor Platform

For anchors running SEP-6/24 on Anchor Platform: settle a deposit automatically when its CCTP transfer lands.

Add a `sep` block with adapter `anchor-platform` to the relay config. For an inbound transfer whose hook carries an `anchorTransactionId`, the relay calls Anchor Platform's `notify_onchain_funds_sent` with `stellar_transaction_id` set to the mint transaction. The webhook routes still receive the same transfer. Outbound transfers never go to Anchor Platform.

```json
"sep": {
  "adapter": "anchor-platform",
  "url": "https://platform.anchor.example/rpc",
  "authType": "api_key",
  "authEnv": "AP_PLATFORM_KEY",
  "usdcIssuer": "G..."
}
```

`authType` is `api_key` (sent as `X-Api-Key`) or `jwt` (sent as a bearer token) and must match `PLATFORM_API_AUTH_TYPE`. A `callback` adapter instead sends the signed webhook to your own handler.

## The binding check

The `anchorTransactionId` is chosen by whoever burns the USDC, so it proves nothing. Before notifying, the relay calls `get_transaction` and requires a `deposit` or `deposit-exchange` in `pending_anchor` or `pending_stellar`, whose `destination_account` equals the recipient and whose `amount_out` is exactly the settled amount of `stellar:USDC:<usdcIssuer>`. One transfer may claim one Anchor Platform transaction; the claim survives restarts.

A failure dead-letters the delivery as `ap_binding_mismatch:<field>`. Treat that as a possible attack and investigate before redelivering. See [Operating the relay](./operating).
