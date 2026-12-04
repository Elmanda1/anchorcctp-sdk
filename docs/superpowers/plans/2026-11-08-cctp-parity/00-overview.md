# Circle CCTP Parity Gap Closure — Two-Lane Program Overview

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close every verified divergence between `packages/core` and Circle's four official references (V2 wire contracts, Stellar Soroban contracts, `cctp-go`, Circle developer docs), using two parallel lanes with disjoint file ownership.

**Architecture:** Phase 0 lands shared error types sequentially. Two lanes then run concurrently. Lane A owns inbound frame validation, replay records, trustline classification, Iris polling, and core configuration. Lane B owns EVM burn bounds, the domain registry, Soroban submission, and shipped documentation. The integration gate runs after both lanes merge.

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`  
**25-Day Release & X Cadence:** `docs/superpowers/plans/2026-12-04-25day-parallel-release-and-x-plan.md` (Dev A / Dev B code DLs, 5 npm publishes, 13 X posts)

---

## Program files

| File | Lane | Owns |
|---|---|---|
| `01-phase-0-shared-errors.md` | 0 (prerequisite) | `errors/index.ts`, `index.ts` comment |
| `02-track-a-inbound.md` | A | `cctp-message.ts`, `receive.ts`, `trustline/index.ts`, `replay/index.ts` |
| `06-track-c-iris.md` | A | `attestation/index.ts`, `config.ts` |
| `03-track-b-evm-registry.md` | B | `evm/burn.ts`, `evm/hook.ts` (comment), `domains/index.ts` |
| `04-track-d-soroban.md` | B | `forwarder/index.ts`; call-site-only edits under `scripts/`, `packages/cli/`, `apps/demo/` |
| `05-track-e-docs.md` | B | spec, `README.md`, `docs/`, `apps/docs/` |
| `07-integration-and-gate.md` | Gate | cross-lane fixtures and final verification |

## Lane plan

```
Phase 0   shared error surface                              sequential, ~20 min
   |
   +----------------------------------+
   |                                  |
Lane A: A1 A2 A3 A4 A5                 Lane B: B1 B2 B3 B4
        C1 C2 C3 C4 C5                        D1 D2 D3
        I1 I2 (from file 07)                  E1 E2 E3 E4 E5 E6 E7
   |                                  |
   +----------------+-----------------+
                    |
          Gate I3 I4: proofs and full gate
