# Changelog

All notable changes to `@anchor-cctp/core-sdk` and `@anchor-cctp/cli` are documented here.
(`@anchor-cctp/relay` is scheduled for Week 3 release `1.0.0`.)

## [1.3.0] - 2027-01-02

Phase 2 Week 2 release — includes all Week 1 Circle CCTP v2 parity features, Week 2 outbound `send()` support, and hardening fixes verified on `main`.

### Added
- **Outbound CCTP (`send()`)** (`@anchor-cctp/core-sdk` & `@anchor-cctp/cli`):
  - Stellar-to-EVM `deposit_for_burn` / `deposit_for_burn_with_hook` planning and XDR builder with 7-to-6 BigInt decimal conversion and sub-stroop dust reporting.
  - Persistent idempotency store (`FileOutboundStore`) with `pending -> burned -> attested -> minted` state transitions so retries never double-burn.
  - `createEvmMinter` with chain allow-list checks and idempotent already-minted handling for used nonces.
  - `anchor-cctp send` CLI command with `--dry-run`, `--mint`, JSON stdout, secret-flag refusal, and URL redaction.
  - Typed outbound errors (`FastTransferUnsupportedError`, `DestinationNotSupportedError`, `BurnFailedError`, `IdempotencyConflictError`, `DestinationMintError`).
- **Circle CCTP v2 Parity** (carried forward from unpublished `1.1.0`/`1.2.0` scope):
  - Non-EVM source transaction normalization (Solana domain 5, Sui domain 8, Aptos, Starknet) with internal base58 decoding and domain-prefixed replay keys.
  - `ACTP` `hookData` TLV metadata encode/decode (`encodeHookData`, `decodeHookData`), `anchor-cctp hook encode|decode`, and `ReceiveResult.hook.metadata`.
  - Fast Transfer fee sizing (`resolveMaxFee`), `fetchFastBurnAllowance`, finality/fee reporting, `transfer.degraded` event (`onDegraded`), and `fastSource` registry flags.
  - `anchor-cctp verify` parity for non-EVM hashes, finality, fee, and decoded hook metadata; `anchor-cctp --version` / `-v`.
- **Pre-burn Safety & Observability**:
  - Circle fee/allowance preflight before planning Fast burns, message expiry checks against Stellar latest ledger, and `onSettled` events enriched with `burnTxHash` and `hook`.
  - `anchor-cctp init` StrKey checksum/type and network forwarder validation.

### Fixed
- Upgraded `ws` override to `8.23.4` and pinned `viem` to `2.58.19` to resolve high-severity `ws` DoS advisories (`npm audit --omit=dev` clean: 0 vulnerabilities).
- Fixed Windows NTFS cross-process `FileReplayStore` races by closing the temp descriptor before `renameSync` in `json-record-file.ts` and retrying transient `EPERM`/`EACCES` lock contention with BigInt inode checks in `file-lock.ts`.
- Hardened `FileReplayStore` locking, attestation timeout/abort error reporting, and burn-outcome preservation when submission results are unknown.

## [1.1.0] - 2026-12-09 (GitHub Release only; superseded on npm by 1.3.0)

- Initial CCTP v2 parity tag (`v1.1.0`). npm publish was not triggered before trusted publishing CI landed; all contents are shipped in `1.3.0`.

## [1.0.2] - 2026-11 (CLI patch) / [1.0.1] - 2026-11 (Core SDK patch)

- Published v1.0 baseline on npm (`@anchor-cctp/core-sdk@1.0.1`, `@anchor-cctp/cli@1.0.2`) for single-call inbound USDC deposits on Stellar.
