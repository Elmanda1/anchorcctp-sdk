---
name: cctp-stellar-core
description: "Domain rules for the AnchorCCTP SDK: attestation polling, 6↔7 decimal BigInt math, forwarder contracts, trustlines, domain registry, replay protection, typed errors and the money-moving security checklist. Use when writing, reviewing or testing anything in packages/core/src (attestation/, decimals/, forwarder/, trustline/, hooks/, replay/, domains/, receive.ts), when planning or briefing work there, or when answering how CCTP↔Stellar transfers behave."
---

# CCTP ↔ Stellar Core Engineering Skill

Comprehensive reference and rules for building, reviewing, and testing the AnchorCCTP SDK.

## Granular Rules Reference

This skill is organized into modular rule files under `rules/`:

| Rule File | Description |
|---|---|
| [`rules/architecture.md`](rules/architecture.md) | Monorepo structure, package boundaries, one-way dependencies |
| [`rules/attestation-polling.md`](rules/attestation-polling.md) | Circle Attestation API polling, backoff, jitter, timeouts |
| [`rules/decimals-and-dust.md`](rules/decimals-and-dust.md) | 6 ↔ 7 decimal math, BigInt integer arithmetic, dust sweep |
| [`rules/forwarder-contracts.md`](rules/forwarder-contracts.md) | EVM 32-byte vs Stellar G... strkeys, Soroban forwarder calls |
| [`rules/domain-registry.md`](rules/domain-registry.md) | CCTP domain ID mapping table (Stellar = 27, Ethereum = 0, etc.) |
| [`rules/trustline-management.md`](rules/trustline-management.md) | Trustline checking, opt-in creation, spending cap reserve rules |
| [`rules/event-emitter.md`](rules/event-emitter.md) | Typed events (`onReceiving`, `onSettled`, `onDustCollected`) |
| [`rules/error-handling.md`](rules/error-handling.md) | Standardized typed error hierarchy & actionable remediations |
| [`rules/security-checklist.md`](rules/security-checklist.md) | Non-negotiable security checklist for money-moving logic |
| [`rules/testing-tdd.md`](rules/testing-tdd.md) | TDD Red-Green-Refactor loop & $\ge 90\%$ line coverage |
| [`rules/cli-contracts.md`](rules/cli-contracts.md) | CLI commands (`init`, `listen`, `verify`, `domains`) JSON schema |
| [`rules/sep-cctp-standards.md`](rules/sep-cctp-standards.md) | SEP-CCTP RFC specification drafting guidelines |
| [`rules/stellar-toml.md`](rules/stellar-toml.md) | `stellar.toml` CCTP metadata extension format |
| [`rules/replay-protection.md`](rules/replay-protection.md) | Idempotency store & double-credit prevention |
| [`rules/freighter-integration.md`](rules/freighter-integration.md) | Freighter wallet connection, signing, and balance refresh |
| [`rules/token-optimization.md`](rules/token-optimization.md) | Graphify AST & knowledge graph retrieval for token efficiency |
