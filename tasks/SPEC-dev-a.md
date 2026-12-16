# Engineering Spec: Dev A (Lane A) — AnchorCCTP Phase 2 (4 Minggu)

- **Status:** Active (`D1 = 2026-12-16`, Phase Z completed at `5fbe7a8`)
- **Rujukan:** `tasks/SPEC-phase2.md`, `tasks/plan.md`, `tasks/todo.md`, `AGENTS.md`
- **Target Rilis:** `core-sdk@1.2.0` (W1), `core-sdk@1.3.0` (W2), `relay@1.0.0` (W3), Live VPS + E2E (W4)

## 1. File Ownership & Batas Lane

- **Week 1 (`P1–P7`):** `packages/core/src/{source-tx,internal/base58,hooks/index,receive,replay/*,attestation/*,events/index,evm/burn,errors/index,index}.ts`
- **Week 2 (`S1–S5`):** `packages/core/src/{send/*,errors/index,index}.ts`
- **Week 3 (`R1–R8`):** `packages/relay/**`, root wiring (`package.json`, `jest.config.js`, `eslint.config.mjs`, `scripts/check-rules.mjs`)
- **Week 4 (`D3`, `D4`):** Deploy `@anchor-cctp/relay` ke **DomaiNesia Cloud VPS Lite 1GB** + `scripts/e2e-phase2.ts` + `docs/evidence/phase2/d4-e2e.md`
- **Dilarang mengedit file milik Dev B:** `domains/index.ts`, `evm/minter.ts`, `packages/cli/**`, `apps/demo/**` (kecuali koordinasi `e2e/`), `apps/docs/**`, `docs/relay-runbook.md`. Hanya Dev A yang mengedit `packages/core/src/errors/index.ts`.

---

## 2. CI, Quality & Security Gates (Wajib Setiap PR)

1. **`npm run check:rules` (`scripts/check-rules.mjs`):**
   - `core-imports`: `packages/core` dilarang mengimpor `@anchor-cctp/cli`, `@anchor-cctp/relay`, atau `apps/*`.
   - `no-console`: dilarang `console.*` di `packages/core/src`, `packages/cli/src`, dan `packages/relay/src` (gunakan `createLogger`).
   - `pinned-deps`: semua dependency crypto/Stellar/blockchain wajib **exact semver** tanpa `^` atau `~`.
   - `test-mirror`: setiap file `.ts` non-`index.ts` di `packages/core/src/<path>.ts` wajib punya `packages/core/test/<path>.test.ts` (`allowlist` tidak boleh ditambah).
2. **`npm audit --omit=dev`:** bebas vulnerability baru di luar waiver `docs/AUDIT-WAIVERS.md` (`toml <=4.1.2` via `@stellar/stellar-sdk@13.3.0`).
3. **`npm run typecheck` & `npm run lint`:** `strict`, `noUncheckedIndexedAccess`, `NodeNext` (`.js` pada relative import), ESLint `strictTypeChecked` + `stylisticTypeChecked` + `switch-exhaustiveness-check`.
4. **Coverage (`npm test`):** `core` & `relay` wajib **≥ 90% di semua 4 metrik** (`branches`, `functions`, `lines`, `statements`), dan `scripts/coverage-floors.json` mengunci `attestation` ≥ **99% lines / 96% branches / 100% functions / 99% statements**.
5. **Security (`AGENTS.md` §2):** zero private key/secret di SDK/relay (hanya `SignerCallback` atau env var), BigInt-only money math, fail-closed store/API, `timingSafeEqual` untuk HMAC/bearer, no redirect & SSRF allowlist di relay, zero secret/raw attestation di log.

### 4-Tier Legit Testing Standard (Wajib)

- **Tier 1 (Unit & Security Invariants):** Jest/Vitest (TDD Red → Green → Refactor).
- **Tier 2 (Real Process, Filesystem & Built Artifact):** Crash/atomicity lintas proses pada `FileReplayStore`/`FileOutboundStore`, serta CJS+ESM `dist/` import smoke test.
- **Tier 3 (Real HTTP / SSE / Socket Integration):** Spawned `@anchor-cctp/relay` binary (`dist/bin.js`) + real `node:http` webhook/SEP receiver + `SIGKILL`/restart recovery + SSE `/deliveries/stream` + `3xx` redirect refusal.
- **Tier 4 (Real Browser E2E — Playwright Chromium):** `npm run test:e2e` (`apps/demo/e2e/*.spec.ts`), berjalan juga di CI job `e2e-browser` (`.github/workflows/ci.yml`).

---

## 3. Week 1 (`P1–P7`) — CCTP v2 Parity (`core-sdk@1.2.0`)

