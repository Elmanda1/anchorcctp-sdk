# Lane A — Inbound Frame, Replay, Trustline, and Iris

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `receive()` refuse frames that contradict the caller's request, support contract destinations, separate sponsor and owner signing, enforce finality, and make Iris polling behave like Circle's documented contract.

**Architecture:** Lane A runs after Phase 0 and owns six source files. It executes Track A first (frame and settlement semantics), then Track C (Iris and configuration), then the two integration seams that touch only Lane A files.

**Tech Stack:** TypeScript, Jest, Circle Iris v2 API, `@stellar/stellar-sdk`.

**Spec:** `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md`

**Detailed task sources:**
- Track A: `docs/superpowers/plans/2026-11-08-cctp-parity/02-track-a-inbound.md`
- Track C: `docs/superpowers/plans/2026-11-08-cctp-parity/06-track-c-iris.md`

Read the source task before each task below. This file records the execution order, ownership, and corrections. Where a correction conflicts with the source task, the correction wins.

## Global constraints

- TDD: red test, minimal implementation, green, commit.
- Amount and fee math stays `bigint`.
- Do not edit files owned by Lane B: `evm/burn.ts`, `evm/hook.ts`, `domains/index.ts`, `forwarder/index.ts`, or shipped docs.
- Per-task gate: `npm run lint && npm run typecheck`, then the focused Jest file.

---

## Track A — inbound frame trust boundary

### Task A1: Decode the full V2 message

**Files:**
- Modify: `packages/core/src/cctp-message.ts`
- Test: `packages/core/test/cctp-message.test.ts`

**Interfaces:**
- Produces: `decodeCctpMessage(hex: string): DecodedCctpMessage`, `MIN_MESSAGE_BYTES = 376`, `HOOK_DATA_ABS = 376`, `DecodedCctpMessage`; `parseTransferAmounts` remains as a delegating alias.

- [ ] **Step 1:** Copy the failing tests from source Task A1.
- [ ] **Step 2:** Run `npx jest packages/core/test/cctp-message.test.ts --no-coverage`. Confirm failure for the missing exports and the 375-byte frame.
- [ ] **Step 3:** Implement strict hex validation, the 376-byte floor, and every field at the canonical offsets.
- [ ] **Step 4:** Run the focused test. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): decode full CCTP v2 message and require the 376-byte canonical length`.

### Task A2: Bind the attested frame to the caller's parameters

**Files:**
- Modify: `packages/core/src/receive.ts`
- Test: `packages/core/test/receive.test.ts`

**Interfaces:**
- Consumes: `decodeCctpMessage` (A1), `contractStrkeyToBytes32` from `evm/hook.js`.
- Produces: internal `validateInboundFrame(frame, expected)`; `ReceiveParams.sourceChainBlockNumber?: number`.

**Correction R6:** Reject a frame with no hook recipient. The forwarder route always requires `hookData` to name the destination, so absence is not a skip condition.

Add this failing test before implementing:

```typescript
test('rejects a forwarder frame with no hook recipient', async () => {
  const rigged = makeAnchor({ frameHookRecipient: undefined });
  await expect(rigged.receive({
    sourceDomain: 6,
    burnTxHash: '0x' + '66'.repeat(32),
    destinationAddress: G_DEST,
    amount: 1_000_000n,
  })).rejects.toThrow(/hookData recipient is missing/);
});
```

Implement the corresponding guard in `validateInboundFrame`:

```typescript
  const declared = translateToStellar(expected.destinationAddress);
  if (frame.hookRecipient === undefined) {
    throw new AttestationVerificationError('frame', 'hookData recipient is missing');
  }
  if (frame.hookRecipient !== declared) {
    throw new AttestationVerificationError(
      'frame',
      `hookData recipient ${frame.hookRecipient} does not match destinationAddress ${declared}`
    );
  }
