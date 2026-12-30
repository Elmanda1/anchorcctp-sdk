# Spec: AnchorCCTP Phase 2 (Instaward 2)

Status: approved (Phase Z), 2026-12-16 · Source: *AnchorCCTP SDK 2 — Instawards SOW* (30 days, $5,000, 2 devs × 20 dev-days)
Plan: `tasks/plan.md` · Tasks: `tasks/todo.md` · Checks: `tasks/plan_verify.sh`

## 1. Goals

Each goal is stated as something a user or reviewer can observe. All three match SOW §6.1.

| ID | Goal | Observable when |
|---|---|---|
| G1 | CCTP v2 parity | An anchor can receive from a Solana or Sui source. `receive()` reports the finality and fee that actually executed. hookData can carry anchor metadata. `core-sdk@1.2.0` and `cli@1.2.0` are on npm with core coverage ≥90%. |
| G2 | Outbound `send()` | `cctp.send()` and `anchor-cctp send` move USDC from Stellar to an EVM chain. A saved receipt holds a real burn hash and a real mint hash. `1.3.0` is on npm. |
| G3 | Hook Relay and E2E | A transfer carrying hookData produces a signed webhook and a SEP-6/24 callback. The persistent delivery log records each attempt. anchorcctp.dev shows inbound, outbound and relay state. `relay@1.0.0` is on npm, and a runbook and a video exist. |

## 2. Scope

**PRD gate.** `docs/PRD.md` §4.2 lists outbound CCTP, the SEP-6/24 Hook Relay and CCTP Hooks as out of scope, and requires a new Instaward to add them. This SOW is that Instaward. Plan task Z1 amends the PRD before any code lands, as AGENTS.md §0 requires.

