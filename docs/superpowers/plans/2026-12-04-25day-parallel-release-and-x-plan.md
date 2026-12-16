> **Status:** Superseded (2026-12-16). Active Phase 2 roadmap & schedule now live in `tasks/SPEC-phase2.md`, `tasks/plan.md`, and `tasks/todo.md` (D1 = 2026-12-16).

# 25-Day Parallel Execution, npm Release & X Post Plan

**Window:** 2026-12-04 (H+0) to 2026-12-29 (H+25)  
**Team:** 2 Developers running in parallel (**Dev A / Lane A** and **Dev B / Lane B**)  
**Total Output:** 3 upcoming release milestones (`v1.1`, `v1.2`, `v1.3`), 5 npm package publishes, 13 X posts (`@anchorcctpsdk`)

---

## 1. Parallel Ownership (Zero File Collisions)

Each developer owns disjoint directories so both lanes can code, test, and merge PRs simultaneously without merge conflicts:

| Milestone | Dev A (Lane A) Owns | Dev B (Lane B) Owns |
|---|---|---|
| **v1.1 — CCTP v2 Parity** *(see `2026-11-08-cctp-parity/`)* | `packages/core/src/cctp-message.ts`, `receive.ts`, `trustline/`, `replay/`, `attestation/`, `config.ts` | `packages/core/src/evm/`, `domains/`, `forwarder/`; call-site updates in `scripts/`, `packages/cli/`, `apps/demo/`; `docs/` & `apps/docs/` |
| **v1.2 — Outbound `send()`** | `packages/core/src/send/` (or `send.ts`), Soroban `deposit_for_burn` builder, 7-to-6 dust math, Iris v2 outbound polling + core tests | `packages/cli/src/commands/send.ts` (`anchor-cctp send`), CLI JSON stdout contract, CLI tests & README examples |
| **v1.3 — SEP-6/24 Relay & E2E Demo** | `packages/relay/` (`@anchor-cctp/relay`, HMAC webhook signer, retry/backoff delivery logs, SEP-6/24 callbacks + tests) | `apps/demo/` (`anchorcctp.dev` outbound `send()`, `hookData`, live relay delivery log viewer) + E2E walkthrough video |

---

## 2. Code Deadlines (DL) Before Every Release & Post

Rule: **Code & tests must merge to `main` (lint + typecheck + coverage >= 90% green) by the listed DL (`23:59 WIB`) before the next morning's npm publish and X post.**

| Milestone | Dev A Code DL | Dev B Code DL | Integration Gate & npm Publish |
|---|---|---|---|
| **v1.0 (Baseline)** | Done (2026-10-02) | Done (2026-10-02) | Live: `@anchor-cctp/core-sdk@1.0.1`, `@anchor-cctp/cli@1.0.2` |
| **v1.1 — CCTP v2 Parity** | **2026-12-09 23:59** (`02-track-a`, `06-track-c`) | **2026-12-09 23:59** (`03-track-b`, `04-track-d`, `05-track-e`) | **2026-12-10 AM** — Run `07-integration-and-gate.md`, publish `core-sdk@1.1.0` & `cli@1.1.0` |
| **v1.2 — Outbound `send()`** | **2026-12-17 23:59** (`send()` core + Iris v2 + tests) | **2026-12-17 23:59** (`anchor-cctp send` CLI + tests) | **2026-12-18 AM** — Run full suite + testnet `send()` proof, publish `core-sdk@1.2.0` & `cli@1.2.0` |
| **v1.3 — Relay & E2E Demo** | **2026-12-23 23:59** (`packages/relay` + tests) | **2026-12-28 23:59** (`apps/demo` E2E + walkthrough video) | **2026-12-24 AM** publish `@anchor-cctp/relay@1.0.0`; **2026-12-29 AM** deploy `anchorcctp.dev` |

---

## 3. 13-Post X Schedule (25 Days, Non-Obvious 1–3 Day Gaps)

Each developer writes and posts updates for their own lane (`6` posts Dev A, `6` posts Dev B, `+ 1` shared `v1.0` launch post already live).

