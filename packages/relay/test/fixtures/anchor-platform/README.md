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
