# Implementation Plan: AnchorCCTP Phase 2 (Instaward 2)

Source spec: `tasks/SPEC-phase2.md`
Task list: `tasks/todo.md` · Checks: `tasks/plan_verify.sh`

## Overview

This is a 30-day release with three deliverables. Days are relative, D1 to D20.
- **W1:** CCTP v2 parity. Non-EVM sources, hookData metadata, and Fast finality and fee reporting.
- **W2:** outbound `send()`, Stellar → EVM.
- **W3:** `@anchor-cctp/relay`, which sends signed webhooks and SEP-6/24 triggers.
- **W4:** the anchorcctp.dev E2E demo and the evidence pack.

Two devs work in parallel lanes with disjoint files. Each task is one vertical slice, small or medium, touching at most 5 files. A task is done when its check in `tasks/plan_verify.sh` prints PASS and the spec §8 Definition of Done holds.

## Architecture Decisions

- **hookData metadata goes after the forwarder segment.** Circle's forwarder ignores trailing bytes (spec §4.2), so the existing inbound path is unchanged byte for byte.
- **Non-EVM replay keys are domain-prefixed, and EVM keys keep the v1 format.** Existing replay stores stay valid.
- **`send()` writes its idempotency record before burning.** A retry resumes, so double burns are impossible.
- **Solana minting is an interface, not a dependency.** The SOW needs one EVM *or* Solana receipt, and we deliver EVM.
- **The relay is a separate package that notifies only.** It depends on `core`, holds no keys, and signs with Standard Webhooks HMAC.
- **Pure functions sit inside the boundaries, with thin shells outside** (spec §5). Most tests hit the pure seams, which makes them fast.
- **Spikes come first** (P1, S1, R1). Each one confirms an external fact before the code that depends on it.
- **No unproven fact in a task.** Any expected value, error name, wire format or contract behaviour written into `todo.md` or a brief comes from running the code or from a source cited in spec §10–§11. If it can't be proven yet, the task says "unconfirmed" and depends on a spike.

## Lanes

| Week | Dev A | Dev B |
|---|---|---|
| W1 | P1–P7 (`core`: source-tx, hooks, receive, attestation) | P8–P11 (`domains`, `evm/burn`, CLI, docs) |
| W2 | S1–S5 (`core/send`, errors) | S6–S9 (`evm/minter`, CLI `send`, receipt, docs) |
| W3 | R1–R8 (`packages/relay`) | D1, R9 (demo outbound, runbook) |
| W4 | D3, D4 (deploy relay, E2E) | D2, D5 (relay panel and sink, docs site) |

Only Dev A edits `errors/index.ts`: P2, P4 and P7 did (git log), and S2 will.

## Task List

Each task's acceptance criteria and files are in `tasks/todo.md`. The **Checks** table at the end says what proves each one.

### Phase Z: Scope and baseline (D1)
- Z1 Amend the PRD to admit the Phase 2 scope
- Z2 Record the baseline coverage and test count
- Z3 Confirm the test seams (spec §7) with Juen

### Phase P: CCTP v2 parity (W1, D1–D5)
- X0 Publish the already-tagged `v1.1.0` baseline (`core-sdk@1.1.0`, `cli@1.1.0`) so Phase 2 versions start from a published base
- P1 Spike: Iris hash format for domains 5 and 8
- P2 An anchor can normalise Solana, Sui, Aptos and Starknet burn hashes
- P3 An anchor can receive a Solana-sourced transfer without breaking v1 replay keys
- **Checkpoint P-a**
- P4 An integrator can put anchor metadata into hookData and read it back
- P5 `receive()` returns the decoded hook metadata from the attested frame
- P6 `receive()` reports executed finality and fee, and emits `transfer.degraded` (emitter key `onDegraded`)
- P7 The burn planner sizes `maxFee` without floats and refuses Fast over allowance
- **Checkpoint P-b**
- P8 The domain registry says which sources support Fast
- P9 CLI `verify` handles non-EVM hashes and prints finality, fee and hook
- P10 CLI `hook encode|decode`
- P11 Parity docs updated
- X1 Publish `core-sdk@1.2.0` and `cli@1.2.0` (after baseline `1.1.0` npm publish)
- **Checkpoint P-c (W1 exit)**