- **`P1` Spike:** Query Iris Sandbox untuk Solana Devnet (domain `5`) & Sui Testnet (domain `8`). Catat `Iris-confirmed YYYY-MM-DD: ...` di `tasks/SPEC-phase2.md` §4.1 dan simpan fixtures di `packages/core/test/fixtures/iris/`.
- **`P2` Non-EVM Hash (`source-tx.ts`, `internal/base58.ts`, `errors/index.ts`):**
  - Decoder internal `decodeBase58` tanpa dependency baru.
  - `normalizeSourceTxHash(sourceDomain, hash)`: validasi domain dulu (`InvalidDomainError`), EVM `0x+64hex` lowercase, SVM (5) base58 64B (case kept), Sui (8) base58 32B (case kept), Aptos (9) & Starknet (25) `0x` + ≤64 hex padded lowercase. Throw `InvalidSourceTxHashError`. Pertahankan `@deprecated normalizeBurnTxHash`.
  - Test (`test/internal/base58.test.ts`, `test/source-tx.test.ts`): sertakan `'normalizes base58 Solana signatures and Sui digests'`.
- **`P3` Non-EVM `receive()` & Replay Keys (`receive.ts`, `replay/*`):**
  - **Perbaikan wajib:** `normalizeKey()` di `replay/index.ts` dan `replay/file-store.ts` saat ini memotong `slice(2).toLowerCase()` — ubah agar key berawalan `^\d+:` dipertahankan **case-sensitive**, sedangkan EVM `0x...` tetap lowercase v1.
  - Di `receive()`, panggil `assertSupportedDomain(sourceDomain)` **sebelum** `normalizeSourceTxHash`.
  - Test: `'receives a Solana-sourced transfer and refuses its replay'` dan `'keeps v1 replay keys for EVM sources'`.
- **`P4` `hookData` Envelope (`hooks/index.ts`, `evm/hook.ts`, `errors/index.ts`):**
  - Appended `"ACTP" | u8 1 | TLV...` setelah forwarder bytes (`[24×0 | u32be 0 | u32be L | strkey]`), cap 1 KiB. TLV: `0x01` memo (`0` text ≤28B / `1` id u64 / `2` hash 32B), `0x02` `anchorTransactionId` (≤64B), `0x03` `routeId` (`[a-z0-9-]`, ≤32B), `0x04` `opaque` (≤256B).
  - `encodeHookData` throw `HookDataError` pada pelanggaran limit/duplikat; `decodeHookData` **never throws** (`metadata: undefined`, pertahankan `unknownEntries`). `buildCctpForwarderHookData` delegasi ke `encodeHookData` dengan output byte-identical.
  - Test (`test/hooks/index.test.ts`): `'round-trips anchor metadata through hookData'` dan `'keeps the forwarder segment byte-identical when metadata is appended'`.
- **`P5` `receive()` Hook Metadata (`receive.ts`):** Tambah `ReceiveResult.hook` dari `decodeHookData(frame.hookData)`. Test: `'receive returns decoded hook metadata'`.
- **`P6` Finality, Fee & `transfer.degraded` (`receive.ts`, `attestation/index.ts`, `events/index.ts`):**
  - Tambah `ReceiveResult.finality` & `.fee` dari decoded frame; tambah event `'transfer.degraded'` di `AnchorCCTPEvents` yang dipancarkan **tepat 1×** saat Iris melaporkan `delayReason: 'insufficient_fee'` dan polling berlanjut. Jaga floor `attestation` ≥ 99%/96%/100%.
  - Test: `'reports executed finality and fee from the attested frame'` dan `'emits transfer.degraded on insufficient_fee and keeps polling'`.
- **`P7` Fee Sizing & Fast Allowance (`evm/burn.ts`, `attestation/fees.ts`, `errors/index.ts`):**
  - Perluas `resolveMaxFee(amount, minimumFeeBps, optsOrBuffer?: number | { bufferBps?: number })` agar backward-compatible; tambah `fetchFastBurnAllowance` (`GET /v2/fastBurn/USDC/allowance`, timeout 15s, fail-closed) + `FastTransferUnavailableError` (tanpa silent downgrade).
  - Test: `'resolveMaxFee rounds fractional bps up without floats'` dan `'refuses a fast burn above the remaining allowance'`.

---

## 4. Week 2 (`S1–S5`) — Outbound `send()` (`core-sdk@1.3.0`)

