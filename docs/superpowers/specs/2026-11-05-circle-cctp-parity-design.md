# Circle CCTP Official-Parity Specification for Stellar
Status: proposed | Date: 2026-11-05 | Scope: CCTP V2 USDC parity on Stellar (Domain 27) | Reviewer: user

> **Status note (2026-12).** The current contract is `tasks/SPEC-phase2.md`; this document is
> background. Implemented so far: P2 (source tx hashes), P3 (non-EVM receive), P4 (hookData
> envelope), P5 (hook metadata on `receive()`), P6 (finality, fee and degraded reporting), P7
> (exact Fast fee sizing and Fast allowance), P8 (Fast-source flag), P9 (CLI `verify` takes non-EVM hashes and prints finality, fee
> and hook; `listen` unchanged) and P10 (`hook` CLI command). User docs: `docs/api-reference.md` and `apps/docs`.


## 1. Scope and Goals
Define normative mappings from Circle CCTP V2 protocols to AnchorCCTP on Stellar.
Enforce inbound burn/attest/mint (EVM → Stellar), forwarder contract rules, and decimal
scaling. Outbound Stellar → EVM is out of scope per `docs/PRD.md` §4.2.
Tie-break when sources differ: `evm-cctp-contracts` defines wire format and protocol
invariants; `circlefin/stellar-cctp` defines Stellar-side on-chain behavior.

## 2. Official Source Matrix
| Source | Repository / Reference | Protocol Role |
|---|---|---|
| Canonical V2 | `circlefin/evm-cctp-contracts` (`src/v2/`, `src/messages/v2/`) | Wire message, header, nonces, burn/mint |
| Stellar Soroban | `circlefin/stellar-cctp` (`contracts/cctp-forwarder/src/`, `contracts/message-transmitter-v2/src/`, `contracts/token-messenger-minter-v2/src/`) | CctpForwarder, TokenMessenger, MessageTransmitter |
| Orchestration | `circlefin/cctp-go` (`client.go`, `chains.go`, `transfer.go`) | Iris client, polling backoff, fee parsing |
| Operational | Circle Developer Docs (see Sources, §8) | Finality, domain 27, fee tables, Iris endpoints |

Old paths `contracts/v2`, `client/iris.go`, `CctpForwarder.rs`, and `TokenMessenger.rs` do not exist; the audit confirmed each 404 or tree miss.

## 3. Protocol Invariants to Preserve
- `INV-1` Domain allowlist: source/dest validated against registry (`cctp-go` chains.go). Test: TEST-1.
- `INV-2` Replay protection: the SDK keeps a local processed-`burnTxHash` store; authoritative
  nonce replay rejection is on-chain (`usedNonces` in `MessageTransmitterV2`, and
  `NonceAlreadyUsed` 6908 in `stellar-cctp`). Test: TEST-6.
- `INV-3` Attestation: SDK shape-checks message/attestation hex only; cryptographic signature
  verification runs on-chain in `stellar-cctp` MessageTransmitter during `mint_and_forward`. Test: TEST-7.
- `INV-4` Integer math: decimal scaling strictly integer BigInt; zero/negative rejected (`cctp-go` math). Test: TEST-2.
- `INV-5` Message parsing: the SDK currently decodes amount @ byte 216 and fee @ byte 312
  (uint256 BE) and requires at least 344 bytes. The full 376-byte `MessageV2`/`BurnMessageV2`
  frame decode is planned under Track A and is not implemented yet. Test: TEST-5.

## 4. Stellar-Specific Behavior
- Domain & Version: Stellar domain is 27; V2 only (`circlefin/stellar-cctp`
  `contracts/token-messenger-minter-v2/src/contract.rs`).
- Decimal conversion: Stellar USDC = 7 decimals; CCTP wire = 6 decimals.
  - Outbound (Stellar -> EVM): `cctpAmount = stroops / 10n`, `dust = stroops % 10n` (dust retained on source).
  - Inbound (EVM -> Stellar): `stroops = cctpAmount * 10n`, `dust = 0n` (exact scaling).
- Inbound Forwarder requirement (`circlefin/stellar-cctp` `contracts/cctp-forwarder/src/`):
  - Circle's Stellar reference instructs senders to set both `mintRecipient` and
    `destinationCaller` to the forwarder. The forwarder validates only `mintRecipient`;
    `MessageTransmitter` permits a zero `destinationCaller` (any relayer). This SDK constructs
    both equal to the forwarder as deliberate hardening and offers no zero-caller mode.
  - `hookData` layout: 24 Circle-reserved zero bytes + u32be version(0) + u32be len(L) +
    L bytes UTF-8 strkey. Circle's Stellar reference requires all-zero reserved bytes; the
    forwarder contract itself does not read them.
  - A hook recipient that is a valid StrKey but not the intended account mints irrecoverably to
    that account. A structurally invalid frame (wrong mintRecipient, version, or domain) reverts
    before `mint_through_cctp` and consumes nothing, so it can be re-relayed with a corrected
    message. The two failure modes are not the same.
- Forwarding Service / Fast Transfer disparity:
  - Circle's Forwarding Service does not serve Stellar as a destination; the on-chain
    `CctpForwarder` is required for `G...`/`M...`/`C...` recipients.
  - Circle's capability table marks Fast `N/A` for Stellar in the **source** column, while Iris
    still quotes a `1000` tier for routes whose destination is Stellar (27) and the Soroban
    contracts implement the unfinalized path with a 500 floor. Both tiers are therefore real
    into Stellar. Upstream is internally inconsistent; the SDK defaults per source-chain
    finality metadata and lets callers pin either tier.

