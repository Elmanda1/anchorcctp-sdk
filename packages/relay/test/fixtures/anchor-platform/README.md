# Anchor Platform fixtures

Source: https://developers.stellar.org/docs/platforms/anchor-platform/api-reference/platform/rpc/methods/notify_onchain_funds_sent
(the page's "Example" request and "Result" blocks, copied verbatim; read 2026-12-21).

- `notify_onchain_funds_sent.request.json` is the single JSON-RPC request object.
- `notify_onchain_funds_sent.response.json` is the documented result.

Notes from the SEP-6 integration guide
(https://developers.stellar.org/docs/platforms/anchor-platform/sep-guide/sep6/integration, read 2026-12-21):

- The guide sends Platform API requests as a JSON **array** (a batch of JSON-RPC requests). A single-element array is therefore what the relay sends, and it accepts an array or an object back.
- Platform API auth is either an `X-Api-Key` header or `Authorization: Bearer <JWT>`, chosen by `PLATFORM_API_AUTH_TYPE` (`api_key` or `jwt`).
- The Anchor Platform version the demo anchor runs is unconfirmed.

`get_transaction` fixtures (used to bind a SEP notification to the Anchor Platform transaction):

- Source: https://developers.stellar.org/docs/platforms/anchor-platform/api-reference/platform/rpc/methods/get_transaction
  (the page's "Example" request and "Result" blocks, copied verbatim; read 2026-12-21).
- The documented request names its parameter `id`, not `transaction_id` (which `notify_onchain_funds_sent` uses). The relay follows the docs.
- The documented example is a SEP-31 `receive`, so it has no top-level `destination_account`. The docs list top-level `destination_account` and `amount_out` for the Transaction object, and the `notify_onchain_funds_sent` result above shows a deposit carrying `destination_account`. The relay's tests derive deposit records from this fixture by overriding `kind`, `status`, `amount_out` and `destination_account`.
