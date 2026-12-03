# Circle CCTP Parity Gap Closure — Plan Index

> **For agentic workers:** This plan is split into phase files so independent tracks can run in parallel. Start at `2026-11-08-cctp-parity/00-overview.md`, which holds the dependency graph, wave plan, global constraints, and the cross-track interface contracts. Do not read task files out of order — each assumes the overview's constraints.

**Goal:** Close every verified divergence between `packages/core` and Circle's four official references (V2 wire contracts, Stellar Soroban contracts, `cctp-go`, Circle developer docs).

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`

## Why split

Four audits produced 47 deduplicated findings across five workstreams. Keeping them in one file made the plan too large to review and forced every executor to hold unrelated modules in context. The split is by **file ownership**, not by topic, so parallel tracks never edit the same source file.

## Phase files

| File | Wave | Owns |
|---|---|---|
| [00-overview.md](2026-11-08-cctp-parity/00-overview.md) | — | Wave plan, constraints, cross-track contracts, source baseline |
| [01-phase-0-shared-errors.md](2026-11-08-cctp-parity/01-phase-0-shared-errors.md) | 0 | `errors/index.ts`, `index.ts` comment |
| [02-track-a-inbound.md](2026-11-08-cctp-parity/02-track-a-inbound.md) | 1 | `cctp-message.ts`, `receive.ts`, `trustline/`, `replay/` |
| [03-track-b-evm-registry.md](2026-11-08-cctp-parity/03-track-b-evm-registry.md) | 1 | `evm/burn.ts`, `evm/hook.ts`, `domains/` |
| [04-track-d-soroban.md](2026-11-08-cctp-parity/04-track-d-soroban.md) | 1 | `forwarder/index.ts` |
| [05-track-e-docs.md](2026-11-08-cctp-parity/05-track-e-docs.md) | 1 | spec, README, `docs/`, `apps/docs/` |
| [06-track-c-iris.md](2026-11-08-cctp-parity/06-track-c-iris.md) | 2 | `attestation/`, `config.ts` |
| [07-integration-and-gate.md](2026-11-08-cctp-parity/07-integration-and-gate.md) | 3 | cross-track wiring, fixtures, full gate |

## Execution order

```
Wave 0   Phase 0                                    sequential
Wave 1   Track A   Track B   Track D   Track E      four agents, disjoint files
Wave 2   Track C                                    after A and D merge
Wave 3   Integration + gate                         after everything
```

Wave 2 waits because track C removes the implicit Iris host and rebuilds `config.ts`, which shared fixtures from tracks A and D depend on. Its functional work does not depend on them otherwise.

## Headline findings that drove the split

- **Wire layer:** parser ignores the entire V2 header and accepts a 344-byte frame where the canonical minimum is 376; `maxFee == amount` passes although the contract requires strict `<`; the ABI declares a `uint64` return that does not exist.
- **Inbound trust boundary:** the attested `hookData` recipient is never compared to `destinationAddress`, so a settlement record can name one account while funds mint to another; `C...`/`M...` destinations are forced through classic `changeTrust`.
- **Iris client:** `delayReason` is read from the wrong level so it is always null; 400 and 429 retry 60 times instead of failing fast; the default budget (~14 min) cannot outlast a Standard Ethereum attestation (15–19 min); the host never derives from `network`.
- **Registry:** domain 8 (Sui) missing; Starknet labeled EVM; shipped docs list V1-only Noble and claim 30 domains.
- **Spec:** cites `contracts/v2`, `client/iris.go`, `CctpForwarder.rs`, none of which exist; states `destinationCaller` equality as a protocol MUST when it is a Circle sender instruction; conflates reversible and irreversible forwarder failures.

## Exit criteria

1. Every phase file reports its local gate green.
2. `npm run lint && npm run typecheck && npm run test -- --coverage` passes with statements ≥ 90%.
3. The five Review Focus behaviors in `07-integration-and-gate.md` each have a passing named test.
4. The design spec has zero 404 citations and zero claims contradicted by the audited sources.