```

- [ ] **Step 1:** Write the source Task A2 tests plus the R6 test above.
- [ ] **Step 2:** Run `npx jest packages/core/test/receive.test.ts --no-coverage -t "hookData names|hookData recipient is missing|sourceDomain differs|non-V2 header|not the configured forwarder|feeExecuted"`. Confirm failure.
- [ ] **Step 3:** Implement `validateInboundFrame`, resolve the forwarder before the trustline step, and delete the later duplicate lookup.
- [ ] **Step 4:** Run the full `receive.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): bind attested message to destination, forwarder, and source domain`.

### Task A3: Trustline classification for G, M, and C destinations

**Files:**
- Modify: `packages/core/src/receive.ts`
- Modify: `packages/core/src/trustline/index.ts`
- Test: `packages/core/test/receive.test.ts`, `packages/core/test/trustline.test.ts`

**Interfaces:**
- Produces: `isClassicAccount(dest: string): boolean`.

**Correction R7:** `M...` is a muxed pointer to an underlying account and still requires the underlying USDC trustline. Return `true` for valid `G...` and valid `M...`; return `false` only for `C...`.

```typescript
export function isClassicAccount(dest: string): boolean {
  return (
    typeof dest === 'string' &&
    (StrKey.isValidEd25519PublicKey(dest) || StrKey.isValidMed25519PublicKey(dest))
  );
}
```

Add the `M...` assertion to the classification test:

```typescript
test('classifies G, M, and C StrKeys', () => {
  expect(isClassicAccount('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF')).toBe(true);
  expect(isClassicAccount('MCX2EQXSPCHMBSEGYZRVTZWOIDRXWRWYEFRTCNVOZPYXE4QEFPKNUAAAAAAAAAAAABFBI')).toBe(true);
  expect(isClassicAccount(CONTRACT_DEST)).toBe(false);
});
```

- [ ] **Step 1:** Write the source Task A3 tests plus the `M...` assertion.
- [ ] **Step 2:** Run the focused tests. Confirm failure.
- [ ] **Step 3:** Implement `isClassicAccount`. Wrap the trustline block in `if (isClassicAccount(stellarDestination))`. Guard dust-collector validation with `dust > 0n`.
- [ ] **Step 4:** Run both focused files. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): support contract destinations without classic trustlines`.

### Task A4: Split sponsor and owner signing roles

**Files:**
- Modify: `packages/core/src/receive.ts`
- Test: `packages/core/test/receive.test.ts`

**Interfaces:**
- Produces: `ReceiveParams.sponsorSigner?: SignerCallback`; `signer` means the destination owner and is used for change-trust only; `sponsorSigner` defaults to `signer`.

- [ ] **Step 1:** Copy the source Task A4 failing test.
- [ ] **Step 2:** Run it. Confirm failure.
- [ ] **Step 3:** Resolve `ownerSigner` and `sponsorSigner`; use owner for trustline creation and sponsor for `submitMint`.
- [ ] **Step 4:** Run `receive.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): separate sponsor mint signer from destination trustline signer`.

### Task A5: Enforce and record the executed finality tier

**Files:**
- Modify: `packages/core/src/receive.ts`
- Modify: `packages/core/src/replay/index.ts`
- Test: `packages/core/test/receive.test.ts`

**Interfaces:**
- Produces: `ReceiveParams.minFinalityThreshold?: number`; `SettlementRecord.minFinalityThresholdExecuted?: number` and `delayReason?: string | null`.

**Correction R8:** The decoded frame is authoritative. `frame.finalityThresholdExecuted` is a uint32 at byte 144. Use the Iris result only when the frame field is absent.

```typescript
  const executedTier = frame.finalityThresholdExecuted
    ?? attResult.finalityThresholdExecuted;
  if (params.minFinalityThreshold !== undefined
      && executedTier !== undefined
      && executedTier < params.minFinalityThreshold) {
    throw new AttestationVerificationError(
      burnTxHash,
      `executed finality ${executedTier} is below requested ${params.minFinalityThreshold}`
    );
  }
```

Add a test where the fixture omits `attResult.finalityThresholdExecuted` but the frame carries `2000`; the settlement record must contain `2000`.

- [ ] **Step 1:** Write the source Task A5 test plus the frame-authoritative test.
- [ ] **Step 2:** Run the focused test. Confirm failure.
- [ ] **Step 3:** Implement the tier check and record both optional fields.
- [ ] **Step 4:** Run `receive.test.ts` and `replay.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `feat(core): enforce and record the executed finality tier`.

---

## Track C — Iris client semantics

### Task C1: Classify Iris responses instead of retrying everything

**Files:**
- Modify: `packages/core/src/attestation/index.ts`
- Test: `packages/core/test/attestation.test.ts`

**Interfaces:**
- Consumes: `AttestationRequestError` (Phase 0).
- Produces: `AttestationClientOptions.max404Retries?: number` (default 3).

**Correction R12:** Give HTTP 404 its own message. It means "not indexed yet", not "malformed or unauthorized".

```typescript
if (status === 404) {
  super(
    'ATTESTATION_REQUEST_FAILED',
    'Iris has no attestation for this transaction after the configured 404 retry budget (HTTP 404).'
  );
}
```

Also reset the consecutive-404 counter on any non-404 response so "consecutive" is literal.

- [ ] **Step 1:** Copy the source Task C1 tests plus a 404-message assertion.
- [ ] **Step 2:** Run `npx jest packages/core/test/attestation.test.ts --no-coverage`. Confirm failure.
- [ ] **Step 3:** Implement the classifier, the bounded 404 counter with reset, terminal 400/429, and rethrow typed errors outside the retry catch.
- [ ] **Step 4:** Run the focused test. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): classify Iris responses instead of retrying every failure`.

