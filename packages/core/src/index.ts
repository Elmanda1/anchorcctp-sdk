/**
 * Domain errors with machine-readable error codes and actionable remediations.
 */
export * from './errors/index.js';

/**
 * CCTP Domain ID Registry and metadata mappings for 31 CCTP V2 domains.
 */
export * from './domains/index.js';

/**
 * 6-to-7 decimal scaling, BigInt integer arithmetic, and dust conversion.
 */
export * from './decimals/index.js';

/**
 * Structured JSON logger with automatic secret redaction.
 */
export * from './logger/index.js';

/**
 * Strongly typed lifecycle event emitter for deposit tracking.
 */
export * from './events/index.js';

/**
 * Circle Attestation API client with exponential backoff. The SDK validates
 * attestation shape only; the on-chain forwarder contract is the sole
 * cryptographic signature verifier.
 */
export * from './attestation/index.js';

/**
 * Circle Iris fee quotes per finality tier (fast/standard), fetched — never hardcoded.
 */
export * from './attestation/fees.js';

/**
 * EVM 32-byte to Stellar StrKey address translation and delegated mint submission.
 */
export * from './forwarder/index.js';

/**
 * Stellar trustline inspection and opt-in creation with spending cap validation.
 */
export * from './trustline/index.js';

/**
 * Replay protection and idempotency store to prevent double-crediting.
 */
export * from './replay/index.js';

/**
 * AnchorCCTP configuration interfaces and factory.
 */
export * from './config.js';

/**
 * AnchorCCTP receive() orchestration engine.
 */
export * from './receive.js';

/**
 * Per-source-chain burn transaction hash canonicalisation.
 */
export * from './source-tx.js';

/**
 * Raw CCTP message parser: uint256 amount / feeExecuted at absolute offsets 216 / 312.
 */
export * from './cctp-message.js';

/**
 * Public-only testnet JSON config loader (no secrets — env vars only).
 */
export * from './testnet-config.js';

/**
 * Real `rpc.Server` / Horizon adapters (B3/B4/B5) — passphrase-threaded.
 */
export * from './env-rpc.js';

/**
 * Testnet-only helpers: account state reads + forwarder liveness checks.
 */
export * from './testnet/account.js';
export * from './testnet/forwarder-check.js';

/**
 * CCTP hookData encode/decode with optional AnchorCCTP metadata envelope.
 */
export * from './hooks/index.js';

/**
 * EVM burn helpers (testnet scripts): hook encoders + burn planner/executor.
 */
export * from './evm/hook.js';
export * from './evm/burn.js';
export * from './evm/minter.js';
/** EVM chain ID to CCTP domain table and the `evmDomainForChainId` lookup. */
export * from './evm/chains.js';
/** Burn planning with Circle's live fee quote and Fast allowance. */
export * from './evm/prepare.js';

/**
 * Outbound CCTP (Stellar -> EVM/Solana) burn planner, XDR builder, and idempotent send().
 */
export * from './send/addresses.js';
export * from './send/store.js';
export * from './send/file-store.js';
export * from './send/plan.js';
export * from './send/xdr.js';
export * from './send/index.js';

