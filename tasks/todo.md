# Todo: AnchorCCTP Phase 2

Plan: `tasks/plan.md` · Spec: `tasks/SPEC-phase2.md` · Check: `bash tasks/plan_verify.sh <ID>`
Sizes: XS = 1 file, S = 1–2, M = 3–5. A task is done when its check prints PASS and spec §8 holds.

## Phase Z: Scope and baseline (D1)

### Z1: Amend PRD for Phase 2 scope (Dev B, XS)
- [x] `docs/PRD.md` gains `## 14. Phase 2 (Instaward 2)`, which moves outbound, Hook Relay and CCTP Hooks out of §4.2 and carries the SOW out-of-scope list
- [x] AGENTS.md §2 money-moving dirs include `send/`, `hooks/` and `relay/src/dispatch/`

**Files:** `docs/PRD.md`, `AGENTS.md` · **Deps:** none

### Z2: Record the baseline (Dev A, XS)
- [x] `docs/evidence/phase2/00-baseline.md` has the commit, core `Lines` % and test count from `npm run test -- --coverage`
- [x] `tasks/plan.md` Baseline section filled

**Deps:** Q4 resolved

### Z3: Confirm test seams (both, MANUAL)
- [x] Juen approves spec §7 seams S1–S6, or edits them (Approved 2026-12-16)

## Phase P: CCTP v2 parity (W1)

### X0: Publish the v1.1.0 baseline (both, by D5, before X1)
- [ ] From tag `v1.1.0` (`3e23e2d`): run the full gate, then `npm publish` for `@anchor-cctp/core-sdk` and `@anchor-cctp/cli`
- [ ] `npm view` shows `1.1.0` for both

**Deps:** none · **Note:** publishing is outward-facing; a person runs it

### P1: Spike: Iris hash format, domains 5 and 8 (Dev A, ≤2 h)
- [x] Iris sandbox queried with a real Solana Devnet signature and a real Sui testnet digest
- [x] Spec §4.1 gets a line `Iris-confirmed YYYY-MM-DD: …`, and the recorded responses are saved as fixtures under `packages/core/test/fixtures/iris/`

**Deps:** none

### P2: Normalise non-EVM burn hashes (Dev A, M)
- [x] `normalizeSourceTxHash` matches every row of spec §4.1, and a wrong length per type throws `InvalidSourceTxHashError`
- [x] Base58 is decoded internally, with no new dependency
- [x] `normalizeBurnTxHash` is still exported, unchanged, and documented as EVM-only (prefer normalizeSourceTxHash)

**Files:** `core/src/source-tx.ts`, `core/src/internal/base58.ts`, `core/src/errors/index.ts`, `core/test/source-tx.test.ts`, `core/test/internal/base58.test.ts`, `core/src/index.ts` · **Deps:** P1

### P3: Receive a Solana-sourced transfer (Dev A, M)
- [x] `receive()` with a source-5 burn and the recorded Iris fixture settles
- [x] A second `receive()` of the same signature throws `ReplayTransferError`
- [x] An existing v1 `FileReplayStore` fixture with EVM keys still blocks replays

**Files:** `core/src/receive.ts`, `core/src/replay/file-store.ts`, `core/test/receive.test.ts`, `core/test/replay/file-store.test.ts` · **Deps:** P2

### Checkpoint P-a
- [x] `bash tasks/plan_verify.sh P2 P3` all PASS, and the full gate is green (`main` `105ac76`, 2026-12-16)

### P4: hookData metadata encode/decode (Dev A, M)
- [x] Every TLV type round-trips. Over-limit, duplicate and >1 KiB inputs throw `HookDataError`
- [x] With metadata, the first `32+L` bytes equal `buildCctpForwarderHookData` output, and its v1 output is unchanged
- [x] Malformed or foreign envelopes decode to `metadata: undefined` without throwing, and unknown types are kept

**Files:** `core/src/hooks/index.ts`, `core/test/hooks.test.ts`, `core/src/evm/hook.ts`, `core/src/errors/index.ts`, `core/src/index.ts` · **Deps:** none

