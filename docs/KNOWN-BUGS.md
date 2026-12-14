# Known bugs

| ID | Bug | Where | Captured by | Found |
| --- | --- | --- | --- | --- |
| KB-2 | Unknown CLI command exits 0 instead of non-zero | `packages/cli/src` | `test.failing` in `packages/cli/test/known-bugs.test.ts` | 2026-12-14 |
| KB-3 | `init --help` writes `stellar.toml` instead of only printing help | `packages/cli/src/commands/init` | `test.failing` in `packages/cli/test/known-bugs.test.ts` | 2026-12-14 |
| KB-4 | `verify` without `CIRCLE_ATTESTATION_BASE_URL` prints a plain fatal error instead of a JSON error on stdout | `packages/cli/src` | `test.failing` in `packages/cli/test/known-bugs.test.ts` | 2026-12-14 |

These bugs are pinned by expected-failure tests. Each test asserts the
correct behavior and is wrapped in `.failing` / `it.fails`, so the suite stays green while the bug exists.
Fixing a bug makes the wrapped test pass, which turns the suite red: in the same change, convert the
`.failing` / `it.fails` to a normal test and delete the row here.