- **`S1` Spike (`send/addresses.ts` + `test/send/addresses.test.ts`):** Pin `TOKEN_MESSENGER_MINTER_V2`, `MESSAGE_TRANSMITTER_V2`, `USDC_SAC`, dan EVM `MessageTransmitterV2` (testnet & mainnet) dengan URL & tanggal sumber; simpan fixture Iris source-27.
- **`S2` Outbound Errors (`errors/index.ts`):** `FastTransferUnsupportedError`, `DestinationNotSupportedError`, `BurnFailedError` (dengan `sorobanErrorName`/`contractCode`), `IdempotencyConflictError`, `DestinationMintError`. Test: `'outbound errors expose stable codes'`.
- **`S3` Outbound Store (`send/store.ts`, `send/file-store.ts`):** State `pending → burned → attested → minted`, SHA-256 `paramsFingerprint`, atomic `.tmp` + `renameSync` (`0o600`), BigInt JSON safe, fail-closed `ReplayStoreError`. Test (`test/send/store.test.ts`, `test/send/file-store.test.ts`): `'rejects a reused idempotency key with different params'` dan `'fails closed when the outbound store is unreadable'`.
- **`S4` Pure Burn Plan & XDR (`send/plan.ts`, `send/xdr.ts`):** `planSend` (`convert7to6`, reject domain 27/unknown/`<=0n`/`<10n`/overflow/`maxFee >= cctpAmount`/`mode: 'fast'`, decode EVM + base58 recipient ke 32B non-zero) & `buildDepositForBurnXdr` (`deposit_for_burn` arg order persis `deposit.rs`, `min_finality_threshold = 2000`). Test (`test/send/plan.test.ts`, `test/send/xdr.test.ts`): `'burns whole micro-USDC and reports dust'` dan `'builds deposit_for_burn in Circle argument order'`.
- **`S5` `send()` Orchestration (`send/index.ts`, `events/index.ts`, `config.ts`, `index.ts`):** Tulis `'pending'` sebelum burn; resume dari `'burned'` tanpa re-burn; emit `'send.burned'` & `'send.attested'`; integrasi `destinationMinter`. Test: `'send resumes after a crash without a second burn'` dan `'send refuses fast mode from Stellar'`.

---

## 5. Week 3 (`R1–R8`) — `@anchor-cctp/relay@1.0.0`

- **`R1` Spike:** Konfirmasi method & param JSON-RPC Anchor Platform (`notify_onchain_funds_received`, `notify_onchain_funds_sent`), catat versi di `SPEC-phase2.md` §4.7, simpan fixture.
- **`R2` Scaffold & CI Wiring:** `packages/relay` dengan threshold Jest 90% (4 metrik), terhubung ke root `jest.config.js`, `package.json`, `eslint.config.mjs`, `scripts/check-rules.mjs`.
- **`R3`–`R5` Webhook, Retry, Persistent Log & SSRF Safety:** Standard Webhooks HMAC (`v1,<base64>`, `timingSafeEqual`, window toleransi timestamp), retry backoff full jitter (base 2s, ×2, cap 1h, maks 8, hormati `Retry-After`, 4xx non-408/429 langsung `dead`), `FileDeliveryLog` (`0o600`, zero secret/raw attestation), HTTPS + allowlist + block private IP + `redirect: 'manual'` (tolak `3xx`).
- **`R6`–`R8` SEP Adapter, Sources, HTTP/SSE Server & Binary:** `anchor-platform` / `callback` hanya jika `anchorTransactionId` ada; `core` emitter + `forwarder` Soroban cursor persisten + dedupe; HTTP server (`GET /health` publik ringan; `/deliveries`, `/deliveries/stream` SSE, `/deliveries/:id/redeliver`, `/ingest` wajib bearer `timingSafeEqual` → 401); CLI `anchor-cctp-relay`. **Wajib lulus Tier 3 real spawned server + real HTTP receiver + SIGKILL/restart test.**

---

## 6. Week 4 (`D3`, `D4`) — Deploy VPS & E2E Evidence

- **`D3` Deploy ke DomaiNesia Cloud VPS Lite 1GB:** Ubuntu 24.04 LTS + swap 2 GB + Node `20.19+` (build artifact dari CI/lokal, jangan build monorepo di VPS) + `systemd` non-root + `chmod 600` env/log di `/var/lib/anchor-cctp-relay/` + Caddy HTTPS `https://relay.anchorcctp.dev` (`flush_interval -1` untuk SSE). Verifikasi `health` 200 & `/deliveries` 401.
- **`D4` E2E & Playwright:** `scripts/e2e-phase2.ts` mencatat ≥ 4 delivery `"status": "succeeded"` di `docs/evidence/phase2/d4-e2e.md`, dan koordinasi dengan Dev B agar Playwright `npm run test:e2e` memverifikasi panel Outbound `send()` + Relay SSE di `apps/demo`.
