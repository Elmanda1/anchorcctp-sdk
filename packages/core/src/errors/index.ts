/**
 * Base error class for all AnchorCCTP errors.
 */
export abstract class AnchorCCTPError extends Error {
  abstract readonly code: string;
  abstract readonly remediation: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

/**
 * Thrown when a CCTP domain ID is not in the allow-listed registry.
 */
export class InvalidDomainError extends AnchorCCTPError {
  readonly code = 'INVALID_DOMAIN';
  readonly remediation = 'Provide a supported sourceDomain (e.g. 0 for Ethereum, 6 for Base, 27 for Stellar).';

  constructor(public readonly domainId: number) {
    super(`Unsupported CCTP domain ID: ${String(domainId)}.`);
  }
}

/**
 * Thrown when a burn transaction hash is not valid for its source chain's native format.
 */
export class InvalidSourceTxHashError extends AnchorCCTPError {
  readonly code = 'INVALID_SOURCE_TX_HASH';
  readonly remediation =
    'Pass the burn transaction hash in its source chain\'s native form: 0x+64 hex for EVM, base58 signature for Solana, base58 digest for Sui, 0x hex for Aptos/Starknet.';

  constructor(public readonly sourceDomain: number, public readonly hash: string, reason: string) {
    super(`Invalid burn tx hash for domain ${String(sourceDomain)}: ${reason}.`);
  }
}

/**
 * Thrown when an invalid or non-positive amount is passed for token conversion.
 */
export class InvalidAmountError extends AnchorCCTPError {
  readonly code = 'INVALID_AMOUNT';
  readonly remediation = 'Ensure the amount is a positive BigInt value (> 0n).';

  constructor(message: string) {
    super(message);
  }
}

/**
 * Thrown when Circle Attestation API polling times out before status complete.
 */
export class AttestationTimeoutError extends AnchorCCTPError {
  readonly code = 'ATTESTATION_TIMEOUT';
  readonly remediation = 'Increase maxRetries, or retry once the source chain burn transaction has finalized.';

  constructor(public readonly burnTxHash: string, public readonly elapsedTimeMs: number) {
    super(`Attestation polling timed out for transaction ${burnTxHash} after ${String(elapsedTimeMs)}ms.`);
  }
}

/**
 * Thrown when Iris rejects a request that retrying cannot fix: 400 (malformed),
 * 401/403 (unauthorized), or 429 (rate-limit block — Circle blocks the client for
 * five minutes).
 */
export class AttestationRequestError extends AnchorCCTPError {
  readonly code = 'ATTESTATION_REQUEST_FAILED';
  readonly remediation = 'Check the burn transaction hash and the Iris host, or wait out the rate-limit block.';

  constructor(
    public readonly status: number,
    public readonly retryAfterMs?: number
  ) {
    super(
      `Iris returned HTTP ${String(status)}.` +
        (status === 429
          ? ' Rate limited — Circle blocks the client for five minutes; wait before retrying.'
          : status === 404
            ? ' Iris still has no attestation or other record of this transaction after repeated 404 responses;' +
              ' check the transaction hash and source domain.'
            : ' The request is rejected as malformed or unauthorized; retrying cannot succeed.')
    );
  }
}

/**
 * Thrown when trustline is missing and auto-creation is disabled or reserve cap is exceeded.
 */
export class TrustlineMissingError extends AnchorCCTPError {
  readonly code = 'TRUSTLINE_MISSING';
  readonly remediation = 'Pass allowTrustlineCreation: true or establish a USDC trustline on the destination account.';

  constructor(public readonly destinationAddress: string) {
    super(`USDC trustline missing for account ${destinationAddress}.`);
  }
}

/**
 * Thrown when Soroban forwarder mint submission fails.
 */
export class MintFailedError extends AnchorCCTPError {
  readonly code = 'MINT_FAILED';
  readonly remediation = 'Verify forwarder contract deployment, destination account status, or retry mint transaction.';

