# Circle CCTP Parity Gap Closure — Plan Index

> **For agentic workers:** This plan is split into phase files so two lanes can run in parallel, one developer per lane. Start at `2026-11-08-cctp-parity/00-overview.md`, which holds the lane graph, ownership table, global constraints, corrections, and cross-track interface contracts. Do not read task files out of order — each assumes the overview's constraints.

**Goal:** Close every verified divergence between `packages/core` and Circle's four official references (V2 wire contracts, Stellar Soroban contracts, `cctp-go`, Circle developer docs).

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`  
**25-Day Release & X Cadence:** `docs/superpowers/plans/2026-12-04-25day-parallel-release-and-x-plan.md` (Dev A / Dev B code DLs, 5 npm publishes, 13 X posts)

## Why split

Four audits produced 47 deduplicated findings across five workstreams. Keeping them in one file made the plan too large to review and forced every executor to hold unrelated modules in context. The split is by **file ownership**, not by topic, so the two lanes never edit the same source file.

## Phase files

| File | Lane | Owns |
|---|---|---|
| [00-overview.md](2026-11-08-cctp-parity/00-overview.md) | — | Lane plan, constraints, corrections, contracts, source baseline |
| [01-phase-0-shared-errors.md](2026-11-08-cctp-parity/01-phase-0-shared-errors.md) | 0 (prerequisite) | `errors/index.ts`, `index.ts` comment |
| [02-track-a-inbound.md](2026-11-08-cctp-parity/02-track-a-inbound.md) | A | `cctp-message.ts`, `receive.ts`, `trustline/`, `replay/` |
| [06-track-c-iris.md](2026-11-08-cctp-parity/06-track-c-iris.md) | A | `attestation/`, `config.ts` |
| [03-track-b-evm-registry.md](2026-11-08-cctp-parity/03-track-b-evm-registry.md) | B | `evm/burn.ts`, `evm/hook.ts`, `domains/` |
| [04-track-d-soroban.md](2026-11-08-cctp-parity/04-track-d-soroban.md) | B | `forwarder/index.ts`, builder call sites |
| [05-track-e-docs.md](2026-11-08-cctp-parity/05-track-e-docs.md) | B | spec, README, `docs/`, `apps/docs/` |
| [07-integration-and-gate.md](2026-11-08-cctp-parity/07-integration-and-gate.md) | Gate | Lane A seams I1/I2, then proofs and full gate |

## Execution order

```
Phase 0   Shared error surface                       sequential prerequisite
   |
   +----------------------------+
   |                            |
Lane A: A1 A2 A3 A4 A5          Lane B: B1 B2 B3 B4
        C1 C2 C3 C4 C5                 D1 D2 D3
        I1 I2                           E1 E2 E3 E4 E5 E6 E7
   |                            |
   +-------------+--------------+
                 |
       Gate I3 I4: proofs and full gate
```

Lane A may finish later because C2/C3 rewrite configuration fixtures. Lane B must not wait for C2 except for E7's timing text.

## Headline findings that drove the split

- **Wire layer:** parser ignores the entire V2 header and accepts a 344-byte frame where the canonical minimum is 376; `maxFee == amount` passes although the contract requires strict `<`; the ABI declares a `uint64` return that does not exist.
- **Inbound trust boundary:** the attested `hookData` recipient is never compared to `destinationAddress`, so a settlement record can name one account while funds mint to another; `C...` destinations are forced through classic `changeTrust`.
- **Iris client:** `delayReason` is read from the wrong level so it is always null; 400 and 429 retry 60 times instead of failing fast; the default budget (~14 min) cannot outlast a Standard Ethereum attestation (15–19 min); the host never derives from `network`.
- **Registry:** domain 8 (Sui) missing; Starknet labeled EVM; shipped docs list V1-only Noble and claim 30 domains.
- **Spec:** cites `contracts/v2`, `client/iris.go`, `CctpForwarder.rs`, none of which exist; states `destinationCaller` equality as a protocol MUST when it is a Circle sender instruction; conflates reversible and irreversible forwarder failures.

## Exit criteria

1. Phase 0 landed before both lanes.
2. Every phase file reports its local gate green.
3. `npm run lint && npm run typecheck && npm run test -- --coverage` passes with statements and lines ≥ 90%.
4. The five Review Focus behaviors in `07-integration-and-gate.md` each have a passing named test.
5. The design spec has zero 404 citations and zero claims contradicted by the audited sources.
6. No lane edited the other lane's source files.
