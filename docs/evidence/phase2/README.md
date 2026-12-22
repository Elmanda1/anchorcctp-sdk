# Phase 2 Evidence Pack (Instaward 2)

Maps each deliverable in SOW §6.1 to its repository artifacts, verification outputs, npm releases, on-chain receipts, and walkthrough video.

## Deliverable 1: Full Circle CCTP v2 Protocol Parity

- **Status:** Code & unit tests complete (`P1`–`P11` PASS); npm publish (`X0` `1.1.0`, `X1` `1.2.0`) pending.
- **Repository:** `packages/core/`, `packages/cli/`, `docs/SEP-CCTP.md`, `docs/api-reference.md`
- **Coverage report:** `docs/evidence/phase2/d1-coverage.txt` *(pending — capture during `X1` release gate)*
- **npm versions:** `@anchor-cctp/core-sdk@1.2.0`, `@anchor-cctp/cli@1.2.0` *(pending publish)*
- **Verification logs:** Fast Transfer & `hookData` unit suites verified via `npm run verify` and `bash tasks/plan_verify.sh`.

## Deliverable 2: Outbound CCTP (`send()` — Stellar to EVM/Solana)

- **Status:** Code & unit tests complete (`S1`–`S7`, `S9` PASS); funded testnet run (`S8`) & npm publish (`X2` `1.3.0`) pending.
- **Repository:** `packages/core/src/send/`, `packages/core/src/evm/minter.ts`, `packages/cli/src/commands/send.ts`, `scripts/testnet-send.ts`
- **npm versions:** `@anchor-cctp/core-sdk@1.3.0`, `@anchor-cctp/cli@1.3.0` *(pending publish)*
- **On-chain testnet receipt:** `docs/evidence/phase2/d2-outbound-testnet.md` *(pending funded `npm run testnet:send` execution)*

## Deliverable 3: SEP-6/24 Anchor Hook Relay and E2E Demo

- **Status:** Package & demo integration complete (`R0`–`R9`, `D1`–`D3`, `D5` PASS; `scripts/e2e-phase2.ts` implemented & passing `--local` harness). Live E2E run (`D4`), production demo (`X4`), npm publish (`X3` `1.0.0`), and walkthrough video pending.
- **Repository:** `packages/relay/`, `docs/relay-runbook.md`, `apps/demo/`, `apps/docs/relay/`, `scripts/e2e-phase2.ts`
- **npm version:** `@anchor-cctp/relay@1.0.0` *(pending publish)*
- **Live Relay URL:** `https://relay.anchorcctp.dev` (`/health` → 200, `/deliveries` unauthenticated → 401; `D3` PASS)
- **Relay delivery log:** `docs/evidence/phase2/d3-relay-log.jsonl` *(pending live relay run)*
- **Live E2E receipt:** `docs/evidence/phase2/d4-e2e.md` *(pending live `npm run e2e:phase2` execution)*
- **Production URL:** `https://anchorcctp.dev` (frontend) / `https://api.anchorcctp.dev` (VPS backend)
- **Walkthrough Video:** *(pending recording after live E2E & production demo)*