```

Lane A owns two files whose interfaces the gate consumes: `receive.ts` and `attestation/index.ts`. Lane B must not edit them. Lane B's call-site edits under `scripts/`, `packages/cli/`, and `apps/demo/` are limited to passing new required builder arguments.

## Why this split is parallel-safe

Every source file is owned by exactly one lane. The only file edited outside a lane's source set is `errors/index.ts`, which Phase 0 takes exclusively so no later task needs to touch it. The seams between lanes are carried by the cross-track contracts below, not by shared edits.

`receive.test.ts` and `attestation.test.ts` are Lane A-only. Lane B does not modify either. The gate reconciles any fixture breakage caused by Lane A's fail-closed configuration.

## Global constraints

- TDD: failing test first, confirmed red, then minimal implementation. Never weaken an existing assertion to unblock a change.
- Money math stays `bigint`. No float on any amount or fee path.
- No new runtime dependencies. `@stellar/stellar-sdk` 13.3.0 and `viem` 2.56.5 stay exact-pinned.
- Public API additions flow through `packages/core/src/index.ts`; internal modules stay internal.
- No `console.log` in `packages/core/src` or `packages/cli/src`.
- `core` coverage must stay ≥ 90% lines.
- Per-task gate: `npm run lint && npm run typecheck`, then the focused Jest file.
- Commit style: `type: imperative summary`, no co-author trailer.
- Current baseline at plan revision: 25 core test files, 333 core tests. Measure the gate from the current tree.

## Plan corrections applied inline

These were found while reviewing the original four-track split. Each correction lives in the owning task file; this table is the index.

| ID | Task | Correction |
|---|---|---|
| R1 | Gate | Replace the stale 11-suite / 194-test and 92.9% baseline with a current-tree measurement |
| R2 | C2 | Raise the retry cap so the 25-minute deadline is reachable |
| R3 | C3 | Add `network?: 'testnet' \| 'mainnet'` to `AttestationClientOptions` |
| R4 | C3 | Scan and repair every `AttestationClient` / `createAnchorCCTP` fixture, including `branch-coverage` and `integration/` |
| R5 | C4 | Throw when `expectedDestinationDomain` matches no complete message |
| R6 | A2 | Reject a frame with a missing hook recipient |
| R7 | A3 | Treat `M...` as a classic account for trustline purposes |
| R8 | A5 | Read the executed finality tier from the decoded frame |
| R9 | D3 | Scan every `buildMintAndForwardXdr` call site |
| R10 | B3 | Add only Sui 8; edit Starknet 25 and Arc 26 metadata |
| R11 | E7 | Defer the 25-minute budget text until C2 merges |
| R12 | C1 | Give HTTP 404 its own error message and reset the consecutive counter |

## Source baseline (verified 2026-11-08)

| Reference | Exact location read | Correction vs old spec |
|---|---|---|
| Canonical V2 | `circlefin/evm-cctp-contracts` `src/v2/*.sol`, `src/messages/v2/*.sol`, `docs/abis/cctp/v2/TokenMessengerV2.json` | `contracts/v2` does not exist; commit `a92a2b4` |
| Stellar Soroban | `circlefin/stellar-cctp` `contracts/cctp-forwarder/src/`, `contracts/message-transmitter-v2/src/`, `contracts/token-messenger-minter-v2/src/` | `CctpForwarder.rs` does not exist; commit `45746f2` |
| Orchestration | `circlefin/cctp-go` `client.go`, `chains.go`, `transfer.go`, `internal/config/config.go` | no `client/` directory, no `iris.go` |
| Operational | Circle docs pages listed in `05-track-e-docs.md` | `/cctp/supported-domains` and `/cctp/v2` are 404 |

## Cross-track contracts (agreed in phase 0, consumed unchanged)

These signatures are the seams. A lane may not change one unilaterally; changing one requires editing this file first.

```typescript
// errors/index.ts (phase 0) — added once, used by Lane A and Lane B
export class AttestationRequestError extends AnchorCCTPError {
  constructor(readonly status: number, readonly retryAfterMs?: number);
}
export class MintFailedError extends AnchorCCTPError {
  constructor(burnTxHash: string, reason?: string, readonly contractCode?: number);
}

// cctp-message.ts (Lane A)
export const MIN_MESSAGE_BYTES = 376;
export interface DecodedCctpMessage {
  version: number; sourceDomain: number; destinationDomain: number; nonce: string;
  sender: string; recipient: string; destinationCaller: string;
  minFinalityThreshold: number; finalityThresholdExecuted: number;
  burnVersion: number; burnToken: string; mintRecipient: string;
  amount: bigint; messageSender: string; maxFee: bigint; feeExecuted: bigint;
  expirationBlock: bigint; hookData: string; hookRecipient?: string;
}
export function decodeCctpMessage(hex: string): DecodedCctpMessage;

// attestation/index.ts (Lane A) — consumed by receive() through ReceiveContext
pollAttestationByTx(sourceDomain: number, txHash: string,
  onPoll?: (attempt: number, elapsedMs: number) => void,
  opts?: { expectedDestinationDomain?: number }): Promise<AttestationResult>;

// forwarder/index.ts (Lane B) — optional transport extension
interface SorobanTransport {
  getAccountSequence?(address: string): Promise<string>;
  restoreFootprint?(xdr: string): Promise<string>;
}
```

## Exit criteria for the program

1. Phase 0 landed before both lanes.
2. Both lanes report their local gate green.
3. `npm run lint && npm run typecheck && npm run test -- --coverage` on the combined branch passes with statements and lines ≥ 90%.
4. The five Review Focus behaviors in `07-integration-and-gate.md` have passing tests naming them.
5. The design spec has zero citations that 404 and zero claims contradicted by the audited sources.
6. No lane edited a file owned by the other lane.