## 5. Mapping to AnchorCCTP Modules
| Module | Parity Responsibility | Evidence (local test) |
|---|---|---|
| `domains/` | Domain 27, allowlist enforcement (`CCTP_DOMAINS[27]`) | TEST-1, `domains.test.ts` |
| `decimals/` | 6<->7 conversion, dust remainder (`convert6to7`, `convert7to6`) | TEST-2, `decimals.test.ts` |
| `evm/hook.ts` | Forwarder hookData encoding (G..., M..., C...) | TEST-3, `evm-hook.test.ts` |
| `evm/burn.ts` | Inbound depositForBurnWithHook, Fast/Standard tiers, fees | TEST-4, `evm-burn.test.ts` |
| `forwarder/` | `mint_and_forward` call, Soroban RPC (sim, sponsor, fee surge) | TEST-8, `forwarder.test.ts` |
| `attestation/` | Iris v2 `/v2/messages/` polling (status-aware retry, retry cap, tier capture) | TEST-7, `attestation.test.ts` |
| `replay/` | Crash-safe store, idempotency guard (`FileReplayStore`) | TEST-6, `replay.test.ts` |
| `trustline/` | USDC trustline gate and capped auto-create before credit | `trustline.test.ts` |
| `receive.ts` | Burn -> attest -> forwarder -> replay orchestration | `receive.test.ts` |
| `events/` | Settlement/mint event emission | `events.test.ts` |
| `cctp-message.ts` | Amount/fee parsing at fixed wire offsets (216/312) | TEST-5, `cctp-message.test.ts` |

Coverage evidence is local test existence only; no external conformance evidence exists yet (§8).

## 6. Test and Acceptance Obligations
- `TEST-1` Domain checks: reject invalid domain IDs with `InvalidDomainError` (cite `domains/`).
- `TEST-2` Dust truncation: assert `convert7to6(10000009n)` yields `1000000n` + `9n` dust (cite `decimals/`).
- `TEST-3` Hook encoding: verify hex output for G..., C..., and M... strkeys (cite `evm/hook.ts`).
- `TEST-4` Forwarder safety: `planBurn` forces `mintRecipient` = `destinationCaller` = forwarder
  constant, so no caller-supplied recipient path exists; assert the forced equality (cite `evm/burn.ts`).
- `TEST-5` Amount integrity: reject messages where byte 216 != caller amount (cite `cctp-message.ts`).
- `TEST-6` Replay idempotency: second `receive()` with same burnTxHash throws `ReplayTransferError` (cite `replay/`).
- `TEST-7` Attestation recovery: poll retries non-200 responses and network drops with exponential
  backoff; local test covers the 500 case (cite `attestation/`).
- `TEST-8` Forwarder call: `mint_and_forward` XDR builds with forwarded hook recipient (cite `forwarder/`).
Outbound Stellar→EVM burn is out of scope per `docs/PRD.md` §4.2. TEST-9 is withdrawn, not
blocked; no outbound module is planned under this spec.

Acceptance: inbound direction covered; forwarder rules, hook layout, permanent-loss
mode covered; 7<->6 conversion with explicit dust rule; attestation and replay covered; every
invariant mapped to a module and test; non-goals and open questions explicit; no implementation
work performed under this mission. The ≤100-line cap is exempted to keep the permanent source
list in §8.

## 7. Non-Goals and Open Risks
- Non-goals: CCTP V1 (including V1-only domain 4 Noble), Solana/EVM adapter hosting,
  non-USDC tokens, Iris private relayer hosting, outbound Stellar→EVM burn.
- Risk 1: Circle's Fast-transfer documentation is internally inconsistent for Stellar; a
  Fast burn into Stellar may be degraded to Standard (`insufficient_fee`).
- Risk 2: A valid-but-wrong hook recipient mints irrecoverably; the SDK can only validate the
  frame against the caller's own parameters.
- Risk 3: An archived CctpForwarder instance requires a restore-footprint round trip before
  simulation succeeds. The bundled `createSorobanTransport` adapter does not implement
  `restoreFootprint`, so it fails closed with `MINT_FAILED`; recovery needs a caller-supplied
  transport that implements it.

## 8. Sources (verified 2026-11-08)
- Supported chains and domains: https://developers.circle.com/cctp/concepts/supported-chains-and-domains
- Finality: https://developers.circle.com/cctp/concepts/finality-and-block-confirmations
- Fees and maxFee buffer: https://developers.circle.com/cctp/concepts/fees
- Forwarding Service: https://developers.circle.com/cctp/concepts/forwarding-service
- Technical guide (Iris hosts, rate limits): https://developers.circle.com/cctp/references/technical-guide
- GET /v2/messages schema: https://developers.circle.com/api-reference/cctp/all/get-messages-v2
- Stellar reference: https://developers.circle.com/cctp/references/stellar
- Stellar contracts: https://developers.circle.com/cctp/references/stellar-contracts
- Contract addresses: https://developers.circle.com/cctp/references/contract-addresses
- Stellar↔Arc quickstart: https://developers.circle.com/cctp/quickstarts/transfer-usdc-stellar-arc
- Resolve a stuck attestation: https://developers.circle.com/cctp/howtos/resolve-stuck-attestation

## 9. Open Questions
1. What evidence is required before claiming "official parity"? Undefined; current status rests
   on local tests plus the audits recorded here.