### P5: `receive()` returns decoded hook metadata (Dev A, S)
- [x] `ReceiveResult.hook.metadata` equals the metadata encoded into the fixture burn
- [x] Existing `ReceiveResult` fields are unchanged

**Files:** `core/src/receive.ts`, `core/test/receive.test.ts` · **Deps:** P3, P4

### P6: Report executed finality and fee, and degradation (Dev A, M)
- [x] `ReceiveResult.finality` and `.fee` come from the attested frame (Fast and Standard fixtures)
- [x] An Iris `delayReason: insufficient_fee` emits `transfer.degraded` (emitter key `onDegraded`) once and polling continues to settle

**Files:** `core/src/receive.ts`, `core/src/attestation/index.ts`, `core/src/events/index.ts`, `core/test/receive.test.ts`, `core/test/attestation.test.ts` · **Deps:** P5

### P7: Fee sizing and Fast allowance (Dev A, M)
- [x] `resolveMaxFee` sizes fees with exact decimal math and rounds up: `(1_000_000n, 1.34, { bufferBps: 0 })` → `134n`; existing default +1 bp buffer results unchanged. No `number` touches an amount
- [x] `fetchFastBurnAllowance` parses the recorded response and fails closed on bad data
- [x] A Fast plan above the allowance throws `FastTransferUnavailableError`

**Files:** `core/src/evm/burn.ts`, `core/src/attestation/fees.ts`, `core/src/errors/index.ts`, `core/test/evm/burn.test.ts`, `core/test/attestation/fees.test.ts`, `core/src/index.ts` · **Deps:** none · **Note:** Keep `resolveMaxFee` backward-compatible with `opts?: { bufferBps?: number }`. P4 and P7 both touch `errors/index.ts`, so do them in sequence

### Checkpoint P-b
- [x] `bash tasks/plan_verify.sh P4 P5 P6 P7` all PASS, and core coverage ≥90%

### P8: Fast-source registry flag (Dev B, XS)
- [x] Every `DomainMeta` defines `fastSource`, and domain 27 is `false`

**Files:** `core/src/domains/index.ts`, `core/test/domains.test.ts` · **Deps:** none

### P9: CLI `verify` parity (`listen` takes no burn hash, so it is unchanged) (Dev B, M)
- [x] `verify --source-domain 5 <sig>` accepts a Solana signature
- [x] stdout JSON includes `finality`, `fee` and `hook`, and `domains` includes `fastSource` and `networkType`
- [x] A bad hash prints JSON on stdout with the error `code` (human line on stderr) and exits non-zero

**Files:** `cli/src/commands/{verify,hook}.ts`, `cli/test/domains.test.ts`, `cli/test/verify.test.ts` · **Deps:** P3, P6, P8

### P10: CLI `hook encode|decode` (Dev B, S)
- [x] `hook encode --forward-recipient G… --memo x` then `hook decode <hex>` gives back the same metadata as JSON

**Files:** `cli/src/commands/hook.ts`, `cli/src/index.ts`, `cli/test/hook.test.ts` · **Deps:** P4

### P11: Parity docs (Dev B, M)
- [x] `docs/SEP-CCTP.md` documents the `ACTP` envelope and the trust rule
- [x] The parity spec, `docs/api-reference.md` and the `apps/docs` pages cover non-EVM sources, Fast reporting and hooks

**Deps:** P2–P10

### X1: Release 1.2.0 (both, D5)
- [ ] The full gate is green, the coverage report is saved to `docs/evidence/phase2/d1-coverage.txt`, and `CHANGELOG.md` is created/updated (with `1.1.0` published as baseline)
- [ ] `npm view` shows `1.2.0` for `@anchor-cctp/core-sdk` and `@anchor-cctp/cli`

### Checkpoint P-c (W1 exit)
- [ ] P1–P11 and X1 all PASS. Review with Juen before W2

## Phase S: Outbound `send()` (W2)

### S1: Spike: outbound addresses and Iris (Dev A, ≤3 h)
- [x] The Stellar testnet and mainnet `TokenMessengerMinterV2` IDs, the USDC SAC and the EVM `MessageTransmitterV2` addresses are pinned, each with its source URL and date
- [x] The Iris query for a source-27 hash is confirmed and a recorded response is saved as a fixture