### Phase S: Outbound `send()` (W2, D6–D10)
- S1 Spike: pin the Stellar TokenMessengerMinterV2, USDC SAC and EVM MessageTransmitterV2 addresses, and the Iris source-27 query
- S2 Outbound errors with stable codes
- S3 Outbound store that keeps the idempotency state machine across crashes
- **Checkpoint S-a**
- S4 Pure `deposit_for_burn` plan and XDR builder, including dust split
- S5 `send()` burns and returns an attested message, and resumes without re-burning
- S6 `createEvmMinter` completes the mint on EVM
- **Checkpoint S-b**
- S7 CLI `anchor-cctp send`
- S8 A testnet Stellar → Base Sepolia receipt saved as evidence
- S9 Outbound docs and runnable README example
- X2 Publish `core-sdk@1.3.0` and `cli@1.3.0`
- **Checkpoint S-c (W2 exit)**

### Phase R: Hook Relay (W3, D11–D15)
- R0 Decision: relay hosting (spec Q1)
- R1 Spike: Anchor Platform RPC method names and params
- R2 Scaffold the `packages/relay` package and wire it into the root gates
- **Checkpoint R-a**
- R3 An ingested transfer produces a signed webhook that receivers can verify
- R4 Failed deliveries retry with backoff and dead-letter, and the log survives a restart
- R5 Webhook URLs are restricted to an https allowlist with no redirects
- **Checkpoint R-b**
- R6 A transfer with `anchorTransactionId` triggers the SEP-6/24 Anchor Platform RPC
- R7 Sources: the core event emitter and the Soroban forwarder events, with persisted cursor and dedupe
- R8 HTTP server and bin: health, deliveries, SSE, redeliver, ingest
- R9 Operator runbook
- X3 Publish `relay@1.0.0`
- **Checkpoint R-c (W3 exit)**

### Phase D: E2E demo and evidence (W4, D16–D20)
- D1 Demo Outbound panel: the API builds unsigned `deposit_for_burn` XDR for Freighter
- D2 Demo Relay panel, plus a sink that verifies HMAC
- D3 Relay deployed and healthy
- **Checkpoint D-a**
- D4 E2E run: inbound and outbound with hookData, relay webhook and SEP callback delivered
- D5 Docs site pages for outbound, hooks and relay
- X4 anchorcctp.dev production shows the Outbound and Relay panels
- X5 Evidence pack maps every SOW §6.1 row, including the video
- **Checkpoint D-b (SOW complete)**

## Checks

| ID | Proves | Tool |
|---|---|---|
| Z1 | PRD has a Phase 2 section, and AGENTS.md §2 lists `send/` | grep |
| Z2 | Baseline file records coverage and test count | grep |
| Z3 | Seams confirmed | MANUAL |
| X0 | npm shows 1.1.0 for core-sdk and cli | npm view |
| P1 | Spec §4.1 carries an Iris-confirmed note | grep |
| P2 | `normalizes base58 Solana signatures and Sui digests` | jest -t |
| P3 | `receives a Solana-sourced transfer and refuses its replay` + `keeps v1 replay keys for EVM sources` | jest -t |
| P4 | `round-trips anchor metadata through hookData` + `keeps the forwarder segment byte-identical when metadata is appended` | jest -t |
| P5 | `receive returns decoded hook metadata` | jest -t |
| P6 | `reports executed finality and fee from the attested frame` + `emits transfer.degraded on insufficient_fee and keeps polling` | jest -t |
| P7 | `resolveMaxFee rounds fractional bps up without floats` + `refuses a fast burn above the remaining allowance` | jest -t |
| P8 | `marks Stellar as not a fast source` | jest -t |
| P9 | `verify accepts a Solana signature and prints finality fee and hook` | jest -t |
| P10 | `hook decode prints metadata as JSON` | jest -t |
| P11 | `docs/SEP-CCTP.md` documents the `ACTP` envelope | grep |
| X1 | npm shows 1.2.0 for core-sdk and cli | npm view |
| S1 | Pinned TokenMessengerMinterV2 constant with a source comment | grep |
| S2 | `outbound errors expose stable codes` | jest -t |
| S3 | `rejects a reused idempotency key with different params` + `fails closed when the outbound store is unreadable` | jest -t |
| S4 | `burns whole micro-USDC and reports dust` + `builds deposit_for_burn in Circle argument order` | jest -t |
| S5 | `send resumes after a crash without a second burn` + `send refuses fast mode from Stellar` | jest -t |
| S6 | `treats a used nonce as already minted` | jest -t |
| S7 | `send prints SendResult JSON on stdout` + `send refuses a secret passed as a flag` | jest -t |
| S8 | Receipt file has a Stellar burn hash and an EVM mint hash | grep |
| S9 | Core README has a `send(` example | grep |
| X2 | npm shows 1.3.0 for core-sdk and cli | npm view |
| R0 | Spec Q1 records the hosting decision | grep |
| R1 | Spec §4.7 names the AP version, and a recorded AP request/response fixture exists | grep + file |
| R2 | jest projects include relay, and core never imports relay | grep |
| R3 | `delivers a signed webhook for an ingested transfer` + `verifyWebhookSignature rejects a tampered body` | jest -t |
| R4 | `dead-letters a 4xx without retry` + `keeps the deliveryId stable across restart` | jest -t |
| R5 | `refuses a webhook URL outside the allowlist` | jest -t |
| R6 | `fires notify_onchain_funds_sent for an inbound deposit` + `falls back to the webhook without an anchorTransactionId` | jest -t |
| R7 | `deduplicates a transfer seen by two sources` | jest -t |
| R8 | `rejects deliveries requests without a bearer token` | jest -t |
| R9 | Runbook has the redeliver and secret-rotation sections | grep |
| X3 | npm shows relay 1.0.0 | npm view |
| D1 | `send initiate returns unsigned deposit_for_burn XDR` | vitest -t |
| D2 | `relay sink rejects an unsigned webhook` | vitest -t |
| D3 | `$RELAY_URL/health` is 200 and `/deliveries` without a token is 401 | curl |
| D4 | E2E evidence shows 4 succeeded deliveries | grep + MANUAL |
| D5 | Docs site has outbound and relay pages | grep |
| X4 | anchorcctp.dev is 200, and the panels render | curl + MANUAL |
| X5 | Evidence README links every SOW row, and the video is recorded | grep + MANUAL |

