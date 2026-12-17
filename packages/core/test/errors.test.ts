import {
  InvalidDomainError,
  InvalidSourceTxHashError,
  InvalidAmountError,
  AttestationTimeoutError,
  TrustlineMissingError,
  MintFailedError,
  MintUnconfirmedError,
  TrustlineCreationError,
  ReplayTransferError,
  ReplayStoreError,
  HookDataError,
  AttestationVerificationError,
  AttestationRequestError,
  ForwarderContractError,
  InvalidConfigError,
  FastTransferUnavailableError,
  FastTransferUnsupportedError,
  DestinationNotSupportedError,
  BurnFailedError,
  IdempotencyConflictError,
  DestinationMintError,
} from '../src/index';
import type { SorobanTransport } from '../src/index';

describe('Typed Error Classes', () => {
  it('InvalidDomainError stores domainId and code', () => {
    const err = new InvalidDomainError(999);
    expect(err.code).toBe('INVALID_DOMAIN');
    expect(err.domainId).toBe(999);
    expect(err.remediation).toContain('supported sourceDomain');
    expect(err.message).toContain('999');
  });

  it('InvalidSourceTxHashError stores domain, hash and reason', () => {
    const err = new InvalidSourceTxHashError(5, 'abc', 'expected 64 bytes');
    expect(err.code).toBe('INVALID_SOURCE_TX_HASH');
    expect(err.sourceDomain).toBe(5);
    expect(err.hash).toBe('abc');
    expect(err.remediation).toContain('base58 signature for Solana');
    expect(err.message).toBe('Invalid burn tx hash for domain 5: expected 64 bytes.');
  });

  it('InvalidAmountError stores code and remediation', () => {
    const err = new InvalidAmountError('Amount too low');
    expect(err.code).toBe('INVALID_AMOUNT');
    expect(err.remediation).toContain('BigInt');
    expect(err.message).toBe('Amount too low');
  });

  it('AttestationTimeoutError stores transaction context', () => {
    const err = new AttestationTimeoutError('0x123', 5000);
    expect(err.code).toBe('ATTESTATION_TIMEOUT');
    expect(err.burnTxHash).toBe('0x123');
    expect(err.elapsedTimeMs).toBe(5000);
    expect(err.remediation).toContain('maxRetries');
    expect(err.remediation).not.toContain('attestationTimeoutMs');
  });

  it('TrustlineMissingError stores destination address', () => {
    const err = new TrustlineMissingError('GBBD47...');
    expect(err.code).toBe('TRUSTLINE_MISSING');
    expect(err.destinationAddress).toBe('GBBD47...');
    expect(err.remediation).toContain('allowTrustlineCreation');
  });

  it('MintFailedError carries burnTxHash + remediation', () => {
    const e = new MintFailedError('0xabc', 'revert');
    expect(e.code).toBe('MINT_FAILED');
    expect(e.burnTxHash).toBe('0xabc');
    expect(e.reason).toBe('revert');
    expect(e.remediation).toContain('mint');
    expect(e.message).toContain('0xabc');

    const eNoReason = new MintFailedError('0xabc');
    expect(eNoReason.reason).toBeUndefined();
  });

  it('TrustlineCreationError + ReplayTransferError have codes', () => {
    const tcErr = new TrustlineCreationError('GBX', 'fee too low');
    expect(tcErr.code).toBe('TRUSTLINE_CREATION_FAILED');
    expect(tcErr.destinationAddress).toBe('GBX');
    expect(tcErr.reason).toBe('fee too low');
    expect(tcErr.remediation).toBeDefined();

    const tcErrNoReason = new TrustlineCreationError('GBX');
    expect(tcErrNoReason.reason).toBeUndefined();

    const rpErr = new ReplayTransferError('0xabc');
    expect(rpErr.code).toBe('REPLAY_TRANSFER');
    expect(rpErr.burnTxHash).toBe('0xabc');
    expect(rpErr.remediation).toBeDefined();
  });

  it('MintUnconfirmedError carries both hashes and a distinct code (B3)', () => {
    const e = new MintUnconfirmedError('0xabc', 'deadbeef');
    expect(e.code).toBe('MINT_UNCONFIRMED');
    expect(e.burnTxHash).toBe('0xabc');
    expect(e.mintTxHash).toBe('deadbeef');
    expect(e.message).toContain('deadbeef');
    expect(e.message).toMatch(/unconfirmed/i);
    expect(e.remediation).toContain('explorer');
  });

  it('SorobanTransport is importable from the package entrypoint (B3/B4 seam)', () => {
    const transport: SorobanTransport = {
      simulateTransaction: async () => ({}),
      assembleTransaction: (xdr: string) => xdr,
      sendTransaction: async (signed: string) => ({ status: 'PENDING', hash: signed }),
      getTransaction: async () => ({ status: 'SUCCESS' }),
    };
    expect(typeof transport.simulateTransaction).toBe('function');
    expect(typeof transport.assembleTransaction).toBe('function');
    expect(typeof transport.sendTransaction).toBe('function');
    expect(typeof transport.getTransaction).toBe('function');
  });

  it('AttestationVerificationError + ForwarderContractError have codes', () => {
    const a = new AttestationVerificationError('0xabc', 'bad shape');
    expect(a.code).toBe('ATTESTATION_VERIFICATION_FAILED');
    expect(a.burnTxHash).toBe('0xabc');
    expect(a.remediation).toBeDefined();

    const f = new ForwarderContractError('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', 'build failed');
    expect(f.code).toBe('FORWARDER_CONTRACT_ERROR');
    expect(f.remediation).toBeDefined();
  });

  it('InvalidConfigError message is network-agnostic (no hardcoded testnet)', () => {
    const e = new InvalidConfigError('STELLAR_NETWORK must be "testnet" or "mainnet"');
    expect(e.code).toBe('INVALID_CONFIG');
    expect(e.message).toContain('STELLAR_NETWORK must be "testnet" or "mainnet"');
    expect(e.message.toLowerCase()).not.toContain('testnet config');
    expect(e.remediation.toLowerCase()).not.toContain('testnet.public.json');
  });

  it('AttestationRequestError names the status and the rate-limit recovery', () => {
    const rateLimited = new AttestationRequestError(429, 300_000);
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.retryAfterMs).toBe(300_000);
    expect(rateLimited.message).toMatch(/429/);
    expect(rateLimited.message).toMatch(/five minutes/);

    expect(new AttestationRequestError(400).message).toMatch(/malformed or unauthorized/);
    expect(new AttestationRequestError(404).message).toMatch(/no attestation .*404/i);
    expect(new AttestationRequestError(400).code).toBe('ATTESTATION_REQUEST_FAILED');
  });

  it('MintFailedError carries a Soroban contract code when known', () => {
    const err = new MintFailedError(
      '0x' + 'ab'.repeat(32),
      'simulate: Error(Contract, #7301) (InvalidMintRecipient)',
      7301
    );
    expect(err.contractCode).toBe(7301);
    expect(new MintFailedError('0x' + 'ab'.repeat(32)).contractCode).toBeUndefined();
  });

  it('ReplayStoreError pins the code, path, and fail-closed remediation', () => {
    const err = new ReplayStoreError('/var/lib/anchor/replay.json', 'corrupt JSON');
    expect(err.code).toBe('REPLAY_STORE_UNAVAILABLE');
    expect(err.storePath).toBe('/var/lib/anchor/replay.json');
    expect(err.message).toContain('corrupt JSON');
    expect(err.remediation).toContain('do not clear');
  });

  it('outbound errors expose stable codes', () => {
    const cases = [
      new FastTransferUnsupportedError(27),
      new DestinationNotSupportedError(27, 'cannot send to Stellar'),
      new BurnFailedError('key-1', 'simulate failed', 'InvalidAmount', 7100),
      new IdempotencyConflictError('key-1'),
      new DestinationMintError(6, 'reverted'),
    ];
    expect(cases.map((e) => e.code)).toEqual([
      'FAST_TRANSFER_UNSUPPORTED',
      'DESTINATION_NOT_SUPPORTED',
      'BURN_FAILED',
      'IDEMPOTENCY_CONFLICT',
      'DESTINATION_MINT_FAILED',
    ]);
    for (const err of cases) {
      expect(err.remediation.length).toBeGreaterThan(0);
    }
    const burnErr = cases[2] as BurnFailedError;
    expect(burnErr.sorobanErrorName).toBe('InvalidAmount');
    expect(burnErr.contractCode).toBe(7100);
  });

  it('FastTransferUnavailableError stores code, remediation and reason', () => {
    const err = new FastTransferUnavailableError('allowance exhausted');
    expect(err.code).toBe('FAST_TRANSFER_UNAVAILABLE');
    expect(err.remediation).toContain('mode standard');
    expect(err.message).toBe('Fast Transfer unavailable: allowance exhausted.');
  });

  it('HookDataError pins the code, message, and remediation', () => {
    const err = new HookDataError('routeId must match [a-z0-9-]{1,32}');
    expect(err.code).toBe('INVALID_HOOK_DATA');
    expect(err.message).toBe('Invalid hookData: routeId must match [a-z0-9-]{1,32}.');
    expect(err.remediation).toContain('anchorTransactionId ≤64 bytes');
  });
});
