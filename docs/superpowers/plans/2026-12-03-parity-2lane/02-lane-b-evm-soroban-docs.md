# Lane B — EVM Burn Bounds, Domains, Soroban Submission, and Docs

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `planBurn` emit only values the canonical `TokenMessengerV2` accepts, correct the domain registry, make Soroban mint submission explain and survive every documented failure, and remove claims the audits disproved.

**Architecture:** Lane B runs after Phase 0 and owns five source files plus shipped documentation. It executes Track B first (EVM and registry), then Track D (Soroban), then Track E (docs). It never edits files owned by Lane A.

**Tech Stack:** TypeScript, Jest, `viem`, `@stellar/stellar-sdk`, Soroban RPC.

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`

**Detailed task sources:**
- Track B: `docs/superpowers/plans/2026-11-08-cctp-parity/03-track-b-evm-registry.md`
- Track D: `docs/superpowers/plans/2026-11-08-cctp-parity/04-track-d-soroban.md`
- Track E: `docs/superpowers/plans/2026-11-08-cctp-parity/05-track-e-docs.md`

Read the source task before each task below. This file records the execution order, ownership, and corrections. Where a correction conflicts with the source task, the correction wins.

## Global constraints

- TDD: red test, minimal implementation, green, commit.
- Amount and fee math stays `bigint`.
- Do not edit files owned by Lane A: `cctp-message.ts`, `receive.ts`, `trustline/index.ts`, `replay/index.ts`, `attestation/index.ts`, `config.ts`.
- Call-site-only edits under `scripts/`, `packages/cli/`, and `apps/demo/` are allowed when a builder signature changes. Do not change behavior in those files beyond passing the new required arguments.
- Per-task gate: `npm run lint && npm run typecheck`, then the focused Jest file.

---

## Track B — EVM burn bounds and domain registry

### Task B1: Enforce the contract's `maxFee` bound and add the fee buffer

**Files:**
- Modify: `packages/core/src/evm/burn.ts`
- Test: `packages/core/test/evm-burn.test.ts`

**Interfaces:**
- Produces: `resolveMaxFee(amount: bigint, minimumFeeBps: number, opts?: { bufferBps?: number }): bigint`; `planBurn` rejects `maxFee >= amount`.

- [ ] **Step 1:** Copy the source Task B1 failing tests.
- [ ] **Step 2:** Run `npx jest packages/core/test/evm-burn.test.ts --no-coverage -t "maxFee equal|1 bp buffer|floors a positive|consumes the amount"`. Confirm failure.
- [ ] **Step 3:** Change the plan bound to `maxFee >= params.amount`. Add the +1 bp buffer and floor a positive quote at one unit.
- [ ] **Step 4:** Run the focused test. Expect PASS. Update the existing unbuffered quote assertions deliberately.
- [ ] **Step 5:** Commit: `fix(core): enforce strict maxFee bound and add the upstream fee buffer`.

### Task B2: Drop the phantom ABI return value

**Files:**
- Modify: `packages/core/src/evm/burn.ts:62`
- Test: `packages/core/test/evm-burn.test.ts`

- [ ] **Step 1:** Add the source Task B2 test asserting `depositForBurnWithHook` has no outputs.
- [ ] **Step 2:** Run it. Confirm failure.
- [ ] **Step 3:** Remove ` returns (uint64)` from the `parseAbi` string. Keep the eight-parameter signature and order unchanged.
- [ ] **Step 4:** Run `evm-burn.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): match the canonical depositForBurnWithHook ABI`.

### Task B3: Complete the domain registry

**Files:**
- Modify: `packages/core/src/domains/index.ts`
- Test: `packages/core/test/domains.test.ts`

**Interfaces:**
- Produces: domain 8 (Sui), metadata `instantFinality: boolean` and `testnetOnly?: boolean`; corrected Starknet `networkType: 'Cairo'`.

**Correction R10:** Only domain 8 is missing. Domains 25 (Starknet) and 26 (Arc) already exist; edit their metadata instead of inserting duplicate entries. `networkType` already accepts `string`, so no type widening is required. Verify the final count against Circle's live supported-chains page at execution time.

- [ ] **Step 1:** Add the source Task B3 tests, adjusted so the count assertion matches the live table you verified. Add a test that domain 25 is not `EVM`.
- [ ] **Step 2:** Run `npx jest packages/core/test/domains.test.ts --no-coverage`. Confirm failure.
- [ ] **Step 3:** Add Sui 8, set Starknet to `Cairo`, set Arc to `testnetOnly`, set `instantFinality` on every row, and update the header comment.
- [ ] **Step 4:** Run the focused test. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): add Sui, correct Starknet type, and carry finality metadata`.

