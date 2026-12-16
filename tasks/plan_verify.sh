#!/usr/bin/env bash
# Acceptance checks for tasks/plan.md. One function per task ID; a task is done only when it prints PASS.
# Usage: bash tasks/plan_verify.sh [IDS...]   FAST=1 skips checks that run suites, npm or network (BLOCKED).
# Statuses: PASS, FAIL, BLOCKED (missing env/tool or FAST), MANUAL (needs a person), SKIP (decided not to do).
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2

pass=0 fail=0 blocked=0 manual=0 skip=0
report() { # id status message
  printf '%-4s %-8s %s\n' "$1" "$2" "$3"
  case $2 in PASS) pass=$((pass+1));; FAIL) fail=$((fail+1));; BLOCKED) blocked=$((blocked+1));; MANUAL) manual=$((manual+1));; SKIP) skip=$((skip+1));; esac
}
ok() { if "$@" >/dev/null 2>&1; then echo PASS; else echo FAIL; fi; }
need() { for v in "$@"; do [ -n "${!v:-}" ] || return 1; done; }
http_code() { curl -s -o /dev/null -m 20 -w '%{http_code}' "$@"; }

# A named test must exist on disk AND pass. Jest projects: core, cli (+ relay after R2).
test_named() { # name...
  local n
  for n in "$@"; do
    grep -rqF --include='*.test.ts' -e "$n" packages --exclude-dir=node_modules || { echo FAIL; return; }
  done
  [ -n "${FAST:-}" ] && { echo BLOCKED; return; }
  for n in "$@"; do
    npx jest --silent -t "$n" >/dev/null 2>&1 || { echo FAIL; return; }
  done
  echo PASS
}
# Demo server handlers run under vitest in apps/demo.
test_named_demo() { # name
  grep -rqF --include='*.test.ts' -e "$1" apps/demo --exclude-dir=node_modules || { echo FAIL; return; }
  [ -n "${FAST:-}" ] && { echo BLOCKED; return; }
  npm test --silent --workspace=@anchor-cctp/demo -- -t "$1" >/dev/null 2>&1 && echo PASS || echo FAIL
}
npm_version_is() { # pkg version
  [ -n "${FAST:-}" ] && { echo BLOCKED; return; }
  [ "$(npm view "$1" version 2>/dev/null)" = "$2" ] && echo PASS || echo FAIL
}
both() { # status status -> combined
  if [ "$1" = PASS ] && [ "$2" = PASS ]; then echo PASS
  elif [ "$1" = FAIL ] || [ "$2" = FAIL ]; then echo FAIL
  else echo BLOCKED; fi
}