**Out of scope (from the SOW):**
- a Java/Kotlin Anchor Platform plugin (the relay *calls* Anchor Platform's API; it is not a plugin)
- a custom Soroban routing contract
- an APM or analytics dashboard
- multi-sig or custody integrations
- KYC/AML or fiat rails
- native mobile apps
- a formal audit, an SLA or paid support

## 3. Baseline (`main` at `26272cd`, `v1.1.0` tagged at `3e23e2d`)

**Already shipped:**
- the full 376-byte `MessageV2`/`BurnMessageV2` decode (`cctp-message.ts`)
- Iris fee quotes per tier (`attestation/fees.ts`)
- Fast and Standard threshold constants and `depositForBurnWithHook` (`evm/burn.ts`)
- the forwarder hookData encoder (`evm/hook.ts`)
- inbound frame validation (`receive.ts`)

**Gaps this spec closes:**
1. `normalizeBurnTxHash` accepts only EVM hashes.
2. hookData can only carry the forwarder recipient.
3. `receive()` hides the finality executed, the fee executed and Fast→Standard degradation.
4. There is no outbound path.
5. There is no relay.
6. The v1.1.0 bump (`3e23e2d`, tag `v1.1.0`) is merged on `main` but unpublished (`core-sdk@1.0.1`, `cli@1.0.2` on npm). Option A: publish `1.1.0` as the v1 inbound parity baseline, then target `1.2.0` (W1) and `1.3.0` (W2) for Phase 2.

## 4. Contracts (interface first)

All `core` additions are exported only from `packages/core/src/index.ts`. Every change is an addition: existing signatures and outputs stay byte-identical.

### 4.1 Source transaction hashes

```ts
/** Canonicalises a burn tx hash for its source domain's network type. Throws InvalidSourceTxHashError. */
export function normalizeSourceTxHash(sourceDomain: number, hash: string): string;
/** EVM-only; prefer normalizeSourceTxHash. Kept until 2.0. No @deprecated tag: @typescript-eslint/no-deprecated would flag the SDK's own uses. */
export function normalizeBurnTxHash(hash: string): string;
```

| networkType | Domains | Accepts | Canonical |
|---|---|---|---|
| EVM | 0,1,2,3,6,… | `0x` + 64 hex | lowercase (v1 behaviour) |
| SVM | 5 | base58 → 64 bytes | base58, case kept |
| Move | 8 (Sui) | base58 → 32 bytes | base58, case kept |
| Move | 9 (Aptos) | `0x` + 1–64 hex | lowercase, left-padded to 64 |
| Cairo | 25 | `0x` + ≤64 hex | lowercase, left-padded to 64 |

Iris-confirmed 2026-12-16: the sandbox `/v2/messages/{5,8}?transactionHash=` accepts the chain-native base58 form as-is and is case-sensitive (a lowercased Solana signature returns 404). Sui digests of 43 and 44 characters both resolve. Recorded responses live in `packages/core/test/fixtures/iris/`.

**Replay key:** EVM keys stay exactly as in v1, so existing `FileReplayStore` files keep working. Non-EVM keys are `${sourceDomain}:${canonical}`. For a non-EVM `0x` hash (Aptos, Starknet) `receive()` also checks the legacy v1 key, so a transfer stored by v1 is never credited twice after the upgrade. Base58 is decoded by an internal decoder with no new dependency.

### 4.2 hookData

Circle's forwarder (`stellar-cctp` `contracts/cctp-forwarder/src/message.rs` `validate_hook_data`, commit `45746f2`, read 2026-12-16) checks three things: `len >= 32`, the u32be version at offset 24 equals `0`, and `len >= 32 + L`. **It does not check the first 24 bytes, and it ignores bytes after the recipient strkey**, so AnchorCCTP appends an optional envelope there. Our decoder applies exactly the same three checks, so it never disagrees with the forwarder about which bytes are the recipient.

```
inbound : [24 bytes, unchecked (we write 0x00) | u32be 0 | u32be L | L-byte strkey] ["ACTP" | u8 1 | TLV…]
outbound:                                               ["ACTP" | u8 1 | TLV…]
TLV     : u8 type | u16be len | bytes
```

| Type | Field | Limit |
|---|---|---|
| 0x01 | `memo` (`u8` kind: 0 text / 1 id / 2 hash, then the value) | text ≤28 B, id u64, hash 32 B |
| 0x02 | `anchorTransactionId` | UTF-8, ≤64 B |
| 0x03 | `routeId` | `[a-z0-9-]`, ≤32 B |
| 0x04 | `opaque` | ≤256 B |

```ts
export interface HookMetadata { memo?: Memo; anchorTransactionId?: string; routeId?: string; opaque?: Uint8Array }
/** Builds hookData; throws HookDataError on any limit or duplicate violation. */
export function encodeHookData(input: { forwardRecipient?: string; metadata?: HookMetadata }): `0x${string}`;
/** Parses hookData; never throws on a foreign or malformed envelope (metadata: undefined). */
export function decodeHookData(hex: string): {
  forwardRecipient?: string; metadata?: HookMetadata;
  unknownEntries: { type: number; bytes: Uint8Array }[]; raw: `0x${string}`;
};
```

- The envelope is capped at 1 KiB.
- `buildCctpForwarderHookData` delegates to `encodeHookData`, and its output is unchanged.
- **Trust rule:** the burner chose the hookData. It is a routing hint, never an authority for an amount or a recipient.

### 4.3 `receive()` additions

```ts
interface ReceiveResult {           // existing fields unchanged
  finality: { requested: number; executed: number; mode: 'fast' | 'standard' };
  fee: { max: bigint; executed: bigint };
  hook: ReturnType<typeof decodeHookData>;
}
```

- New event: `transfer.degraded`, emitted as the emitter key `onDegraded` (payload `{ burnTxHash, sourceDomain?, reason }`) to match the existing `onX` keys. It fires at most once per `receive()` when Iris reports `delayReason: 'insufficient_fee'`. Polling continues within the existing deadline.
- `DomainMeta` gains `fastSource: boolean`. It is false for domain 27, because Circle lists Fast as N/A with Stellar as the source.
- New pure helper: `resolveMaxFee(amount: bigint, minimumFeeBps: number, opts?: { bufferBps?: number }): bigint` (extending the existing `evm/burn.ts` signature backward-compatibly). It rounds up, and it scales bps to an integer before the multiply so no float touches an amount.
- New Iris read: `fetchFastBurnAllowance()` calls `GET /v2/fastBurn/USDC/allowance`. The response is `{ allowance: <decimal USDC number>, lastUpdated }` (recorded 2026-12-16), so the allowance is read from the raw response text into 6-decimal bigint units, never through `JSON.parse` numbers. A Fast burn above the allowance throws `FastTransferUnavailableError`. It never quietly downgrades to Standard.

### 4.4 `send()`

```ts
export interface SendParams {
  amountStroops: bigint; destinationDomain: number; mintRecipient: string;
  destinationCaller?: string; mode?: 'standard' | 'fast'; maxFee?: bigint; feeBufferBps?: number;
  metadata?: HookMetadata; idempotencyKey: string; sourceAccount: string;
  signer: SignerCallback; destinationMinter?: DestinationMinter;
}
export interface SendResult {
  idempotencyKey: string; status: 'burned' | 'attested' | 'minted';
  burnTxHash: string; cctpAmount: bigint; dustStroops: bigint; maxFee: bigint;
  message?: string; attestation?: string; mintTxHash?: string; destinationDomain: number;
}
export interface DestinationMinter { mint(message: string, attestation: string): Promise<{ txHash: string }> }
/** Burns USDC on Stellar, waits for attestation, optionally mints on the destination. Idempotent per key. */
export function send(params: SendParams, ctx: SendContext): Promise<SendResult>;
/** EVM DestinationMinter calling MessageTransmitterV2.receiveMessage via a caller-supplied viem WalletClient. */
export function createEvmMinter(opts: { walletClient: WalletClient; chainId: number }): DestinationMinter;
```

- The burn calls Circle's `TokenMessengerMinterV2` (`contracts/token-messenger-minter-v2/src/contract.rs`, commit `45746f2`, read 2026-12-16). There are two entry points:
  - `deposit_for_burn(caller, amount, destination_domain, mint_recipient, burn_token, destination_caller, max_fee, min_finality_threshold)`, 8 args, used when there is no metadata.
  - `deposit_for_burn_with_hook(…same 8…, hook_data)`, used when there is metadata. It panics with `HookDataEmpty` on empty `hook_data`.
- **Approval first.** The contract pulls funds with `token.transfer_from(contract, caller, contract, amount)`, so `caller` must first `approve` the TokenMessengerMinterV2 contract on the USDC SAC for at least `amount`. Circle's own tests do this. `send()` checks the allowance and adds an `approve` step when it is short. The idempotency record covers that step too.
- **Units.** `amount` and `max_fee` are in local decimals (stroops, 7 dp). `SendParams.maxFee` and `SendResult.maxFee` are canonical 6-dp units, like Iris quotes and `ReceiveResult.fee`. The XDR passes `maxFee × 10`. The contract converts both values to canonical units, strips sub-micro dust (leaving it in the caller's account), and panics on `MaxFeeMustBeLessThanAmount`, `InsufficientMaxFee` (Stellar has an on-chain min fee) and `BurnAmountTooSmall`.
- Solana minting is an interface only, with a documented example. Core gets no Solana dependency.

### 4.5 Errors

Each new error extends `AnchorCCTPError` and has a stable `code` and a `remediation`. Callers branch on `code`; the messages are not part of the contract.

`InvalidSourceTxHashError`, `HookDataError`, `FastTransferUnavailableError`, `FastTransferUnsupportedError`, `DestinationNotSupportedError`, `BurnFailedError` (carries the Soroban error name), `IdempotencyConflictError`, `DestinationMintError`.

### 4.6 CLI (all JSON on stdout, a human line on stderr, non-zero exit on error)

| Command | New |
|---|---|
| `verify` | `--source-domain` and non-EVM hashes. Output adds `finality`, `fee`, `hook` and `delayReason`. (`listen` is unchanged: it reads Horizon effects for a Stellar account and takes no burn hash.) |
| `domains` | Output adds `fastSource` and `networkType`. |
| `hook encode\|decode` | New command for building and inspecting hookData. |
| `send` | `--amount --to-domain --recipient --idempotency-key [--network] [--max-fee] [--fee-buffer-bps] [--memo] [--anchor-tx-id] [--route-id] [--mint --rpc-url] [--dry-run]` |

- Success: the command's result object itself, with bigints written as decimal strings. This is what `init`, `verify`, `domains`, `listen` and `hook` already print.
- Error: `{ "error", "code", "remediation" }` on stdout plus an `[ERROR] …` line on stderr, as every existing command does (`packages/cli/src/commands/*.ts`).
- `send` reads the signing key from `ANCHOR_CCTP_SENDER_SECRET` and the minting key from `ANCHOR_CCTP_EVM_MINTER_KEY`. A key passed as a flag is refused. Neither key is ever logged.

### 4.7 Relay (`@anchor-cctp/relay`, depends on `core` only)

```ts
export function createRelay(config: RelayConfig): {
  start(): Promise<void>; stop(): Promise<void>;
  ingest(t: SettledTransfer): Promise<void>; deliveries: DeliveryLog;
};
/** Verifies a Standard Webhooks HMAC signature in constant time. */
export function verifyWebhookSignature(headers: Headers, body: string, secret: string, toleranceSec?: number): boolean;

export interface SettledTransfer {
  transferId: string; direction: 'inbound' | 'outbound';
  sourceDomain: number; destinationDomain: number; sourceTxHash: string; settlementTxHash: string;
  amount: string; recipient: string; hook: { metadata?: HookMetadata; raw: string }; settledAt: string;
}
```

- **Webhook body:** `{ "type": "cctp.transfer.settled", "version": 1, "id": deliveryId, "data": SettledTransfer }`. The schema lives at `packages/relay/schemas/settled-transfer.v1.json`.
- **Headers:** `webhook-id`, `webhook-timestamp`, and `webhook-signature: v1,<base64 HMAC-SHA256(id.timestamp.body)>`. Per the Standard Webhooks spec:
  - The HMAC key is the base64-decoded part of a `whsec_…` secret.
  - The header may carry several space-separated signatures during secret rotation, and `verifyWebhookSignature` accepts a match on any one.
  - The timestamp is checked against a tolerance (default 300 s).
- **SEP-6/24 adapters:**
  - `anchor-platform`: for an inbound transfer that settles a SEP-6/24 **deposit**, a JSON-RPC call to `notify_onchain_funds_sent` with `stellar_transaction_id` set to the mint tx.
    - Verified in Anchor Platform 5.0.2 (`NotifyOnchainFundsSentHandler`): it accepts only `deposit`/`deposit-exchange` transactions in `pending_anchor` or `pending_stellar`.
    - `notify_onchain_funds_received` is the withdrawal call. It needs a `withdrawal` in `pending_user_transfer_start`, funded by the user's payment to the anchor. A CCTP burn is not such a payment, so outbound transfers use the webhook or `callback` adapter, never an AP call.
    - The SOW asks only for deposit triggers. R1 records the request/response fixture.
    - Fixture: `packages/relay/test/fixtures/anchor-platform/` holds the docs example for `notify_onchain_funds_sent` (read 2026-12-21; source URL in its README). The Anchor Platform version the demo anchor runs is **unconfirmed**; only 5.0.2 is verified from source.
  - `callback`: a signed POST to the anchor's own handler.
- **HTTP endpoints** (bearer-authenticated): `GET /health`, `GET /deliveries`, `GET /deliveries/stream` (SSE), `POST /deliveries/:id/redeliver`, `POST /ingest`.
- **Binary:** `anchor-cctp-relay start|deliveries|redeliver`.

## 5. Boundaries

Validation, narrowing and error mapping happen only at these edges. Code inside an edge trusts the domain types and stays pure.

| Boundary | Untrusted input | Parsed into / guarded by |
|---|---|---|
| CLI args and env | flags, keys | `SendParams`; secrets read once and wrapped in a `SignerCallback` |
| Iris API | messages, fees, allowance | decoded frame checked against the caller's request; fee tier parsed; fail closed |
| Soroban RPC and Horizon | simulate/submit results, events | typed result or `BurnFailedError`/`MintFailedError`; event cursor validated |
| hookData from chain | burner-chosen bytes | `decodeHookData` never throws, and the result is used only as a routing hint |
| Relay config | URLs, secrets env names | https plus an allowlist; `http://localhost` only with an explicit flag; secrets resolved from env |
| Relay HTTP | `/ingest`, `/redeliver` | bearer token, then `SettledTransfer` schema |
| Webhook receivers | responses | status class only; redirects not followed |

**Pure functions inside these edges** (no I/O, so they are cheap to test):
- `normalizeSourceTxHash`
- `encodeHookData` / `decodeHookData`
- `resolveMaxFee`
- `planSend`: params plus fee quote → burn plan
- `buildDepositForBurnXdr`
- the relay `route(transfer, rules)`
- `nextAttempt(attempt, response)`
- `sign` / `verifyWebhookSignature`

`send()`, the relay sources and the dispatchers are thin shells around them.

## 6. Behaviour Rules

**`send()`:**
1. **Inputs.** The destination must be allow-listed and must not be 27. The amount must be greater than 0 and within `MAX_CCTP_AMOUNT × 10` stroops. The recipient must decode to a non-zero 32 bytes.
2. **Dust.** Only `cctpAmount × 10` stroops are burned. The remainder `amountStroops % 10` stays in the sender's account and is returned as `dustStroops`.
3. **Fee.** Use `maxFee` if given. Otherwise take the Iris Standard quote plus `feeBufferBps`. `maxFee >= cctpAmount` is refused.
4. **Idempotency.** The record is written *before* the burn.
   - Same key, same params: resume from the recorded state, never burning a second time.
   - Same key, different params: `IdempotencyConflictError`.
   - Unreadable store: fail closed with no burn.
5. **Fast mode.** Refused while `CCTP_DOMAINS[27].fastSource` is false.
6. **EVM mint.** A nonce-already-used revert counts as already minted.

**Relay:**
1. **Notify only.** The relay holds no keys and moves no funds.
2. **Delivery id.** It is `hash(transferId:routeId)`, so restarts and duplicate sources produce no second logical delivery.
3. **Retries.** Backoff with full jitter: base 2s, ×2, cap 1h, at most 8 attempts, then `dead`. `Retry-After` is honoured.
   - Retried: 5xx, 408, 429 and network errors.
   - Dead at once: any other 4xx.
4. **SEP trigger.** Fires only when `anchorTransactionId` is present. Otherwise the route's webhook is used.
5. **Delivery log.** It stores status, timing and HTTP code, and never stores headers, secrets or raw attestation.
6. **Receivers.** The runbook tells receivers to dedupe on `webhook-id` and to check the amount and transaction id against their own pending transaction before crediting.

## 7. Test Seams (Approved 2026-12-16 in Z3)

Tests sit only at these public seams. Boundary fakes return data recorded from the real service (Iris sandbox responses, Soroban simulate results, Anchor Platform docs examples). They never return hand-invented shapes, which avoids mock drift.

| # | Seam | Catches | Misses |
|---|---|---|---|
| S1 | `normalizeSourceTxHash`, `encodeHookData`/`decodeHookData`, `resolveMaxFee` (pure) | format, limit and rounding errors; byte compatibility with v1 hookData | how Iris and the forwarder treat the bytes on-chain |
| S2 | `receive()` with recorded Iris and Soroban fakes | non-EVM receive, replay, finality and fee reporting, the degraded event | live network drift |
| S3 | `send()` with recorded Iris and Soroban fakes and a fake `DestinationMinter` | state machine, resume without re-burn, dust, fee, refusals | real contract rejections (covered by S6) |
| S4 | CLI process: argv in, stdout/stderr/exit code out | the JSON contract, secret handling, actionable errors | SDK internals |
| S5 | `createRelay` with a local HTTP receiver | signing, retries, dead-letter, routing, the SEP body, URL safety, log persistence | the real Anchor Platform |
| S6 | Testnet scripts (`testnet:send`, `e2e-phase2`) | real contract, Iris and EVM behaviour; this is the SOW evidence | regressions between runs (not run in CI) |

## 8. Definition of Done (project-wide, reused unchanged)

A task is done when its acceptance criteria are met **and** all of the following hold:

- Its check in `tasks/plan_verify.sh` prints PASS. The test was seen failing before the code was written (AGENTS.md §1).
- `npm run verify` is green (check:rules, typecheck, lint, test with coverage, build), with `core` ≥90% lines and, after R2, `relay` ≥90% lines.
- Money math is bigint only. No secret is accepted, stored or logged in `core` or `relay`. New deps are pinned and `npm audit` is clean or waived in `docs/AUDIT-WAIVERS.md`.
- The AGENTS.md §2 security checklist is completed in the PR for changes under `attestation/`, `decimals/`, `forwarder/`, `trustline/`, `send/`, `hooks/` or `relay/src/dispatch/`.
- Each new public symbol has a one-line JSDoc and a runnable README example.
- No `console.log` in `core`, `cli` or `relay` src.
- Behaviour is confirmed against the real artifact (the CLI run, the npm listing, the tx on an explorer, the HTTP probe), not by "it compiles".

## 9. Risks and Open Questions

| # | Item | Plan |
|---|---|---|
| R1 | The Iris `transactionHash` format for domain 27 is unconfirmed (5 and 8 confirmed by P1 on 2026-12-16) | Spike S1 runs before the dependent code |
| R2 | Anchor Platform RPC names change between versions | Version-pinned adapter, with `callback` as the fallback |
| R3 | A Solana destination mint needs Solana deps | Interface only. The SOW needs one EVM *or* Solana receipt; the target is EVM (Base Sepolia) |
| Q1 | **Where does the live relay run?** Vercel cannot hold a poller | **Decided 2026-12-16:** DomaiNesia Cloud VPS Lite 1GB (1 Core, 1 GB RAM, 20 GB SSD NVMe, 1 year, Ubuntu + Caddy + Node.js 20.19+), keeping JSONL file persistence (`R4`/`R7`). |
| Q2 | Testnet or mainnet for the outbound receipt | **Decided 2026-12-16:** Testnet (`Stellar -> Base Sepolia`) as the W2 gate, then one small mainnet send for the W4 E2E demo. Confirm with Chapter Lead (Kenny) that SOW "EVM/Solana" is satisfied via Stellar→Solana burn support + EVM live receipt + `DestinationMinter` interface. |
| Q3 | Sprint start date (blank in the SOW) | **Decided 2026-12-16:** `D1 = 2026-12-16` (using relative D1–D20 workdays inside the 30-day window). |
| Q4 | `.gitignore` vs `docs/` evidence | **Resolved 2026-12-16:** `git check-ignore docs/evidence/phase2/00-baseline.md` reports nothing, so phase 2 evidence is tracked. `.gitignore` ignores `docs/superpowers/*` (except `plans`/`specs`), two generated files under `docs/evidence/`, and `docs/evidence/verification-stack/` (local-only captures). |
| Z3 | Test seams S1–S6 approval | **Approved 2026-12-16 by Juen:** Seams S1–S6 confirmed. |

## 10. Sources

- The SOW PDF (*AnchorCCTP SDK 2 - Instawards Statement Of Work (SOW).pdf*, 5 pages). It is no longer in the working tree; a copy survives in Orca checkpoint commit `5bfccc4`. Keep a durable copy outside the repo, because it holds personal contact details.
- `circlefin/stellar-cctp` at `45746f2`: `contracts/cctp-forwarder/src/message.rs`, `contracts/token-messenger-minter-v2/src/{contract,deposit,test}.rs`, read 2026-12-16
- `circlefin/evm-cctp-contracts`: `src/v2/MessageTransmitterV2.sol` (`require(usedNonces[_nonce] == 0, "Nonce already used")`), read 2026-12-16
- `stellar/java-stellar-anchor-sdk` 5.0.2 (released 2026-12-10): `RpcMethod.java`, `NotifyOnchainFunds{Sent,Received}Handler.java`, read 2026-12-16
- Circle docs on fees, finality, contract addresses, `/v2/messages`, `/v2/burn/USDC/fees` and `/v2/fastBurn/USDC/allowance` (URLs in `docs/superpowers/specs/2026-11-05-circle-cctp-parity-design.md` §8)
- Standard Webhooks: https://www.standardwebhooks.com (spec `standard-webhooks/spec/standard-webhooks.md`, read 2026-12-16)

## 11. Fact Check (2026-12-16)

Every external claim above was checked against its source on 2026-12-16. Anything not listed here is a decision, not a fact.

| Claim | Proof |
|---|---|
| Goals, scope, out-of-scope list, budget, 2 devs × 20 days | SOW §3–§5, read from the recovered PDF |
| Forwarder checks `len≥32`, version at 24, `len≥32+L`; prefix and trailing bytes unchecked | `message.rs` `validate_hook_data`, constants `VERSION_OFFSET=24`, `LENGTH_OFFSET=28`, `FORWARD_RECIPIENT_OFFSET=32` |
| Two burn entry points, arg order, empty hook panics | `contract.rs` `deposit_for_burn` (8 args), `deposit_for_burn_with_hook` (9 args, `HookDataEmpty`) |
| Approval needed, dust left in caller's account, fee checks | `deposit.rs` `deposit_and_burn` uses `transfer_from`; `calculate_burn_amounts`; `test.rs` calls `approve` |
| Stellar is not a Fast source; all 31 `fastSource` flags match | Circle supported-chains page (Stellar row: Fast `N/A`); scripted compare of the table against `domains/index.ts`, 0 mismatches |
| Iris hash formats for 5 and 8, allowance shape | Recorded fixtures in `packages/core/test/fixtures/iris/` |
| EVM used-nonce revert text | `MessageTransmitterV2.sol` line 313 |
| AP RPC names and which tx kinds they accept | AP 5.0.2 handlers (above) |
| Standard Webhooks signing, `whsec_` key, multi-signature header | Standard Webhooks spec |
| npm still at `core-sdk@1.0.1`, `cli@1.0.2`; `relay` unpublished | `npm view`, 2026-12-16 |

**Still unproven (check before relying on it):** the Iris query for a source-27 hash (S1), and the Stellar testnet/mainnet contract IDs (S1). The decisions above are SendParams fee units, `onSendBurned`/`onSendAttested`, outbound using webhooks only, and the retry numbers.