**Files:** `core/src/send/addresses.ts`, `core/test/send/addresses.test.ts`, `core/test/fixtures/iris/` · **Deps:** none

### S2: Outbound errors (Dev A, S)
- [x] The five outbound errors from spec §4.5 (`FastTransferUnsupportedError`, `DestinationNotSupportedError`, `BurnFailedError`, `IdempotencyConflictError`, `DestinationMintError`) have stable `code` values and a non-empty `remediation`

**Files:** `core/src/errors/index.ts`, `core/test/errors.test.ts` · **Deps:** none

### S3: Outbound store (Dev A, M)
- [x] The states run pending → burned → attested → minted, and a reused key with a different param fingerprint throws `IdempotencyConflictError`
- [x] An unreadable store throws `ReplayStoreError`, and a killed write leaves the last good state readable

**Files:** `core/src/send/store.ts`, `core/src/send/file-store.ts`, `core/test/send/store.test.ts`, `core/test/send/file-store.test.ts` · **Deps:** S2

### Checkpoint S-a
- [x] `bash tasks/plan_verify.sh S1 S2 S3` all PASS

### S4: Pure burn plan and XDR (Dev A, M)
- [x] `planSend` given `10_000_009n` stroops burns `10_000_000n` stroops (`cctpAmount` `1_000_000n`) and reports dust `9n`
- [x] The XDR calls `deposit_for_burn` (8 args) without metadata and `deposit_for_burn_with_hook` (9 args) with metadata, in Circle's argument order (spec §4.4), with `min_finality_threshold` 2000 and `max_fee` = `maxFee × 10` stroops. EVM and base58 recipients become bytes32, and a zero recipient is refused
- [x] When the USDC allowance for TokenMessengerMinterV2 is below the burn amount, the plan includes an `approve` step first
- [x] Destination 27, unknown domains, zero, negative or overflow amounts, and `maxFee >= cctpAmount` all throw typed errors

**Files:** `core/src/send/plan.ts`, `core/src/send/xdr.ts`, `core/test/send/plan.test.ts`, `core/test/send/xdr.test.ts` · **Deps:** S1, S2

### S5: `send()` orchestration (Dev A, M)
- [x] With recorded Soroban and Iris fakes, `send()` returns `status: 'attested'` with the message and attestation, and emits `onSendBurned` then `onSendAttested` (emitter keys follow the existing `onX` convention)
- [x] With the store already at `burned`, `send()` resumes polling and submits no second `deposit_for_burn`
- [x] `mode: 'fast'` throws `FastTransferUnsupportedError` before any write

**Files:** `core/src/send/index.ts`, `core/test/send.test.ts`, `core/src/index.ts` · **Deps:** S3, S4, P8

### S6: EVM destination minter (Dev B, S)
- [x] `createEvmMinter` calls `receiveMessage(message, attestation)` on the pinned transmitter and refuses chainIds outside the allowlist
- [x] A nonce-already-used revert resolves as already minted, and other reverts throw `DestinationMintError`

**Files:** `core/src/evm/minter.ts`, `core/test/evm-minter.test.ts` · **Deps:** S1, S2

### Checkpoint S-b
- [x] `bash tasks/plan_verify.sh S4 S5 S6` all PASS, core coverage ≥90%, and the AGENTS.md §2 checklist is done for `send/`

### S7: CLI `anchor-cctp send` (Dev B, M)
- [x] Success prints the `SendResult` JSON on stdout with bigints as strings, and `--dry-run` never submits
- [x] A secret passed as a flag is refused. A missing `ANCHOR_CCTP_SENDER_SECRET`, or `--mint` without its key or RPC, prints `{error, code, remediation}` on stdout plus an `[ERROR]` line on stderr, and exits non-zero (spec §4.6)

**Files:** `cli/src/commands/send.ts`, `cli/src/index.ts`, `cli/test/send.test.ts`, `packages/cli/README.md` · **Deps:** S5, S6

### S8: Testnet outbound receipt (Dev B)
- [ ] `npm run testnet:send` sends 1 USDC from Stellar testnet to Base Sepolia with `--mint`
- [ ] `docs/evidence/phase2/d2-outbound-testnet.md` holds the CLI JSON, the Stellar burn hash, the EVM mint hash and both explorer links

