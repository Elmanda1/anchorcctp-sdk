# CCTP Parity — Two-Lane Parallel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close every verified divergence between `packages/core` and Circle's official CCTP V2 references, using two parallel lanes with disjoint file ownership.

**Architecture:** Phase 0 lands shared error types sequentially. Then two lanes run concurrently: Lane A owns inbound frame validation, replay records, trustline classification, Iris polling, and core configuration; Lane B owns EVM burn bounds, the domain registry, Soroban submission, and shipped documentation. The integration gate runs after both lanes merge.

**Tech Stack:** TypeScript, Jest, `@stellar/stellar-sdk` 13.3.0, `viem` 2.56.5, Circle Iris API, Soroban RPC.

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`

**Supersedes:** the wave plan in `docs/superpowers/plans/2026-11-08-cctp-parity/00-overview.md`. The task detail in that directory remains normative except where this plan records a correction in "Review corrections" below.

---

## Global Constraints

- TDD: failing test first, confirmed red, then minimal implementation. Never weaken an existing assertion to unblock a change.
- Money math stays `bigint`. No float on any amount or fee path.
- No new runtime dependencies. `@stellar/stellar-sdk` 13.3.0 and `viem` 2.56.5 stay exact-pinned.
- Public API additions flow through `packages/core/src/index.ts`; internal modules stay internal.
- No `console.log` in `packages/core/src` or `packages/cli/src`.
- `core` coverage must stay ≥ 90% lines.
- Per-task gate: `npm run lint && npm run typecheck`, then the focused Jest file.
- Commit style: `type: imperative summary`, no co-author trailer.
- One lane owns each source file. A lane may not edit a file owned by the other lane. Cross-lane needs go through the integration gate.

---

## Review corrections

These defects were found while reviewing the 2026-11-08 backlog. Apply them while executing the referenced tasks.

### R1 — Stale baseline

The old overview claims 11 suites / 194 tests and 92.9% statements / 88.5% branches / 94.1% functions. The repo now has 25 core test files and 333 core tests; documented coverage is 96.48% lines / 91.49% branches. The integration gate must measure the current tree, not compare against that baseline.

### R2 — Iris budget cannot outlast Standard finality

Track C Task C2 raises `timeoutMs` to 25 minutes but leaves `maxRetries` at 60. With the 15s maximum backoff, 60 attempts cap the poll at roughly 14 minutes, so the deadline is never reached. Raise the effective retry cap (for example `maxRetries ?? 200`) or loop on the deadline with `maxRetries` as a safety cap. Add a test asserting the default configuration can wait at least 20 minutes, not merely that the `timeoutMs` field is large.

### R3 — `AttestationClientOptions` never gains `network`

Task C3 uses `options.network` in constructor resolution but never adds it to the options interface. Add `network?: 'testnet' | 'mainnet'` with the same meaning as `AnchorCCTPConfig.network`.

### R4 — Fixture sweep is under-enumerated

Task C3 lists `attestation.test.ts`, `config.test.ts`, `receive.test.ts`, `security.test.ts`, and `integration/`. The actual constructor sites also include `packages/core/test/branch-coverage.test.ts`, `packages/core/test/integration/attestation.test.ts`, and `packages/core/test/integration/testnet-gated.test.ts`. Run the scanner in `01-lane-a-inbound-iris.md` Task C3 and update every result. Isolate `CIRCLE_ATTESTATION_BASE_URL` in tests so a developer environment cannot mask the fail-closed assertion.

### R5 — Multi-message narrowing can select the wrong chain

Task C4 narrows to `expectedDestinationDomain`, then falls back to `complete[0]` when the narrowed set is empty. That permits a message addressed to another domain. Throw when `expectedDestinationDomain` is supplied and no message matches. Add a test for the zero-match case.

### R6 — Missing hook recipient bypasses the destination binding

Task A2 compares `hookData` recipient only when `frame.hookRecipient` is defined. The forwarder path requires hook data to carry the recipient, so a missing recipient must be rejected, not skipped. Add a test asserting a frame with empty hook data fails before any mint.

### R7 — Muxed destinations are misclassified

Task A3's `isClassicAccount` returns true only for `G...`, treating `M...` as a non-account. A muxed address points at an underlying `G...` account whose USDC trustline is still required. Classify `G...` and `M...` as classic accounts for trustline purposes; only `C...` skips the trustline check. Add a test for `M...`. If Circle's forwarder documentation explicitly says otherwise, record that finding in the design spec before changing the behavior.

### R8 — Finality tier is read from the wrong source

Task A5 validates `attResult.finalityThresholdExecuted`, but the decoded frame now carries `finalityThresholdExecuted` at byte 144. Use the frame value as authoritative and record it. Use the Iris value only as a fallback when the frame field is absent. Add a test where Iris omits the field but the frame carries it.

### R9 — Builder call-site sweep is incomplete

Task D3 lists `scripts/`, `packages/cli/`, and `apps/demo/`, but `packages/core/test/branch-coverage.test.ts:23` and `packages/core/test/integration/testnet-gated.test.ts:24` also call `buildMintAndForwardXdr` without the new required parameters. Update those and add a scanner step for every direct call.

### R10 — Domain registry wording is inaccurate

Task B3 says to add domains 8, 25, and 26. Only domain 8 (Sui) is missing; 25 (Starknet) and 26 (Arc) already exist and need metadata edits. `DomainMeta.networkType` already ends in `| string`, so no type widening is required. Verify the final count against Circle's live table at execution time; do not force 31 if the live table has changed.

### R11 — Documentation timing claims run before the code

Task E7 documents the 25-minute attestation budget, but Lane A Task C2 may not have merged when Lane B reaches E7. Write E7's timing text only after C2 is merged, or leave the timing sentence for the gate.

### R12 — 404 error message is inaccurate

`AttestationRequestError(404)` currently describes the request as malformed or unauthorized. After three consecutive 404s, the accurate meaning is "not indexed after N attempts." Give 404 its own message branch.

---

## Phase 0 — shared error surface (sequential prerequisite)

Complete this before starting either lane. It owns `packages/core/src/errors/index.ts` and one comment in `packages/core/src/index.ts`, so no lane needs to touch that file.

Detailed steps: `docs/superpowers/plans/2026-11-08-cctp-parity/01-phase-0-shared-errors.md`.

- [ ] **Task 0.1:** Add `AttestationRequestError(status, retryAfterMs?)` with code `ATTESTATION_REQUEST_FAILED`.
- [ ] **Task 0.2:** Add optional `contractCode` to `MintFailedError`.
- [ ] **Task 0.3:** Correct the source comments that claim SDK-side cryptographic attestation verification.
- [ ] **Gate:** `npm run lint && npm run typecheck && npx jest packages/core/test/errors.test.ts --no-coverage`.
- [ ] **Commit:** `refactor(core): add shared attestation and mint error surface`.

---

## Lane ownership

| Lane | Owns | Reads but does not edit |
|---|---|---|
| A — inbound + Iris | `cctp-message.ts`, `receive.ts`, `trustline/index.ts`, `replay/index.ts`, `attestation/index.ts`, `config.ts` | `errors/index.ts`, `evm/hook.ts`, `forwarder/index.ts` |
| B — EVM + Soroban + docs | `evm/burn.ts`, `evm/hook.ts` (comment only), `domains/index.ts`, `forwarder/index.ts`, call-site-only edits under `scripts/`, `packages/cli/`, `apps/demo/` for builder arguments, `docs/`, `README.md`, `apps/docs/**` | `errors/index.ts`, `cctp-message.ts`, `attestation/index.ts`, `config.ts` |
| Gate | cross-lane fixtures and test-only wiring | all source files |

## Execution graph

```
Phase 0 (sequential)
   |
   +-------------------------------+
   |                               |
Lane A: A1 A2 A3 A4 A5             Lane B: B1 B2 B3 B4
        C1 C2 C3 C4 C5                    D1 D2 D3
        I1 I2                              E1 E2 E3 E4 E5 E6 E7
   |                               |
   +---------------+---------------+
                   |
          Integration gate G1 G2 G3 G4
```

Lane A may finish later because C2/C3 rewrite configuration fixtures. Lane B must not wait for C2 except for E7's timing text (see R11).

## Exit criteria

1. Phase 0 is merged and both lanes branch from it.
2. `npm run lint && npm run typecheck && npm run test -- --coverage` passes on the combined branch.
3. Core statements and lines are ≥ 90%.
4. The five parity behaviors have named passing tests: 375-byte frame rejection, hook recipient binding, fail-closed Iris host, `C...` destination without a trustline, and `maxFee == amount` rejection.
5. The design spec cites only resolvable paths and links permanent Circle URLs.
6. No lane edited a file owned by the other lane.
