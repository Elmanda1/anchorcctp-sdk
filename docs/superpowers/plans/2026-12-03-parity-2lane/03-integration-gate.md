# Integration Gate — Two-Lane CCTP Parity

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reconcile the two lanes, prove the five parity behaviors by name, close the documentation items deferred by Lane A, and run the full repository gate.

**Architecture:** The gate owns only cross-lane fixtures, test wiring, and verification. It does not add features. If a named behavior is missing, fix the owning lane's source and rerun that lane's focused test.

**Tech Stack:** TypeScript, Jest, npm workspaces.

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`

**Sources:**
- Program overview: `docs/superpowers/plans/2026-12-03-parity-2lane/00-overview.md`
- Original gate: `docs/superpowers/plans/2026-11-08-cctp-parity/07-integration-and-gate.md`

## Preconditions

- Phase 0 is merged.
- Lane A reports its completion gate green.
- Lane B reports its completion gate green.
- `git log --oneline` shows commits from both lanes.

---

### Task G1: Reconcile cross-lane fixtures

**Files:**
- Modify only test files and test wiring.

- [ ] **Step 1:** Run `npm run typecheck && npx jest packages/core/test --no-coverage`.
- [ ] **Step 2:** If a fixture fails because Lane A removed the implicit Iris host, pass `network: 'testnet'` or `attestationBaseUrl: IRIS_SANDBOX`. Do not restore a host default.
- [ ] **Step 3:** If a fixture fails because Lane B removed builder defaults, pass `forwarderContractId`, `networkPassphrase`, and a numeric `sourceSequence`. Do not restore the defaults.
- [ ] **Step 4:** Run `npx jest packages/core/test --no-coverage`. Expect all suites pass.
- [ ] **Step 5:** Commit: `test(core): reconcile cross-lane parity fixtures`.

### Task G2: Prove the five named behaviors

Run each command separately. Each must report exactly one passing test.

- [ ] **Step 1:** `npx jest packages/core/test --no-coverage -t "375-byte"`
- [ ] **Step 2:** `npx jest packages/core/test --no-coverage -t "no hook recipient"`
- [ ] **Step 3:** `npx jest packages/core/test --no-coverage -t "hookData names a different recipient"`
- [ ] **Step 4:** `npx jest packages/core/test --no-coverage -t "no host is rejected"`
- [ ] **Step 5:** `npx jest packages/core/test --no-coverage -t "contract destination"`
- [ ] **Step 6:** `npx jest packages/core/test --no-coverage -t "maxFee equal to amount"`

If a command matches nothing, stop. The owning lane did not deliver the behavior or renamed the test. Fix the behavior; do not rename the test to make the command pass.

- [ ] **Step 7:** Record the run in `docs/evidence/completion-summary.md`:

```text
CCTP parity gate 2026-12-03:
- 375-byte frame rejected before network I/O
- hookData recipient required and bound to destinationAddress
- no implicit Iris host
- C... destination settles without a classic trustline
- maxFee == amount rejected pre-broadcast
```

- [ ] **Step 8:** Commit: `test(core): record the two-lane parity gate evidence`.

### Task G3: Close the deferred documentation items

**Files:**
- Modify: `apps/docs/core/attestation.md`, `README.md`, and any file carrying a `TODO(R11)` note.

- [ ] **Step 1:** Confirm Lane A Task C2 is merged by checking `git log --oneline -- packages/core/src/attestation/index.ts`.
- [ ] **Step 2:** Add or verify the 25-minute default budget text (`attestationTimeoutMs`).
- [ ] **Step 3:** Run `grep -rn "TODO(R11)" apps docs README.md`. Expect no matches.
- [ ] **Step 4:** Commit: `docs: close the attestation budget documentation after C2`.

### Task G4: Full gate and audit

- [ ] **Step 1:** Run `npm run lint && npm run typecheck && npm run test -- --coverage`.
- [ ] **Step 2:** Compute coverage from the current tree:

```bash
node -e "
const c=require('./coverage/coverage-final.json');let st=[0,0],br=[0,0],fn=[0,0];
for(const v of Object.values(c)){
 for(const n of Object.values(v.s)){st[0]++;if(n>0)st[1]++}
 for(const a of Object.values(v.b)){for(const n of a){br[0]++;if(n>0)br[1]++}}
 for(const n of Object.values(v.f)){fn[0]++;if(n>0)fn[1]++}
}
const p=(a)=>((a[1]/a[0]*100).toFixed(1)+'% ('+a[1]+'/'+a[0]+')');
console.log('stmts',p(st));console.log('branches',p(br));console.log('functions',p(fn));
"
```

Expected: statements and lines ≥ 90%. Do not compare against the stale 92.9/88.5/94.1 baseline in the old overview.

- [ ] **Step 3:** Re-run the focused parity suites:

```bash
npx jest packages/core/test/cctp-message.test.ts packages/core/test/receive.test.ts \
  packages/core/test/attestation.test.ts packages/core/test/evm-burn.test.ts \
  packages/core/test/domains.test.ts packages/core/test/forwarder.test.ts --no-coverage
```

- [ ] **Step 4:** Audit for weakened assertions:

```bash
git log --oneline main..HEAD
git diff main -- packages/core/test | grep -E "^-.*expect\(" | head -50
```

Every removed assertion must be justified in its commit body by a behavior change. Restore any unjustified removal.

- [ ] **Step 5:** Confirm spec citations resolve:

```bash
grep -oE 'https://developers\.circle\.com[^ )]*' docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md
```

None may be `/cctp/supported-domains`, `/cctp/v2`, or `/cctp/quickstart`.

- [ ] **Step 6:** Confirm no lane edited the other lane's source:

```bash
git diff --stat main -- packages/core/src
```

Map every changed file to the ownership table in the overview.

- [ ] **Step 7:** Final commit for any gate fixes:

```bash
git add -A packages/core packages/cli docs apps
git commit -m "test: close the two-lane CCTP parity gate"
```

---

## Program self-review

- [ ] Every correction R1–R12 is applied or explicitly rejected with a written reason.
- [ ] Phase 0 landed before both lanes.
- [ ] No lane changed a cross-lane interface unilaterally.
- [ ] Deliberate divergences are commented at the code site: 5xx retry in Iris, zero-magic hook bytes, forced `destinationCaller`.
- [ ] Out-of-scope items remain untouched: no `stellar/burn` module, no V1 paths, no re-attestation automation, no fee-stats integration.
- [ ] `graphify-out/graph.json` remains absent; no task depends on it.