**Status:** `scripts/testnet-send.ts` and `npm run testnet:send` exist (`a160d0d`); the funded run is still owed.
**Files:** `scripts/testnet-send.ts`, `package.json` · **Deps:** S7, wallets funded

### S9: Outbound docs (Dev B, M)
- [x] The core README has a runnable `send()` example (npm install to a sent transfer in under 15 min)
- [x] `docs/SEP-CCTP.md`, `docs/api-reference.md` and `apps/docs` cover outbound

**Deps:** S5–S7

### X2: Release 1.3.0 (both, D10)
- [ ] The full gate is green and the coverage is saved. `npm view` shows `1.3.0` for core-sdk and cli

### Checkpoint S-c (W2 exit)
- [ ] S1–S9 and X2 all PASS. Review with Juen

## Phase R: Hook Relay (W3)

### R0: Decide relay hosting (Juen, by D10)
- [x] Spec Q1 records the host (Decided 2026-12-16: DomaiNesia Cloud VPS Lite 1GB, 1 year)

### R1: Spike: Anchor Platform RPC (Dev A, ≤2 h)
- [x] Spec §4.7 names the AP version and confirmed method params, and an example request/response is saved under `packages/relay/test/fixtures/anchor-platform/`
- [x] Note: names and accepted tx kinds are already verified against AP 5.0.2 (spec §4.7, §11). R1 fixture saved and verified in `packages/relay/test/fixtures/anchor-platform/`

### R2: Scaffold `packages/relay` (Dev A, M)
- [x] `@anchor-cctp/relay` has pinned deps and a jest project at a 90% threshold, and is included in the root `lint`, `typecheck`, `test`, `pretest` and `jest.config.js`
- [x] `core` has no import from `relay`

**Files:** `packages/relay/{package.json,tsconfig.json,jest.config.js,src/index.ts}`, root `package.json`, `jest.config.js` · **Deps:** none

### Checkpoint R-a
- [x] `npm run test` runs the relay suite, and R1 and R2 PASS

### R3: Signed webhook for an ingested transfer (Dev A, M)
- [x] `relay.ingest(transfer)` POSTs the v1 body with `webhook-id`, `webhook-timestamp` and `webhook-signature` to a local receiver, and `verifyWebhookSignature` accepts it
- [x] A tampered body or a stale timestamp fails verification

**Files:** `relay/src/normalize.ts`, `relay/src/dispatch/signature.ts`, `relay/src/dispatch/webhook.ts`, `relay/test/webhook.test.ts`, `relay/schemas/settled-transfer.v1.json` · **Deps:** R2

### R4: Retries, dead-letter, persistent log (Dev A, M)
- [x] 5xx, 408 and 429 retry with jittered backoff, honouring `Retry-After`, up to 8 attempts. Any other 4xx is dead at once
- [x] After a restart the log is rebuilt and the same `transferId:routeId` keeps its deliveryId with no second delivery. Headers and secrets are never written

**Files:** `relay/src/retry.ts`, `relay/src/log/file.ts`, `relay/test/retry.test.ts`, `relay/test/log.test.ts` · **Deps:** R3

### R5: Webhook URL safety (Dev A, S)
- [x] URLs outside the allowlist, or `http` without `allowInsecureLocalhost`, are refused at config load. Redirects are not followed

**Files:** `relay/src/config.ts`, `relay/test/config.test.ts` · **Deps:** R3

### Checkpoint R-b
- [x] `bash tasks/plan_verify.sh R3 R4 R5` all PASS

### R6: SEP-6/24 trigger (Dev A, M)
- [x] An inbound transfer with `anchorTransactionId` sends `notify_onchain_funds_sent` (deposit) with the mint tx as `stellar_transaction_id`, matching the R1 fixture. Outbound transfers never call AP
- [x] Without an `anchorTransactionId`, the route's webhook fires and SEP never does

**Files:** `relay/src/dispatch/sep.ts`, `relay/src/router.ts`, `relay/test/sep.test.ts` · **Deps:** R1, R4