### Task B4: Derive the default transfer tier from source finality

**Files:**
- Modify: `packages/core/src/evm/burn.ts`
- Modify: `packages/core/src/evm/hook.ts` (comment only)
- Test: `packages/core/test/evm-burn.test.ts`, `packages/core/test/evm-hook.test.ts`

**Interfaces:**
- Produces: `resolveTransferMode(sourceDomain: number, requested?: 'fast' | 'standard'): 'fast' | 'standard'`; `PlanBurnParams.sourceChainDomain?: number`.

- [ ] **Step 1:** Copy the source Task B4 failing test.
- [ ] **Step 2:** Run it. Confirm failure.
- [ ] **Step 3:** Implement `resolveTransferMode` using `CCTP_DOMAINS[sourceDomain]?.instantFinality`. Default instant-finality sources to `standard`; all others to `fast`. Never remove a tier.
- [ ] **Step 4:** Update the hook comment: bytes 0–23 are Circle-reserved and must be zero; the forwarder does not read them. No encoding change.
- [ ] **Step 5:** Run both focused files. Expect PASS.
- [ ] **Step 6:** Commit: `feat(core): select transfer tier from source-chain finality`.

---

## Track D — Soroban submission robustness

### Task D1: Map contract errors from simulation

**Files:**
- Modify: `packages/core/src/forwarder/index.ts`
- Test: `packages/core/test/forwarder.test.ts`

**Interfaces:**
- Consumes: `MintFailedError(burnTxHash, reason, contractCode?)` (Phase 0).
- Produces: `CONTRACT_ERROR_NAMES` map; simulation `{ error }` handling.

- [ ] **Step 1:** Copy the source Task D1 failing tests.
- [ ] **Step 2:** Run them. Confirm failure.
- [ ] **Step 3:** Add the code map and parse `Error(Contract, #NNNN)` from the simulation response. Throw `MintFailedError` with `contractCode` and the known contract name.
- [ ] **Step 4:** Run `forwarder.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): surface Soroban contract error codes from simulation`.

### Task D2: Restore archived entries and handle every send status

**Files:**
- Modify: `packages/core/src/forwarder/index.ts`
- Test: `packages/core/test/forwarder.test.ts`

**Interfaces:**
- Produces: `SorobanTransport.restoreFootprint?(xdr: string): Promise<string>`; `DUPLICATE` treated as sent; `TRY_AGAIN_LATER` retried once.

- [ ] **Step 1:** Copy the source Task D2 failing tests.
- [ ] **Step 2:** Run them. Confirm failure.
- [ ] **Step 3:** Restore archived entries and re-simulate once. Accept `PENDING` and `DUPLICATE` as sent. Retry `TRY_AGAIN_LATER` once. Require a hash.
- [ ] **Step 4:** Run `forwarder.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): restore archived entries and handle all Soroban send statuses`.

### Task D3: Refuse guaranteed-invalid transactions

**Files:**
- Modify: `packages/core/src/forwarder/index.ts`
- Test: `packages/core/test/forwarder.test.ts`

**Interfaces:**
- Produces: `SorobanTransport.getAccountSequence?(address: string): Promise<string>`; `buildMintAndForwardXdr` throws `InvalidConfigError` for a missing forwarder, passphrase, or sequence.

**Correction R9:** The call-site sweep must include every direct builder call, including:
- `packages/core/test/branch-coverage.test.ts:23`
- `packages/core/test/integration/testnet-gated.test.ts:24`
- `packages/core/examples/receive-quickstart.ts` if it builds an XDR
- `scripts/`, `packages/cli/`, and `apps/demo/` call sites

Run this scanner and update every result:

```bash
grep -rn "buildMintAndForwardXdr(" packages apps api scripts \
  --include='*.ts' --include='*.tsx' | grep -v node_modules | grep -v dist
```

- [ ] **Step 1:** Copy the source Task D3 failing tests, then run the scanner and note every call site.
- [ ] **Step 2:** Run the focused tests. Confirm failure.
- [ ] **Step 3:** Require `forwarderContractId`, `networkPassphrase`, and a numeric `sourceSequence`. Resolve the sequence from the transport when omitted. Deprecate `DEFAULT_FORWARDER` and stop using it internally.
- [ ] **Step 4:** Update every call site from the scanner. Update fixtures that relied on the defaults; do not restore them.
- [ ] **Step 5:** Fix the hookData comment to say variable length, `32 + strkey length` (88 bytes for `G...`/`C...`, 101 for `M...`).
- [ ] **Step 6:** Run `forwarder.test.ts`, then `npm run typecheck`. Expect PASS and clean types.
- [ ] **Step 7:** Commit: `fix(core): refuse transactions with implicit sequence, forwarder, or network`.