Usage:

```bash
bash tasks/plan_verify.sh            # every check
bash tasks/plan_verify.sh P2 P3      # named checks
FAST=1 bash tasks/plan_verify.sh     # skip suite/build/network checks (print BLOCKED)
```

Executor briefs, per `~/.claude/CLAUDE.md`: give the task ID, its files and acceptance criteria from `todo.md`, and the exact check. The executor is done only when `bash tasks/plan_verify.sh <ID>` prints PASS, and it reports that line verbatim.

## Baseline

- Commit `26272cd` (Phase Z sync, 2026-12-16, Node `v24.23.0`):
  - `core-sdk`: 27 suites, 404 passed / 2 skipped / 406 total, **96.78% Lines** (96.24% Stmts, 92.41% Branches, 93.29% Funcs); coverage floors PASS
  - `cli`: 10 suites, 137 passed / 137 total, **99.63% Lines**
  - `check:rules` PASS, `typecheck` PASS, `build` PASS; `demo` Vitest has 2 Windows-specific test failures (6 tests) and `demo` ESLint flags 3 errors in untracked `apps/demo/src/components/StudioBackground.tsx` (see `docs/evidence/phase2/00-baseline.md`).

## Progress

| Date | Commit | Summary line |
|---|---|---|
| 2026-12-16 | `26272cd` (+Phase Z) | `Z1 Z2 Z3 R0` PASS; `core` 96.78% lines (404/406, 2 skipped), `cli` 99.63% lines (137/137) |
| 2026-12-16 | `bbace37` (W1 merged to `main`) | Full run: `PASS 15  FAIL 27  BLOCKED 1  MANUAL 1  SKIP 0` (Z1–Z3, P1–P11, R0 PASS; S/R/D not started). `npm run verify` green at `105ac76`; `core` 97.04% lines (466 passed, 1 skipped), `cli` 99.71% lines (172 passed). `X0`/`X1` FAIL (npm still 1.0.1/1.0.2) |

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| An Iris or contract spike finds an unexpected format | High | Spikes are time-boxed and placed first. Narrow the spec rather than slip the week |
| No testnet USDC or Base Sepolia ETH when S8 runs | Med | Fund both on D6 |
| The relay hosting decision comes late | Med | R2–R8 don't depend on the host, so only D3 blocks |
| Anchor Platform RPC differs by version | Med | Version-pinned adapter, with the `callback` adapter as the fallback |
| Core coverage dips below 90% with the new modules | Med | Seams S1–S3 are pure or recorded-fake tests, written test-first per task |
| `.gitignore` hides new files under `docs/` | Closed | Spec Q4: `git check-ignore` shows phase 2 evidence is tracked |

## Open Questions

- Q1: **Decided 2026-12-16** — DomaiNesia Cloud VPS Lite 1GB (1 year, `relay.anchorcctp.dev`).
- Q2: **Decided 2026-12-16** — Testnet (`Stellar -> Base Sepolia`) for W2 gate, small mainnet send for W4 E2E demo.
- Q3: **Decided 2026-12-16** — Sprint start date `D1 = 2026-12-16`.
- Q4: **Resolved 2026-12-16** — `.gitignore` does not block `docs/evidence/phase2/`.
- Z3: **Approved 2026-12-16** — spec §7 test seams S1–S6 confirmed.