### R7: Sources (Dev A, M)
- [x] Core `receive()`/`send()` events and Soroban forwarder events (recorded fixture) both become `SettledTransfer`. The Soroban cursor resumes after a restart
- [x] The same transfer seen by two sources gives one delivery per route

**Files:** `relay/src/sources/{core,forwarder}.ts`, `relay/test/sources.test.ts` · **Deps:** R3

### R8: Server and bin (Dev A, M)
- [x] The endpoints in spec §4.7 work, and requests without a bearer token get 401
- [x] `anchor-cctp-relay start --config` gives an actionable error for each bad config field

**Files:** `relay/src/server.ts`, `relay/src/bin.ts`, `relay/test/server.test.ts` · **Deps:** R4, R7

### R9: Operator runbook (Dev B, S)
- [x] `docs/relay-runbook.md` covers install, config, secrets and rotation, hosting, redelivering dead letters, the receiver verification snippet and an incident checklist

### X3: Release relay 1.0.0 (Dev A, D15)
- [ ] Relay coverage ≥90% is saved and `docs/evidence/phase2/d3-relay-log.jsonl` is captured. `npm view @anchor-cctp/relay version` → `1.0.0`

### Checkpoint R-c (W3 exit)
- [ ] R0–R9 and X3 all PASS. Review with Juen

## Phase D: E2E demo and evidence (W4)

### D1: Demo Outbound panel (Dev B, M)
- [ ] `POST /api/send/initiate` returns unsigned `deposit_for_burn` XDR. Freighter signs it, then `submit` and `status` track it
- [ ] The panel previews dust and fee and accepts a memo. Demo security tripwires still pass

**Status:** API, panel and in-browser EVM-wallet mint are built on `feat/demo-outbound-panel` (`bd757a6`..`271dd7a`, Bridge Kit flow: approve if short → burn → attestation → mint signed by the user's EVM wallet). `plan_verify.sh D1` PASS and demo vitest 283/283, all against fakes. Still owed: a live testnet run of initiate → Freighter → submit → status → MetaMask mint (the local real-mode `initiate` probe could not reach the Iris sandbox from the agent sandbox).
**Files:** `apps/demo/server/handlers.ts`, `apps/demo/server/handlers.test.ts`, `api/send/{initiate,submit,status}.ts`, an `apps/demo/src` panel component · **Deps:** S5

### D2: Demo Relay panel and sink (Dev B, M)
- [x] `api/relay/sink` rejects unsigned or tampered webhooks and stores the last N verified deliveries
- [x] The Relay panel streams the delivery log over SSE with a signature-verified badge and decoded hookData

**Deps:** R8

### D3: Deploy the relay (Dev A)
- [x] `$RELAY_URL/health` returns 200, and `/deliveries` without a token returns 401 (`https://relay.anchorcctp.dev`)

**Deps:** R0, X3

### Checkpoint D-a
- [x] `bash tasks/plan_verify.sh D1 D2 D3` all PASS

### D4: E2E run (Dev A)
- [ ] `scripts/e2e-phase2.ts` runs an inbound transfer with a memo (webhook and SEP callback), then an outbound send with a memo and mint (webhook). All 4 deliveries succeed (`--local` harness implemented and passing; live funded run pending)
- [ ] The output is saved to `docs/evidence/phase2/d4-e2e.md`, and Juen watches one run

**Deps:** D1–D3

### D5: Docs site (Dev B, S)
- [x] `apps/docs` has outbound, hooks and relay pages, and `packages/relay/README.md` has a runnable example

### X4: Production demo (both, D19)
- [ ] `https://anchorcctp.dev` returns 200, and Juen confirms the Outbound and Relay panels work live

### X5: Evidence pack (both, D20)
- [ ] `docs/evidence/phase2/README.md` maps each SOW §6.1 row to its npm versions, coverage files, tx hashes, screenshots and the video URL
- [ ] The walkthrough video is recorded

### Checkpoint D-b (SOW complete)
- [ ] `bash tasks/plan_verify.sh` shows FAIL 0, every MANUAL signed off, and every SOW §6.2 row is "Evidence Present"
