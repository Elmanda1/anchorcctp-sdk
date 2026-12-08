---
layout: home
title: AnchorCCTP SDK documentation
description: Install and operate the AnchorCCTP core SDK and CLI, which accept 1:1 USDC deposits from 26+ Circle CCTP domains on Stellar.
hero:
  name: AnchorCCTP
  text: Cross-chain USDC settlement for Stellar anchors
  tagline: Open-source TypeScript SDK and CLI. Iris-verified deposits, Soroban settlement, and exact 6-to-7 decimal math.
  image:
    src: /assets/img/final.svg
    alt: AnchorCCTP emblem
  actions:
    - theme: brand
      text: Start here
      link: /overview/what
    - theme: alt
      text: CLI reference
      link: /cli/overview
features:
  - title: Core SDK
    details: Poll Circle Iris with backoff, scale 6-decimal USDC to 7-decimal Stroops, submit the forwarder call, and block replay.
    link: /core/overview
    linkText: Read the core guide
  - title: CLI
    details: Run init, verify, listen, and domains from a terminal. Stdout is JSON, so the output pipes straight into scripts.
    link: /cli/overview
    linkText: Read the CLI guide
  - title: Install
    details: Core SDK 1.0.1 and CLI 1.0.2. Stellar and crypto dependencies pin exact versions.
    link: /install/packages
    linkText: Install packages
  - title: Domain table
    details: Every production Circle CCTP domain, including Ethereum, Base, Solana, and Stellar as Domain 27.
    link: /domains/table
    linkText: Open the domain table
  - title: Trustlines and replay
    details: Trustline creation is opt-in with a 2 XLM cap. A repeated burn hash is a no-op, not a second credit.
    link: /core/trustline
    linkText: Read the trustline rules
  - title: Security
    details: The SDK never stores a key. Signing stays in your callback. The current audit status is documented in full.
    link: /security/overview
    linkText: Read the security policy
---

## Start here

AnchorCCTP is an open-source TypeScript SDK and CLI for Stellar anchors. It polls Circle Iris for CCTP attestations, verifies the ECDSA signature, converts 6-decimal USDC to 7-decimal Stroops with integer math, mints through a Soroban forwarder, and blocks replay with burn-hash idempotency.

```bash
npm install @anchor-cctp/core-sdk
npm install -g @anchor-cctp/cli
```

- [Requirements](/start/requirements): Node version, RPC endpoints, and account setup.
- [Quick setup](/start/quick-setup): wire the SDK into an anchor backend.
- [Install and usage](/core/install-usage): the `createAnchorCCTP()` config and `receive()` call.
- [Security policy](/security/overview): threat model and audit status.

Current packages: `@anchor-cctp/core-sdk` 1.0.1 and `@anchor-cctp/cli` 1.0.2.