### Task C2: Give polling a route-aware deadline

**Files:**
- Modify: `packages/core/src/attestation/index.ts`
- Modify: `packages/core/src/config.ts`
- Test: `packages/core/test/attestation.test.ts`, `packages/core/test/config.test.ts`

**Interfaces:**
- Produces: `AttestationClientOptions.timeoutMs` (default `25 * 60 * 1000`) and `signal?: AbortSignal`; `AnchorCCTPConfig.attestationTimeoutMs?: number`.

**Correction R2:** The retry cap must not end the poll before the deadline. Either raise the default cap to at least 200 attempts or drive the loop by the deadline with `maxRetries` as a safety cap.

Add this test, which fails under the old default:

```typescript
test('default retry cap can outlast a Standard attestation', () => {
  const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: jest.fn() });
  const maxRetries = (client as unknown as { maxRetries: number }).maxRetries;
  const maxIntervalMs = (client as unknown as { maxIntervalMs: number }).maxIntervalMs;
  expect(maxRetries * maxIntervalMs).toBeGreaterThanOrEqual(20 * 60 * 1000);
});
```

- [ ] **Step 1:** Write the source Task C2 tests plus the R2 test.
- [ ] **Step 2:** Run the focused tests. Confirm failure.
- [ ] **Step 3:** Add the options and fields, make sleep abortable, and enforce the deadline at the loop head.
- [ ] **Step 4:** Run `attestation.test.ts` and `config.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): give attestation polling a route-aware deadline and abort support`.

### Task C3: Bind the Iris host to the network and fail closed

**Files:**
- Modify: `packages/core/src/attestation/index.ts`
- Modify: `packages/core/src/config.ts`
- Test: all files returned by the scanner below.

**Interfaces:**
- Produces: `IRIS_MAINNET`, `IRIS_SANDBOX`, `resolveAttestationBaseUrl(network?)`; `AttestationClientOptions.network?: 'testnet' | 'mainnet'`; the constructor throws `InvalidConfigError` when no host is resolvable.

**Correction R3:** Add `network` to `AttestationClientOptions`.

**Correction R4:** Run this scanner and update every result. The list below is the expected set, not a substitute for the scan.

```bash
grep -rn "new AttestationClient(" packages apps api scripts \
  --include='*.ts' --include='*.tsx' --include='*.mjs' | grep -v node_modules | grep -v dist
grep -rn "createAnchorCCTP({" packages apps api scripts \
  --include='*.ts' --include='*.tsx' | grep -v node_modules | grep -v dist
```

Expected constructor files:
- `packages/core/test/attestation.test.ts`
- `packages/core/test/branch-coverage.test.ts`
- `packages/core/test/integration/attestation.test.ts`
- `packages/core/test/integration/testnet-gated.test.ts`
- `packages/cli/src/commands/verify.ts`
- `scripts/testnet-receive.ts`
- `packages/core/src/config.ts`

Expected factory files:
- `packages/core/test/receive.test.ts`
- `packages/core/test/security.test.ts`
- `packages/core/test/config.test.ts`
- `packages/core/src/testnet-config.ts`
- `packages/core/examples/receive-quickstart.ts`

Every fixture must pass an explicit `baseUrl`, `network`, or both. For tests, also isolate the environment:

```typescript
const old = process.env.CIRCLE_ATTESTATION_BASE_URL;
delete process.env.CIRCLE_ATTESTATION_BASE_URL;
afterEach(() => {
  if (old === undefined) delete process.env.CIRCLE_ATTESTATION_BASE_URL;
  else process.env.CIRCLE_ATTESTATION_BASE_URL = old;
});
```

