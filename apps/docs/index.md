---
title: AnchorCCTP SDK documentation
description: Install and operate the AnchorCCTP core SDK and CLI, which accept 1:1 USDC deposits from 26+ Circle CCTP domains on Stellar.
---

# AnchorCCTP documentation

AnchorCCTP is an open-source TypeScript SDK and CLI for Stellar anchors. It polls Circle Iris for CCTP attestations, verifies the ECDSA signature, converts 6-decimal USDC to 7-decimal Stroops with integer math, mints through a Soroban forwarder, and blocks replay with burn-hash idempotency.

```bash
npm install @anchor-cctp/core-sdk
npm install -g @anchor-cctp/cli
```

Current packages: `@anchor-cctp/core-sdk` 1.0.1 and `@anchor-cctp/cli` 1.0.2.

## Start here

- [Requirements](/start/requirements): Node version, RPC endpoints, and the account setup the demo expects.
- [Try it in one command](/start/try-it): run a transfer through the CLI before writing code.
- [Quick setup](/start/quick-setup): wire the SDK into an anchor backend.
- [Install packages](/install/packages): package names, versions, and installation paths.

## Core SDK

- [Install and usage](/core/install-usage): the `createAnchorCCTP()` config and `receive()` call.
- [Attestation polling](/core/attestation): Iris polling with backoff and retry limits.
- [Decimals and dust](/core/decimals-dust): exact 6-to-7 scaling and the dust collector.
- [Forwarder and addresses](/core/forwarder): Soroban minting and contract addresses.
- [Trustlines](/core/trustline): opt-in creation capped at 2 XLM.
- [Replay protection](/core/replay): why a repeated burn hash is a no-op.
- [Events and errors](/core/events-errors): the typed error taxonomy.

## CLI

- [CLI overview](/cli/overview): the `anchor-cctp` binary and its JSON output contract.
- [`init`](/cli/init): write the anchor `stellar.toml`.
- [`verify`](/cli/verify): check attestation state for a burn transaction.
- [`listen`](/cli/listen): stream transfers as newline-delimited JSON.
- [`domains`](/cli/domains): print the supported CCTP domain table.

## Reference

- [Domain table](/domains/table): Circle CCTP domain ids, including Stellar (Domain 27).
- [Networks](/configuration/networks): testnet and mainnet endpoints.
- [Keys and secrets](/configuration/keys): how signing stays outside the SDK.
- [Security policy](/security/overview): threat model and the audit status.
- [SEP-CCTP specification](/sep/overview): the Stellar ecosystem standard.
- [Migration guide](/migration): moving from a hand-rolled CCTP integration.

## Demo

The [AnchorCCTP demo](https://www.anchorcctp.dev/) connects Freighter to a live domain catalog and shows the burn, attestation, and Stellar settlement steps. Its API routes are documented under [Demo](/demo/overview).
