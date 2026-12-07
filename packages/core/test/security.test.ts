import { createAnchorCCTP } from '../src/config.js';
import { AttestationVerificationError } from '../src/errors/index.js';
import { createLogger } from '../src/logger/index.js';
import type { SorobanTransport } from '../src/forwarder/index.js';
import { StrKey } from '@stellar/stellar-sdk';
import { contractStrkeyToBytes32, buildCctpForwarderHookData } from '../src/evm/hook.js';

/**
 * Fake Soroban transport (B3/B4): confirms immediately and reports the signed
 * XDR as the network hash, so this invariant test exercises the real receive()
 * path without touching a network.
 */
const fakeTransport = (): SorobanTransport => ({
  simulateTransaction: async () => ({}),
  assembleTransaction: (xdr: string) => xdr,
  sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
  getTransaction: async () => ({ status: 'SUCCESS' }),
  getAccountSequence: async () => '1',
});

/**
 * Build a well-formed CCTP message hex matching the real Iris frame layout:
 * `amount` as uint256 BE at absolute offset 216, `feeExecuted` (0 here) at 312.
 */
function wellFormedMsg(amount: bigint, destination: string): string {
  const hook = Buffer.from(buildCctpForwarderHookData(destination).slice(2), 'hex');
  const buf = Buffer.alloc(376 + hook.length, 0);
  buf.writeUInt32BE(1, 0);
  buf.writeUInt32BE(27, 8);
  buf.writeUInt32BE(1, 148);
  Buffer.from(contractStrkeyToBytes32('CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ').slice(2), 'hex').copy(buf, 184);
  buf.writeBigUInt64BE(amount, 216 + 24);
  hook.copy(buf, 376);
  return '0x' + buf.toString('hex');
}

describe('Security Checklist Invariant Tests (PRD §7 & §8)', () => {
  const sampleStellarAddress = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x77));
  const sampleSponsor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66));
  const goodSig = '0x' + 'cd'.repeat(65);
  const H = (suffix: string) => '0x' + suffix.padStart(64, '0').slice(0, 64);

  it('INVARIANT 1: Replay of same burnTxHash is rejected without double-crediting', async () => {
    const settledEvents: any[] = [];
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async () => 'SIGNED_REPLAY_TX',
      dustCollectorAddress: sampleStellarAddress,
      sponsorAccount: sampleSponsor,
      network: 'testnet',
      sorobanTransport: fakeTransport(),
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(1000000n, sampleStellarAddress),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);
    sdk.on('onSettled', (e) => settledEvents.push(e));

    // First receive succeeds
    const first = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('cafe0010'),
      destinationAddress: sampleStellarAddress,
      amount: 1000000n,
    });
    expect(first.settled).toBe(true);
    expect(settledEvents.length).toBe(1);

    // Second receive MUST throw ReplayTransferError and NOT emit onSettled again
    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0010'),
        destinationAddress: sampleStellarAddress,
        amount: 1000000n,
      })
    ).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });

    expect(settledEvents.length).toBe(1); // No double credit
  });

  it('INVARIANT 2: Negative, zero, or invalid amounts are rejected with InvalidAmountError', async () => {
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async () => 'TX',
      _test: {
        attestation: async () => ({ status: 'complete', message: wellFormedMsg(1000000n, sampleStellarAddress), signature: goodSig }),
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0011'),
        destinationAddress: sampleStellarAddress,
        amount: 0n,
      })
    ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0012'),
        destinationAddress: sampleStellarAddress,
        amount: -500n,
      })
    ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
  });

  it('INVARIANT 3: Unknown sourceDomain is rejected with InvalidDomainError before network call', async () => {
    const fetchMock = jest.fn();
    const sdk = createAnchorCCTP({ network: 'testnet', 
      fetchImpl: fetchMock as any,
    });

    await expect(
      sdk.receive({
        sourceDomain: 99999,
        burnTxHash: H('cafe0013'),
        destinationAddress: sampleStellarAddress,
        amount: 1000000n,
      })
    ).rejects.toMatchObject({ code: 'INVALID_DOMAIN' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('INVARIANT 4: Unattested (pending / unverified) transfer never credits destination', async () => {
    const settledEvents: any[] = [];
    const sdk = createAnchorCCTP({ network: 'testnet', 
      _test: {
        attestation: async () => ({
          status: 'pending',
          message: wellFormedMsg(1000000n, sampleStellarAddress),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);
    sdk.on('onSettled', (e) => settledEvents.push(e));

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0014'),
        destinationAddress: sampleStellarAddress,
        amount: 1000000n,
      })
    ).rejects.toThrow(AttestationVerificationError);

    expect(settledEvents.length).toBe(0);
  });

  it('INVARIANT 5: Zero private keys or secret values are emitted in logs', () => {
    const loggedLines: string[] = [];
    const logger = createLogger('security-audit', (s) => loggedLines.push(s));

    logger.info('Transaction processed', {
      userAddress: sampleStellarAddress,
      privateKey: 'S_SECRET_STELLAR_KEY_123',
      secretSeed: '12-word-secret-seed-here',
      signerKey: 'ED25519_SECRET_KEY',
      mnemonic: 'word1 word2 word3',
    });

    expect(loggedLines.length).toBe(1);
    const logStr = loggedLines[0];
    expect(logStr).not.toContain('S_SECRET_STELLAR_KEY_123');
    expect(logStr).not.toContain('12-word-secret-seed-here');
    expect(logStr).not.toContain('ED25519_SECRET_KEY');
    expect(logStr).not.toContain('word1 word2 word3');

    const parsed = JSON.parse(logStr);
    expect(parsed.privateKey).toBe('[REDACTED]');
    expect(parsed.secretSeed).toBe('[REDACTED]');
    expect(parsed.signerKey).toBe('[REDACTED]');
    expect(parsed.mnemonic).toBe('[REDACTED]');
    expect(parsed.userAddress).toBe(sampleStellarAddress);
  });
});