---

## Track E — Spec and shipped documentation

Track E has no source files. It may run after B/D within Lane B.

### Task E1: Rewrite the design spec's source matrix

**Files:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md` §2.

- [ ] **Step 1:** Replace §2 with the source rows in source Task E1. Remove `contracts/v2`, `client/iris.go`, `CctpForwarder.rs`, and `TokenMessenger.rs`.
- [ ] **Step 2:** Commit: `docs(spec): correct the CCTP source matrix paths`.

### Task E2: Correct the invariants

**Files:** design spec §3.

- [ ] **Step 1:** Replace INV-2 and INV-5 with the text in source Task E2. Keep INV-3.
- [ ] **Step 2:** Commit: `docs(spec): state nonce replay and message length accurately`.

### Task E3: Correct the Stellar behavior section

**Files:** design spec §4.

- [ ] **Step 1:** Apply source Task E3's destinationCaller, permanent-loss, Fast/Standard, and hook-magic-byte text.
- [ ] **Step 2:** Commit: `docs(spec): separate recoverable and unrecoverable forwarder failures`.

### Task E4: Correct the module table and withdraw TEST-9

**Files:** design spec §5, §6.

- [ ] **Step 1:** Apply source Task E4. Delete the `stellar/burn` row. Replace TEST-9 with the out-of-scope statement.
- [ ] **Step 2:** Commit: `docs(spec): withdraw the out-of-scope outbound burn test`.

### Task E5: Add the Sources section and resolve open questions

**Files:** design spec §7, §8, §9.

- [ ] **Step 1:** Apply source Task E5's non-goals, risks, sources, and open questions.
- [ ] **Step 2:** Run `wc -l docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`. If it exceeds 100 lines, record the exemption in §6 acceptance rather than deleting sources.
- [ ] **Step 3:** Commit: `docs(spec): cite permanent Circle sources and close resolved questions`.

### Task E6: Correct the shipped domain table

**Files:** `apps/docs/domains/table.md`.

- [ ] **Step 1:** Remove the V1-only Noble row. Add Sui 8. Change the count sentence to match the verified registry. Add the Arc testnet-only and BNB USYC-only notes.
- [ ] **Step 2:** Run `grep -rn "30 mainnet\|23+ chains\|22 other chains\|30 live CCTP" README.md docs apps/docs packages/core/src`. Expect no matches.
- [ ] **Step 3:** Commit: `docs: correct CCTP domain table and counts`.

### Task E7: Correct finality, host, and quickstart documentation

**Files:** `apps/docs/core/attestation.md`, `apps/docs/configuration/networks.md`, `apps/docs/migration.md`, `docs/api-reference.md`, `docs/PRD.md`, `README.md`.

**Correction R11:** The 25-minute budget text depends on Lane A Task C2. Do not write it until C2 has merged. If Lane A is still running, complete every other E7 edit and leave a `TODO(R11)` in the working notes; the gate closes it.

- [ ] **Step 1:** Replace blanket finality timings with Fast `~8–20 s`, Standard from Ethereum/L2 `15–19 min`, Standard from a Stellar source `1 block, ~5 s`.
- [ ] **Step 2:** Remove "plus jitter".
- [ ] **Step 3:** State that `network` selects the Iris host; an explicit mismatched host throws; there is no cross-network default.
- [ ] **Step 4:** Add `sourceSequence` and an explicit `networkPassphrase` to the README quickstart. Note that `SorobanTransport.getAccountSequence` can supply the sequence.
- [ ] **Step 5:** Replace "23+ chains" / "22 other chains" with the verified domain count and link the supported-chains page.
- [ ] **Step 6:** Run `grep -rn "1 to 3 min\|jitter\|23+ chains" apps/docs README.md docs`. Expect no stale claims.
- [ ] **Step 7:** Commit: `docs: correct finality timings, Iris hosts, and chain counts`.

---

## Lane B completion gate

- [ ] `npm run lint && npm run typecheck`
- [ ] `npx jest packages/core/test/evm-burn.test.ts packages/core/test/evm-hook.test.ts packages/core/test/domains.test.ts packages/core/test/forwarder.test.ts --no-coverage`
- [ ] Verify no Lane A file was edited by Lane B.
- [ ] Report commits, remaining R11 text, and exact gate output to the integration owner.