- [ ] **Step 1:** Write the source Task C3 tests plus the interface addition and env-isolation test.
- [ ] **Step 2:** Run the focused tests. Confirm failure.
- [ ] **Step 3:** Implement host resolution and cross-network rejection. Do not restore an implicit host default.
- [ ] **Step 4:** Run the scanners and repair every fixture. Then run `npx jest packages/core/test --no-coverage`.
- [ ] **Step 5:** Commit: `fix(core): bind Iris host to network and fail closed without one`.

### Task C4: Disambiguate multi-message transactions

**Files:**
- Modify: `packages/core/src/attestation/index.ts`
- Test: `packages/core/test/attestation.test.ts`

**Interfaces:**
- Produces: `pollAttestationByTx(sourceDomain, txHash, onPoll?, opts?: { expectedDestinationDomain?: number })`.

**Correction R5:** If a destination domain is supplied and no complete message matches, throw. Never fall back to an arbitrary complete message.

```typescript
if (opts?.expectedDestinationDomain !== undefined && narrowed.length === 0) {
  throw new AttestationVerificationError(
    txHash,
    `no complete message is addressed to destination domain ${opts.expectedDestinationDomain}`
  );
}
const msg = narrowed[0] ?? complete[0];
```

Add the zero-match test:

```typescript
test('rejects when no complete message matches the expected destination', async () => {
  const evm = {
    message: '0x' + 'aa'.repeat(400),
    attestation: '0x' + 'dd'.repeat(65),
    status: 'complete',
    decodedMessage: { destinationDomain: '6' },
  };
  const fetchImpl = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ messages: [evm] }),
  });
  const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0 });
  await expect(client.pollAttestationByTx(
    6,
    '0x' + 'de'.repeat(32),
    undefined,
    { expectedDestinationDomain: 27 }
  )).rejects.toThrow(/no complete message is addressed to destination domain 27/);
});
```

- [ ] **Step 1:** Copy the source Task C4 tests plus the zero-match test.
- [ ] **Step 2:** Run the focused test. Confirm failure.
- [ ] **Step 3:** Implement narrowing and the zero-match rejection.
- [ ] **Step 4:** Run `attestation.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): disambiguate multi-message attestations`.

### Task C5: Tighten the shape checks

**Files:**
- Modify: `packages/core/src/attestation/index.ts`
- Test: `packages/core/test/attestation.test.ts`

- [ ] **Step 1:** Copy the source Task C5 failing tests.
- [ ] **Step 2:** Run them. Confirm failure.
- [ ] **Step 3:** Require a message of at least 376 bytes and a signature length that is a positive multiple of 65 bytes.
- [ ] **Step 4:** Run `attestation.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): require canonical message and multi-sig attestation lengths`.

---

## Integration seams owned by Lane A

### Task I1: Pass the expected destination domain into Iris polling

**Files:**
- Modify: `packages/core/src/receive.ts`
- Test: `packages/core/test/receive.test.ts`

- [ ] **Step 1:** Copy the source Task I1 test. Assert the fourth argument is `{ expectedDestinationDomain: 27 }`.
- [ ] **Step 2:** Run it. Confirm failure.
- [ ] **Step 3:** Pass the options object through the injected-client and default-client call paths.
- [ ] **Step 4:** Run `receive.test.ts`. Expect PASS.
- [ ] **Step 5:** Commit: `fix(core): request only Stellar-addressed messages from Iris`.

### Task I2: Reconcile Lane A fixtures

**Files:**
- Modify as needed: `packages/core/test/receive.test.ts`, `packages/core/test/security.test.ts`, `packages/core/test/integration/**`, `packages/core/test/config.test.ts`.

- [ ] **Step 1:** Run `npm run typecheck && npx jest packages/core/test --no-coverage`.
- [ ] **Step 2:** For every fixture representing a testnet deployment, pass `network: 'testnet'`. For fake-fetch fixtures, pass `attestationBaseUrl: IRIS_SANDBOX`. Do not add a default back into `AttestationClient` or `createAnchorCCTP`.
- [ ] **Step 3:** Run `npx jest packages/core/test --no-coverage`. Expect all suites pass.
- [ ] **Step 4:** Commit: `test(core): align Lane A fixtures with fail-closed network configuration`.

---

## Lane A completion gate

- [ ] `npm run lint && npm run typecheck`
- [ ] `npx jest packages/core/test/cctp-message.test.ts packages/core/test/receive.test.ts packages/core/test/trustline.test.ts packages/core/test/replay.test.ts packages/core/test/attestation.test.ts packages/core/test/config.test.ts --no-coverage`
- [ ] Record any source behavior delegated to the gate in the lane handoff.
- [ ] Report commits and the exact gate output to the integration owner.