# ---------- Phase Z ----------
Z1() { report Z1 "$(ok bash -c 'grep -q "^## 14. Phase 2" docs/PRD.md && grep -q "send/" AGENTS.md')" "PRD Phase 2 section + AGENTS.md lists send/"; }
Z2() { report Z2 "$(ok bash -c 'grep -qi "lines" docs/evidence/phase2/00-baseline.md && ! grep -q "_Not yet run" tasks/plan.md')" "baseline recorded"; }
Z3() { report Z3 "$(ok grep -Eq 'Z3.*Approved 20[0-9-]+ by Juen' tasks/SPEC-phase2.md)" "Juen confirms spec §7 test seams"; }

# ---------- Phase P ----------
P1() { report P1 "$(ok grep -q 'Iris-confirmed 20' tasks/SPEC-phase2.md)" "spec §4.1 Iris-confirmed note"; }
P2() { report P2 "$(test_named 'normalizes base58 Solana signatures and Sui digests')" "non-EVM hash normalisation"; }
P3() { report P3 "$(test_named 'receives a Solana-sourced transfer and refuses its replay' 'keeps v1 replay keys for EVM sources')" "Solana receive + v1 keys"; }
P4() { report P4 "$(test_named 'round-trips anchor metadata through hookData' 'keeps the forwarder segment byte-identical when metadata is appended')" "hookData envelope"; }
P5() { report P5 "$(test_named 'receive returns decoded hook metadata')" "receive hook metadata"; }
P6() { report P6 "$(test_named 'reports executed finality and fee from the attested frame' 'emits transfer.degraded on insufficient_fee and keeps polling')" "finality/fee/degraded"; }
P7() { report P7 "$(test_named 'resolveMaxFee rounds fractional bps up without floats' 'refuses a fast burn above the remaining allowance')" "fee sizing + allowance"; }
P8() { report P8 "$(test_named 'marks Stellar as not a fast source')" "fastSource flag"; }
P9() { report P9 "$(test_named 'verify accepts a Solana signature and prints finality fee and hook')" "CLI verify parity"; }
P10() { report P10 "$(test_named 'hook decode prints metadata as JSON')" "CLI hook command"; }
P11() { report P11 "$(ok grep -q 'ACTP' docs/SEP-CCTP.md)" "SEP-CCTP documents ACTP envelope"; }
X0() { report X0 "$(both "$(npm_version_is @anchor-cctp/core-sdk 1.1.0)" "$(npm_version_is @anchor-cctp/cli 1.1.0)")" "npm 1.1.0 baseline core-sdk + cli"; }
X1() { report X1 "$(both "$(npm_version_is @anchor-cctp/core-sdk 1.2.0)" "$(npm_version_is @anchor-cctp/cli 1.2.0)")" "npm 1.2.0 core-sdk + cli"; }

# ---------- Phase S ----------
S1() { report S1 "$(ok bash -c 'grep -q "TOKEN_MESSENGER_MINTER" packages/core/src/send/addresses.ts && grep -q "developers.circle.com" packages/core/src/send/addresses.ts')" "pinned outbound addresses with source"; }
S2() { report S2 "$(test_named 'outbound errors expose stable codes')" "outbound errors"; }
S3() { report S3 "$(test_named 'rejects a reused idempotency key with different params' 'fails closed when the outbound store is unreadable')" "outbound store"; }
S4() { report S4 "$(test_named 'burns whole micro-USDC and reports dust' 'builds deposit_for_burn in Circle argument order')" "burn plan + XDR"; }
S5() { report S5 "$(test_named 'send resumes after a crash without a second burn' 'send refuses fast mode from Stellar')" "send orchestration"; }
S6() { report S6 "$(test_named 'treats a used nonce as already minted')" "EVM minter"; }
S7() { report S7 "$(test_named 'send prints SendResult JSON on stdout' 'send refuses a secret passed as a flag')" "CLI send"; }
S8() {
  local f=docs/evidence/phase2/d2-outbound-testnet.md
  report S8 "$(ok bash -c "grep -Eq '\b[0-9a-f]{64}\b' $f && grep -Eq '0x[0-9a-fA-F]{64}' $f")" "receipt has Stellar burn + EVM mint hash"
}
S9() { report S9 "$(ok grep -q 'send(' packages/core/README.md)" "core README send() example"; }
X2() { report X2 "$(both "$(npm_version_is @anchor-cctp/core-sdk 1.3.0)" "$(npm_version_is @anchor-cctp/cli 1.3.0)")" "npm 1.3.0 core-sdk + cli"; }

# ---------- Phase R ----------
R0() { report R0 "$(ok grep -Eq 'Q1.*(Decided|decided) 20' tasks/SPEC-phase2.md)" "hosting decision recorded"; }
R1() { report R1 "$(ok bash -c 'grep -Eq "Anchor Platform v?[0-9]+\.[0-9]+" tasks/SPEC-phase2.md && ls packages/relay/test/fixtures/anchor-platform/*.json')" "AP version in spec + recorded AP fixture"; }
R2() { report R2 "$(ok bash -c 'grep -q "packages/relay" jest.config.js && ! grep -rq "@anchor-cctp/relay\|/relay/" packages/core/src')" "relay wired; core never imports relay"; }
R3() { report R3 "$(test_named 'delivers a signed webhook for an ingested transfer' 'verifyWebhookSignature rejects a tampered body')" "signed webhook"; }
R4() { report R4 "$(test_named 'dead-letters a 4xx without retry' 'keeps the deliveryId stable across restart')" "retry + log"; }
R5() { report R5 "$(test_named 'refuses a webhook URL outside the allowlist')" "URL safety"; }
R6() { report R6 "$(test_named 'fires notify_onchain_funds_sent for an inbound deposit' 'falls back to the webhook without an anchorTransactionId')" "SEP trigger"; }
R7() { report R7 "$(test_named 'deduplicates a transfer seen by two sources')" "sources + dedupe"; }
R8() { report R8 "$(test_named 'rejects deliveries requests without a bearer token')" "server auth"; }
R9() { report R9 "$(ok bash -c 'grep -qi "redeliver" docs/relay-runbook.md && grep -qi "rotat" docs/relay-runbook.md')" "runbook sections"; }
X3() { report X3 "$(npm_version_is @anchor-cctp/relay 1.0.0)" "npm relay 1.0.0"; }

# ---------- Phase D ----------
D1() { report D1 "$(test_named_demo 'send initiate returns unsigned deposit_for_burn XDR')" "demo outbound API"; }
D2() { report D2 "$(test_named_demo 'relay sink rejects an unsigned webhook')" "demo relay sink"; }
D3() {
  need RELAY_URL || { report D3 BLOCKED "set RELAY_URL"; return; }
  [ -n "${FAST:-}" ] && { report D3 BLOCKED "FAST"; return; }
  [ "$(http_code "$RELAY_URL/health")" = 200 ] && [ "$(http_code "$RELAY_URL/deliveries")" = 401 ] \
    && report D3 PASS "health 200, unauthenticated deliveries 401" || report D3 FAIL "health/auth probe"
}
D4() {
  local f=docs/evidence/phase2/d4-e2e.md
  [ "$(grep -c '"status": *"succeeded"' "$f" 2>/dev/null || echo 0)" -ge 4 ] \
    && report D4 MANUAL "4 deliveries succeeded; Juen watches one run" || report D4 FAIL "E2E evidence missing <4 succeeded"
}
D5() { report D5 "$(ok bash -c 'grep -rqil "send()" apps/docs --include=*.md --exclude-dir=node_modules && grep -rqil "relay" apps/docs --include=*.md --exclude-dir=node_modules')" "docs site outbound + relay pages"; }
X4() {
  [ -n "${FAST:-}" ] && { report X4 BLOCKED "FAST"; return; }
  [ "$(http_code -L https://anchorcctp.dev)" = 200 ] && report X4 MANUAL "site 200; Juen confirms panels" || report X4 FAIL "anchorcctp.dev not 200"
}
X5() { report X5 "$(ok bash -c 'f=docs/evidence/phase2/README.md; grep -q "Deliverable 1" $f && grep -q "Deliverable 2" $f && grep -q "Deliverable 3" $f && grep -Eqi "video.*https?://" $f')" "evidence pack + video link"; }

ALL="Z1 Z2 Z3 X0 P1 P2 P3 P4 P5 P6 P7 P8 P9 P10 P11 X1 S1 S2 S3 S4 S5 S6 S7 S8 S9 X2 R0 R1 R2 R3 R4 R5 R6 R7 R8 R9 X3 D1 D2 D3 D4 D5 X4 X5"
for id in ${*:-$ALL}; do "$id"; done
echo "---"
echo "PASS $pass  FAIL $fail  BLOCKED $blocked  MANUAL $manual  SKIP $skip"
[ "$fail" = 0 ]