| # | Day | Post Date | Gap | Prereq / Code DL | Post Topic & Visual | Owner | Status |
|---|---|---|---|---|---|---|---|
| 1 | H+0 | 2026-12-04 | — | `v1.0` live on npm | **Release v1.0** (3-slide PNG deck + core links) | Shared | [x] Posted |
| 2 | H+2 | 2026-12-06 | +2d | Copy/PNG ready 2026-12-05 (code live in `v1.0`) | **Deep-dive `receive()`:** 6-to-7 BigInt conversion & replay protection | Dev A | [ ] |
| 3 | H+3 | 2026-12-07 | +1d | Copy/PNG ready 2026-12-06 (code live in `v1.0`) | **Deep-dive CLI:** `init`, `listen`, `verify`, `domains` JSON stdout | Dev B | [ ] |
| 4 | H+6 | 2026-12-10 | +3d | **Dev A + Dev B DL 2026-12-09** + `1.1.0` on npm | **Release v1.1:** Full Circle CCTP v2 Parity (`core-sdk` + `cli` `1.1.0`) | Dev A | [ ] |
| 5 | H+8 | 2026-12-12 | +2d | Covered by Dev A DL 2026-12-09 | **Deep-dive Security:** 376-byte V2 header + `hookData` recipient match | Dev A | [ ] |
| 6 | H+9 | 2026-12-13 | +1d | Covered by Dev B DL 2026-12-09 | **Deep-dive Routing:** Fast Transfer bounds + Sui (Domain 8) | Dev B | [ ] |
| 7 | H+12 | 2026-12-16 | +3d | Covered by Dev A DL 2026-12-09 | **Engineering Proof:** 25-min Iris polling budget & >=90% coverage | Dev A | [ ] |
| 8 | H+14 | 2026-12-18 | +2d | **Dev A + Dev B DL 2026-12-17** + `1.2.0` on npm | **Release v1.2:** Bidirectional USDC `send()` (`core-sdk` + `cli` `1.2.0`) | Dev B | [ ] |
| 9 | H+15 | 2026-12-19 | +1d | Covered by Dev A DL 2026-12-17 | **Deep-dive Math:** `deposit_for_burn` & 7-to-6 sub-stroop dust retention | Dev A | [ ] |
| 10 | H+18 | 2026-12-22 | +3d | Covered by Dev B DL 2026-12-17 | **Deep-dive CLI:** Off-ramp automation with `anchor-cctp send` | Dev B | [ ] |
| 11 | H+20 | 2026-12-24 | +2d | **Dev A DL 2026-12-23** + `relay@1.0.0` on npm | **Launch `@anchor-cctp/relay@1.0.0`:** SEP-6/24 Anchor Hook Relay | Dev A | [ ] |
| 12 | H+22 | 2026-12-26 | +2d | Covered by Dev A DL 2026-12-23 | **Deep-dive Backend:** HMAC webhook signatures & retry/backoff logs | Dev A | [ ] |
| 13 | H+25 | 2026-12-29 | +3d | **Dev B DL 2026-12-28** (`anchorcctp.dev` + video) | **E2E Walkthrough Video** (`anchorcctp.dev`) + 25-day npm download recap | Dev B | [ ] |

---

## 4. npm Publish & Download Tracker

| Package | Current | Next Publish 1 | Next Publish 2 | Baseline Downloads (2026-11-03..12-02) | End-of-Window Target Check (2026-12-29) |
|---|---|---|---|---|---|
| `@anchor-cctp/core-sdk` | `1.0.1` | `1.1.0` (2026-12-10) | `1.2.0` (2026-12-18) | 47 | `npm view @anchor-cctp/core-sdk` |
| `@anchor-cctp/cli` | `1.0.2` | `1.1.0` (2026-12-10) | `1.2.0` (2026-12-18) | 63 | `npm view @anchor-cctp/cli` |
| `@anchor-cctp/relay` | — | `1.0.0` (2026-12-24) | — | 0 | `npm view @anchor-cctp/relay` |
