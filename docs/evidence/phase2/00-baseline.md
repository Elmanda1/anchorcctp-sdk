# Phase 2 Baseline (Z2)

- **Date:** 2026-12-16 (D1)
- **Git commit:** `26272cd` (Phase Z docs/spec synchronization applied on top)
- **Runtime:** Node `v24.23.0` (`C:\nvm4w\nodejs`; note: shell default `PATH` had `v18.8.0` from Laragon)
- **Published npm baseline:** `@anchor-cctp/core-sdk@1.0.1`, `@anchor-cctp/cli@1.0.2` (`main` `package.json` & tag `v1.1.0` at `3e23e2d` already bumped to `1.1.0`, pending npm publish)

## Test & Coverage Metrics

| Workspace | Suites / Files | Tests | Stmts | Branches | Funcs | Lines | Status |
|---|---|---|---|---|---|---|---|
| `@anchor-cctp/core-sdk` | 27 passed / 27 | 404 passed, 2 skipped (406 total) | 96.24% | 92.41% | 93.29% | 96.78% | PASS (+ `check-coverage-floors.mjs` PASS) |
| `@anchor-cctp/cli` | 10 passed / 10 | 137 passed (137 total) | 98.97% | 90.62% | 100% | 99.63% | PASS |
| `@anchor-cctp/demo` | 8 passed, 2 failed / 10 | 226 passed, 6 failed (232 total) | — | — | — | — | Windows-only test path/CRLF issues (see below) |

## Verification Gate Breakdown

- `npm run check:rules`: **PASS** (`core-imports: 49`, `no-console: 29`, `pinned-deps: 4`, `test-mirror: 12 sources, 0 allowlisted`)
- `npm run typecheck`: **PASS** (`tsc --build`, `tsconfig.scripts.json`, `core` tests, `cli` tests, `apps/demo`)
- `npm run lint`:
  - `packages/core` & `packages/cli`: **PASS**
  - `apps/demo`: **FAIL** — 3 lint errors strictly in untracked local file `apps/demo/src/components/StudioBackground.tsx` (lines 239, 347, 471)
- `npm run build`: **PASS** (`cli`, `core-sdk`, `demo`, `docs`)

## Known Windows Baseline Quirks Observed

1. `apps/demo/src/security-tripwires.test.ts` (4 tests) failed on Windows with `ENOENT: ... 'C:\C:\...'` due to `URL.pathname` handling on Windows drive paths.
2. `apps/demo/server/mainnet-cutover.test.ts` (2 tests) failed on Windows because `.env.*.example` lines split on `\n` retain trailing `\r` against `^(VITE_\w+)=(.*)$`.
3. `tasks/plan_verify.sh` previously failed on Windows due to CRLF line endings; fixed via `.gitattributes` (`*.sh text eol=lf`) and LF normalization.
