# Integration and Gate — Two-Lane CCTP Parity

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the two integration seams Lane A owns, reconcile cross-lane fixtures, prove the five parity behaviors by name, close the deferred documentation item, and run the full repository gate.

**Architecture:** Tasks I1 and I2 belong to Lane A and run before the final gate. Tasks I3 and I4 run after both lanes merge. The gate owns only cross-lane fixtures and verification; it does not add features.

**Tech Stack:** TypeScript, Jest, npm workspaces.

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`

## Preconditions

- Phase 0 is merged.
- Lane A reports its local gate green.
- Lane B reports its local gate green.
- `git log --oneline` shows commits from both lanes.

---

### Task I1: Pass the expected destination domain into Iris polling (Lane A)

**Files:**
- Modify: `packages/core/src/receive.ts`
- Test: `packages/core/test/receive.test.ts`

**Why this is separate:** Track C added the `expectedDestinationDomain` option, but Track A owns the call site.

- [ ] **Step 1: Write the failing test**

```typescript
test('receive asks Iris for the Stellar-addressed message only', async () => {
  const spy = jest.spyOn(AttestationClient.prototype, 'pollAttestationByTx');
  await anchor.receive({
    sourceDomain: 6, burnTxHash: '0x' + 'a2'.repeat(32), destinationAddress: G_DEST, amount: 1_000_000n,
  });
  expect(spy).toHaveBeenCalledWith(
    6,
    '0x' + 'a2'.repeat(32),
    expect.any(Function),
    expect.objectContaining({ expectedDestinationDomain: 27 })
  );
  spy.mockRestore();
});
```

Guard the spy on whichever client the fixture actually constructs; if the fixture injects `_test.attestation`, assert on the injected call instead.

- [ ] **Step 2: Run, verify FAIL**

Run: `npx jest packages/core/test/receive.test.ts --no-coverage -t "Stellar-addressed"`
Expected: FAIL — called with three arguments.

- [ ] **Step 3: Implement**

```typescript
  attResult = await ctx.attestationClient.pollAttestationByTx(
    sourceDomain,
    burnTxHash,
    onPollCallback,
    { expectedDestinationDomain: STELLAR_DOMAIN_ID }
  );
```

- [ ] **Step 4: Run, verify PASS**

Run: `npx jest packages/core/test/receive.test.ts --no-coverage`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/receive.ts packages/core/test/receive.test.ts
git commit -m "fix(core): request only Stellar-addressed messages from Iris"
```

---

### Task I2: Reconcile Lane A fixtures (Lane A)

**Files:**
- Modify as needed: `packages/core/test/receive.test.ts`, `packages/core/test/security.test.ts`, `packages/core/test/integration/**`, `packages/core/test/config.test.ts`.

**Why:** Track C removed the implicit Iris host. Any fixture that built a client through `createAnchorCCTP({})` without `network` or `attestationBaseUrl` now throws.

- [ ] **Step 1: Find every failing fixture**

Run: `npm run typecheck && npx jest packages/core/test --no-coverage`
Expected: failures naming `attestationBaseUrl is required` or `network required`.

- [ ] **Step 2: Apply one consistent fix**

For every fixture that represents a testnet deployment, pass `network: 'testnet'`. For fixtures that inject a fake fetch, pass `attestationBaseUrl: IRIS_SANDBOX` explicitly. Do not add a default back into `AttestationClient` or `createAnchorCCTP`.

- [ ] **Step 3: Run, verify PASS**

Run: `npx jest packages/core/test --no-coverage`
Expected: all suites pass.

- [ ] **Step 4: Commit**

```bash
git add packages/core/test
git commit -m "test(core): align Lane A fixtures with fail-closed network configuration"
```

---

### Task I3: Prove the five parity behaviors (Gate)

Each behavior must have a named, passing test. Run each command separately.

- [ ] **Step 1:** `npx jest packages/core/test --no-coverage -t "375-byte"`
- [ ] **Step 2:** `npx jest packages/core/test --no-coverage -t "no hook recipient"`
- [ ] **Step 3:** `npx jest packages/core/test --no-coverage -t "hookData names a different recipient"`
- [ ] **Step 4:** `npx jest packages/core/test --no-coverage -t "no host is rejected"`
- [ ] **Step 5:** `npx jest packages/core/test --no-coverage -t "contract destination"`
- [ ] **Step 6:** `npx jest packages/core/test --no-coverage -t "maxFee equal to amount"`

Expected: each command reports the named test passing. If any command matches nothing, stop. Fix the owning task; do not rename the test to make the command pass.

- [ ] **Step 7: Record the evidence**

Append to `docs/evidence/completion-summary.md`:

```text
CCTP parity gate 2026-12-03:
- 375-byte frame rejected before network I/O
- hookData recipient required and bound to destinationAddress
- no implicit Iris host
- C... destination settles without a classic trustline
- maxFee == amount rejected pre-broadcast
```

- [ ] **Step 8: Commit**

```bash
git add docs/evidence/completion-summary.md
git commit -m "test(core): record parity gate evidence"
```

---

### Task I4: Full gate (Gate)

- [ ] **Step 1: Close the deferred documentation item**

Confirm Lane A Task C2 is merged. Add or verify the 25-minute budget text (`attestationTimeoutMs`) in the docs touched by Task E7. Run `grep -rn "TODO(R11)" apps docs README.md`; expect no matches.

- [ ] **Step 2: Run lint, typecheck, tests with coverage**

```bash
npm run lint && npm run typecheck && npm run test -- --coverage
```

Expected: lint clean, typecheck clean, every suite passes.

- [ ] **Step 3: Compute coverage from the current tree**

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

Expected: statements and lines ≥ 90%. Measure the current tree. Do not compare against the stale 11-suite / 194-test baseline or 92.9/88.5/94.1 figures.

- [ ] **Step 4: Re-run the parity spot checks**

```bash
npx jest packages/core/test/cctp-message.test.ts packages/core/test/receive.test.ts \
  packages/core/test/attestation.test.ts packages/core/test/evm-burn.test.ts \
  packages/core/test/domains.test.ts packages/core/test/forwarder.test.ts --no-coverage
```

- [ ] **Step 5: Audit for weakened assertions**

```bash
git log --oneline main..HEAD
git diff main -- packages/core/test | grep -E "^-.*expect\(" | head -50
```

Every removed assertion must be justified in its commit body by a behavior change. Restore any unjustified removal.

- [ ] **Step 6: Confirm the spec's citations resolve**

```bash
grep -oE 'https://developers\.circle\.com[^ )]*' docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md
```

None may be `/cctp/supported-domains`, `/cctp/v2`, or `/cctp/quickstart`.

- [ ] **Step 7: Confirm lane ownership**

```bash
git diff --stat main -- packages/core/src
```

Map every changed file to the ownership table in `00-overview.md`. No lane may have edited the other lane's source.

- [ ] **Step 8: Final commit for any gate fixes**

```bash
git add -A packages/core packages/cli docs apps
git commit -m "test: close the parity gate"
```

---

## Program self-review checklist

- [ ] Every correction R1–R12 in `00-overview.md` is applied or explicitly rejected with a written reason.
- [ ] Phase 0 landed before both lanes.
- [ ] No lane changed a cross-track contract unilaterally.
- [ ] Deliberate divergences are commented at the code site: 5xx retry in Iris, zero-magic hook bytes, forced `destinationCaller`.
- [ ] Out-of-scope items remain untouched: no `stellar/burn` module, no V1 paths, no re-attestation automation, no fee-stats integration.
- [ ] `graphify-out/graph.json` remains absent; no task depends on it.