  constructor(
    public readonly burnTxHash: string,
    public readonly reason?: string,
    public readonly contractCode?: number
  ) {
    super(`Failed to submit mint for burn transaction ${burnTxHash}${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when a broadcast mint transaction was accepted by the network but never
 * reached SUCCESS within the confirmation polling window (B3).
 */
export class MintUnconfirmedError extends AnchorCCTPError {
  readonly code = 'MINT_UNCONFIRMED';
  readonly remediation = 'The mint may still land — check the mint txHash on a Stellar explorer before retrying; the replay store prevents double-crediting.';

  constructor(public readonly burnTxHash: string, public readonly mintTxHash: string) {
    super(`Mint transaction ${mintTxHash} for burn transaction ${burnTxHash} is unconfirmed: no SUCCESS observed within the confirmation window.`);
  }
}

/**
 * Thrown when trustline creation transaction fails.
 */
export class TrustlineCreationError extends AnchorCCTPError {
  readonly code = 'TRUSTLINE_CREATION_FAILED';
  readonly remediation = 'Ensure destination account is funded with sufficient XLM to cover base reserves or increase spendCapXlm.';

  constructor(public readonly destinationAddress: string, public readonly reason?: string) {
    super(`Failed to create USDC trustline for account ${destinationAddress}${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when an attestation is malformed or contradicts the caller's parameters.
 */
export class AttestationVerificationError extends AnchorCCTPError {
  readonly code = 'ATTESTATION_VERIFICATION_FAILED';
  readonly remediation = 'Ensure burnTxHash is valid hex (>=66 chars) and attestation message signature is >=130 chars from Iris API.';

  constructor(public readonly burnTxHash: string, public readonly reason?: string) {
    super(`Attestation verification failed for burn transaction ${burnTxHash}${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when a Soroban forwarder contract call fails.
 */
export class ForwarderContractError extends AnchorCCTPError {
  readonly code = 'FORWARDER_CONTRACT_ERROR';
  readonly remediation = 'Verify the forwarder contract is deployed and the contractId is correct.';

  constructor(public readonly contractId: string, public readonly reason?: string) {
    super(`Forwarder contract call failed for ${contractId}${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when a public JSON config file is missing, malformed, or unsafe.
 * Config files must never contain secrets — secrets live in env vars only.
 */
export class InvalidConfigError extends AnchorCCTPError {
  readonly code = 'INVALID_CONFIG';
  readonly remediation = 'Fix public config (public addresses only) and keep secrets in env vars.';

  constructor(public readonly reason: string) {
    super(`Invalid config: ${reason}.`);
  }
}

/**
 * Thrown when burnTxHash is malformed (not 0x + 64 hex chars).
 */
export class InvalidBurnHashError extends AnchorCCTPError {
  readonly code = 'INVALID_HASH';
  readonly remediation = 'Provide EVM burn hash as 0x + 64 hex chars (lowercased before replay check).';

  constructor(public readonly hash: string) {
    super(`Invalid burnTxHash: "${hash}".`);
  }
}

/**
 * Thrown when a Stellar/EVM address is invalid or represents a zero-address.
 */
export class InvalidAddressError extends AnchorCCTPError {
  readonly code = 'INVALID_ADDRESS';
  readonly remediation = 'Provide a valid G... StrKey or 0x 20/32-byte non-zero hex address.';

  constructor(public readonly address: string, reason?: string) {
    super(`Invalid address "${address}"${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when the Circle Iris fee API is unreachable, errors, or has no entry for
 * the requested finality tier — callers must never fall back to a hardcoded fee.
 */
export class FeeUnavailableError extends AnchorCCTPError {
  readonly code = 'FEE_UNAVAILABLE';
  readonly remediation = 'Retry the fee quote, or fall back to the Standard tier (free) if Fast is unavailable.';

  constructor(
    public readonly sourceDomain: number,
    public readonly destDomain: number,
    public readonly reason: string
  ) {
    super(`Circle fee API unavailable for route ${String(sourceDomain)}->${String(destDomain)}: ${reason}.`);
  }
}

/** Thrown when Circle's Fast Transfer allowance cannot be read or is below the burn amount: use Standard. */
export class FastTransferUnavailableError extends AnchorCCTPError {
  readonly code = 'FAST_TRANSFER_UNAVAILABLE';
  readonly remediation = 'Fast Transfer is not available for this amount right now: retry later, lower the amount, or send with mode standard.';

  constructor(public readonly reason: string) {
    super(`Fast Transfer unavailable: ${reason}.`);
  }
}

export class ReplayTransferError extends AnchorCCTPError {
  readonly code = 'REPLAY_TRANSFER';
  readonly remediation = 'This burn transaction has already been processed and settled. Check existing settlement records.';

  constructor(public readonly burnTxHash: string) {
    super(`Burn transaction ${burnTxHash} has already been processed.`);
  }
}

/**
 * Thrown when the replay store cannot be read. Failing closed is required: treating
 * an unreadable store as empty would allow a processed burn to be credited again.
 */
export class ReplayStoreError extends AnchorCCTPError {
  readonly code = 'REPLAY_STORE_UNAVAILABLE';
  readonly remediation = 'Inspect or restore the replay store file before retrying; do not clear it, or processed burns may be credited twice.';

  constructor(public readonly storePath: string, reason: string) {
    super(`Replay store at ${storePath} is unavailable: ${reason}.`);
  }
}

/** Thrown when hookData input is invalid or outside the AnchorCCTP metadata field limits. */
export class HookDataError extends AnchorCCTPError {
  readonly code = 'INVALID_HOOK_DATA';
  readonly remediation =
    'Check hookData field limits: memo text ≤28 bytes, anchorTransactionId ≤64 bytes, routeId [a-z0-9-] ≤32, opaque ≤256 bytes, and a valid G/C/M StrKey forward recipient.';

  constructor(reason: string) {
    super(`Invalid hookData: ${reason}.`);
  }
}

/**
 * Thrown when Fast Transfer mode is requested on a source domain that does not support it (e.g. Stellar domain 27).
 */
export class FastTransferUnsupportedError extends AnchorCCTPError {
  readonly code = 'FAST_TRANSFER_UNSUPPORTED';
  readonly remediation = 'Use mode: "standard" when sending from a source domain where fastSource is false.';

  constructor(public readonly sourceDomain: number) {
    super(`Fast Transfer mode is not supported for source domain ${String(sourceDomain)}.`);
  }
}

/**
 * Thrown when an outbound destination domain is unsupported or targets Stellar (domain 27).
 */
export class DestinationNotSupportedError extends AnchorCCTPError {
  readonly code = 'DESTINATION_NOT_SUPPORTED';
  readonly remediation = 'Provide a supported non-Stellar destinationDomain (e.g. 6 for Base, 0 for Ethereum).';

  constructor(public readonly destinationDomain: number, reason?: string) {
    super(`Destination domain ${String(destinationDomain)} is not supported${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when Soroban deposit_for_burn simulation or submission fails.
 */
export class BurnFailedError extends AnchorCCTPError {
  readonly code = 'BURN_FAILED';
  readonly remediation = 'Check sourceAccount balance, USDC trustline/allowance, and Soroban RPC simulation error.';

  constructor(
    public readonly idempotencyKey: string,
    public readonly reason?: string,
    public readonly sorobanErrorName?: string,
    public readonly contractCode?: number
  ) {
    super(`Outbound burn failed for key ${idempotencyKey}${reason ? `: ${reason}` : ''}.`);
  }
}

/**
 * Thrown when an idempotencyKey is reused with different send parameters.
 */
export class IdempotencyConflictError extends AnchorCCTPError {
  readonly code = 'IDEMPOTENCY_CONFLICT';
  readonly remediation = 'Use a fresh idempotencyKey for new transfer parameters, or pass the exact original parameters to resume.';

  constructor(public readonly idempotencyKey: string) {
    super(`Idempotency key "${idempotencyKey}" was already used with different parameters.`);
  }
}

/**
 * Thrown when destination-chain minting (e.g. EVM receiveMessage) fails.
 */
export class DestinationMintError extends AnchorCCTPError {
  readonly code = 'DESTINATION_MINT_FAILED';
  readonly remediation = 'Verify destination RPC connectivity, gas balance, and MessageTransmitterV2 contract state.';

  constructor(public readonly destinationDomain: number, public readonly reason?: string) {
    super(`Destination mint failed on domain ${String(destinationDomain)}${reason ? `: ${reason}` : ''}.`);
  }
}
