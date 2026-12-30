import { createAnchorCCTP } from '../src/config.js';
import * as forwarderMod from '../src/forwarder/index.js';
import type { SorobanTransport } from '../src/forwarder/index.js';
import { resolveDustCollector, normalizeBurnTxHash } from '../src/receive.js';
import {
  InvalidAmountError,
  AttestationVerificationError,
  MintFailedError,
  InvalidBurnHashError,
  InvalidConfigError,
  InvalidAddressError,
  InvalidSourceTxHashError,
} from '../src/errors/index.js';
import { ReplayStore, SettlementRecord } from '../src/replay/index.js';
import { Networks, StrKey } from '@stellar/stellar-sdk';
import { readFileSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { FileReplayStore } from '../src/replay/file-store.js';
import { encodeHookData } from '../src/hooks/index.js';

/**
 * Build a well-formed CCTP message hex matching the real Iris frame layout:
 * `amount` as uint256 BE at absolute offset 216 and `feeExecuted` as uint256 BE
 * at absolute offset 312. Buffer is 408 bytes (the real frame's length), so it
 * comfortably covers both fields.
 *
 * `feeExecuted` defaults to 0 so tests that assert the receipt equals the gross
 * amount ×10 keep their original expectations; pass a non-zero fee to exercise
 * the Fast-transfer netting (B7).
 */
function wellFormedMsg(
  amount: bigint,
  feeExecuted = 0n,
  opts: {
    version?: number;
    sourceDomain?: number;
    destinationDomain?: number;
    burnVersion?: number;
    mintRecipient?: string;
    hookRecipient?: string | null;
    hookHex?: string;
    expirationBlock?: bigint;
    minFinalityThreshold?: number;
    finalityThresholdExecuted?: number;
    maxFee?: bigint;
  } = {},
): string {
  const defaultDest = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x55));
  const rec = opts.hookRecipient === undefined ? defaultDest : opts.hookRecipient;
  const recBytes = rec ? Buffer.from(rec, 'utf8') : Buffer.alloc(0);
  let hook = rec ? Buffer.alloc(32 + recBytes.length) : Buffer.alloc(0);
  if (rec) {
    hook.writeUInt32BE(0, 24);
    hook.writeUInt32BE(recBytes.length, 28);
    recBytes.copy(hook, 32);
  }
  if (opts.hookHex !== undefined) {
    hook = Buffer.from(opts.hookHex.replace(/^0x/, ''), 'hex');
  }
  const buf = Buffer.alloc(376 + hook.length, 0);
  buf.writeUInt32BE(opts.version ?? 1, 0);
  buf.writeUInt32BE(opts.sourceDomain ?? 0, 4);
  buf.writeUInt32BE(opts.destinationDomain ?? 27, 8);
  buf.writeUInt32BE(opts.minFinalityThreshold ?? 0, 140);
  buf.writeUInt32BE(opts.finalityThresholdExecuted ?? 0, 144);
  buf.writeUInt32BE(opts.burnVersion ?? 1, 148);
  if (opts.mintRecipient) {
    Buffer.from(opts.mintRecipient.replace(/^0x/, ''), 'hex').copy(buf, 184);
  } else {
    const fwd = StrKey.decodeContract('CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ');
    Buffer.from(fwd).copy(buf, 184);
  }
  buf.writeBigUInt64BE(amount, 216 + 24);
  buf.writeBigUInt64BE(feeExecuted, 312 + 24);
  if (opts.maxFee !== undefined) {
    buf.writeBigUInt64BE(opts.maxFee, 280 + 24);
  }
  if (opts.expirationBlock !== undefined) {
    buf.writeBigUInt64BE(opts.expirationBlock, 344 + 24);
  }
  hook.copy(buf, 376);
  return '0x' + buf.toString('hex');
}

describe('receive() Orchestration Engine', () => {
  const validDestination = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x55));
  const validSponsor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66));
  const goodSig = '0x' + 'cd'.repeat(70);
  const H = (suffix: string) => '0x' + suffix.padStart(64, '0').slice(0, 64);

  /**
   * Fake Soroban transport (B3/B4). It reports the *signed XDR* as the network
   * hash and confirms immediately, so every pre-existing `txHash === '<signer
   * output>'` assertion still describes real behaviour — receive() must return
   * the hash the transport reported, which here is the signed envelope.
   */
  function fakeTransport(): SorobanTransport {
    return {
      simulateTransaction: async () => ({}),
      assembleTransaction: (xdr: string) => xdr,
      sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
      getTransaction: async () => ({ status: 'SUCCESS' }),
      getAccountSequence: async () => '1',
    };
  }

  function makeSdk(over: any = {}) {
    return createAnchorCCTP({
      network: 'testnet',
      signer: async () => 'SIGNED_TX_123',
      dustCollectorAddress: validDestination,
      sponsorAccount: validSponsor,
      sorobanTransport: fakeTransport(),
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          attestation: '0x' + 'ab'.repeat(40),
          message: wellFormedMsg(1000000n),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
        ...over,
      },
    } as any);
  }

  it('receive() polls, converts, credits, emits onSettled', async () => {
    const amount = 5000000n;
    const sdk = makeSdk({
      attestation: async () => ({
        status: 'complete',
        attestation: '0x' + 'ab'.repeat(40),
        message: wellFormedMsg(amount),
        signature: goodSig,
      }),
    });
    const settled: any[] = [];
    sdk.on('onSettled', (p) => settled.push(p));

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('01'),
      destinationAddress: validDestination,
      amount,
    });

    expect(r.settled).toBe(true);
    expect(r.amount).toBe(50000000n);
    expect(settled.length).toBe(1);
    expect(settled[0].amount).toBe(50000000n);
    expect(settled[0].txHash).toBe('SIGNED_TX_123');
  });

  it('onSettled carries the burnTxHash and the decoded hook of the receive', async () => {
    const amount = 5000000n;
    const sdk = makeSdk({
      attestation: async () => ({
        status: 'complete',
        attestation: '0x' + 'ab'.repeat(40),
        message: wellFormedMsg(amount),
        signature: goodSig,
      }),
    });
    const settled: any[] = [];
    sdk.on('onSettled', (p) => settled.push(p));

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('02'),
      destinationAddress: validDestination,
      amount,
    });

    expect(settled).toHaveLength(1);
    expect(settled[0].burnTxHash).toBe(H('02'));
    expect(settled[0].hook).toEqual(r.hook);
    expect(settled[0].hook.forwardRecipient).toBe(validDestination);
  });

  it('replay of same burnTxHash throws ReplayTransferError', async () => {
    const sdk = makeSdk({
      attestation: async () => ({
        status: 'complete',
        attestation: '0x' + 'ab'.repeat(40),
        message: wellFormedMsg(1000000n),
        signature: goodSig,
      }),
    });
    await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('abcdef01'),
      destinationAddress: validDestination,
      amount: 1000000n,
    });

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('abcdef01'),
        destinationAddress: validDestination,
        amount: 1000000n,
      })
    ).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });
  });

  it('unknown sourceDomain throws InvalidDomainError before credit', async () => {
    const sdk = makeSdk();
    await expect(
      sdk.receive({
        sourceDomain: 999,
        burnTxHash: H('02'),
        destinationAddress: validDestination,
        amount: 1000000n,
      })
    ).rejects.toMatchObject({ code: 'INVALID_DOMAIN' });
  });

  it('rejects non-positive amount with InvalidAmountError', async () => {
    const sdk = makeSdk();
    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('bad1'),
        destinationAddress: validDestination,
        amount: 0n,
      })
    ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('bad2'),
        destinationAddress: validDestination,
        amount: -100n,
      })
    ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('bad3'),
        destinationAddress: validDestination,
        amount: '100' as any,
      })
    ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
  });

  it('rejects unverified or pending attestation', async () => {
    const sdk = makeSdk({
      attestation: async () => ({
        status: 'pending',
        message: '',
        signature: '',
      }),
    });

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0015'),
        destinationAddress: validDestination,
        amount: 1000000n,
      })
    ).rejects.toThrow(AttestationVerificationError);
  });

  it('rejects invalid attestation shape with AttestationVerificationError', async () => {
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_X',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: '0x' + 'ab'.repeat(20),
          signature: '0x' + 'cd'.repeat(30),
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 6,
        burnTxHash: H('deadbeef01'),
        destinationAddress: validDestination,
        amount: 1000000n,
      })
    ).rejects.toThrow(AttestationVerificationError);
  });

  it('handles custom logger and real attestation client polling', async () => {
    const logs: string[] = [];
    const amount = 1000000n;
    const okFetch = async () =>
      ({
        ok: true,
        json: async () => ({
          messages: [{ message: wellFormedMsg(amount, 0n, { sourceDomain: 6 }), attestation: '0x' + 'cd'.repeat(70), status: 'complete' }],
        }),
      } as unknown as Response);

    const sdk = createAnchorCCTP({
      sorobanTransport: fakeTransport(),
      network: 'testnet',
      attestationBaseUrl: 'https://iris-api-sandbox.circle.com',
      fetchImpl: okFetch as any,
      pollIntervalMs: 1,
      logger: (msg: string) => logs.push(msg),
      signer: async () => 'SIGNED_REAL',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        hasTrustline: async () => true,
      },
    } as any);

    const res = await sdk.receive({
      sourceDomain: 6,
      burnTxHash: H('cafe0001'),
      destinationAddress: validDestination,
      amount,
    });

    expect(res.settled).toBe(true);
    expect(res.txHash).toBe('SIGNED_REAL');
    expect(logs.length).toBeGreaterThan(0);
  });

  it('handles trustline options and custom signer in receive()', async () => {
    let trustlineCreated = false;
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'DEFAULT_SIGNER',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      trustline: {
        allowCreation: true,
        spendCapXlm: 5,
      },
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount, 0n, { sourceDomain: 27 }),
          signature: goodSig,
        }),
        hasTrustline: async () => false,
        createTrustline: async () => {
          trustlineCreated = true;
          return '0xtl_created';
        },
      },
    });

    const res = await sdk.receive({
      sourceDomain: 27,
      burnTxHash: H('cafe0002'),
      destinationAddress: validDestination,
      amount,
      signer: async () => 'CUSTOM_SIGNER_TX',
    });

    expect(res.settled).toBe(true);
    expect(res.txHash).toBe('CUSTOM_SIGNER_TX');
    expect(trustlineCreated).toBe(true);
  });

  it('documents that 6->7 conversion yields zero dust (no onDustCollected)', async () => {
    const dustCollected: unknown[] = [];
    const amount = 1000000n;
    const sdk = makeSdk({
      attestation: async () => ({
        status: 'complete',
        attestation: '0x' + 'ab'.repeat(40),
        message: wellFormedMsg(amount),
        signature: goodSig,
      }),
    });
    sdk.on('onDustCollected', (p) => dustCollected.push(p));
    const res = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('cafe0003'),
      destinationAddress: validDestination,
      amount,
    });
    expect(res.settled).toBe(true);
    expect(res.dust).toBe(0n);
    expect(dustCollected).toHaveLength(0);
  });

  it('uses _test.pollAttestation hook when provided and fires onReceiving events', async () => {
    let mockPollCalled = false;
    const receivingEvents: any[] = [];
    const amount = 1000000n;

    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_POLL_HOOK',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        pollAttestation: async (_burnTxHash: string, onPoll: (attempt: number, elapsedMs: number) => void) => {
          mockPollCalled = true;
          onPoll(1, 100);
          onPoll(2, 250);
          return {
            status: 'complete',
            attestation: '0x' + 'ab'.repeat(40),
            message: wellFormedMsg(amount),
            signature: '0x' + 'cd'.repeat(70),
            attempts: 2,
            elapsedTimeMs: 250,
          };
        },
        hasTrustline: async () => true,
      },
    } as any);

    sdk.on('onReceiving', (evt) => receivingEvents.push(evt));

    const res = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('cafe0004'),
      destinationAddress: validDestination,
      amount,
    });

    expect(mockPollCalled).toBe(true);
    expect(receivingEvents.length).toBe(2);
    expect(receivingEvents[0].attempt).toBe(1);
    expect(receivingEvents[1].attempt).toBe(2);
    expect(res.settled).toBe(true);
  });

  it('C1: receive without signer or defaultSigner throws MintFailedError', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0005'),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toBeInstanceOf(MintFailedError);
  });

  it('C6: receive rejects missing amount (no default)', async () => {
    const sdk = makeSdk();
    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('c6miss'),
        destinationAddress: validDestination,
      } as any)
    ).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
  });

  it('receive forwards sourceSequence to the mint XDR', async () => {
    const amount = 1000000n;
    const spy = jest.spyOn(forwarderMod, 'submitMint');
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_SEQ_TX',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount, 0n, { sourceDomain: 6 }),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    });

    await sdk.receive({
      sourceDomain: 6,
      burnTxHash: '0x' + 'a1'.repeat(32),
      destinationAddress: validDestination,
      amount,
      sourceSequence: '424242',
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const callParams = spy.mock.calls[0]?.[0];
    expect(callParams?.sourceSequence).toBe('424242');
    spy.mockRestore();
  });

  it('C2: receive without hasTrustline provider throws TrustlineCreationError', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_TX',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0006'),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toMatchObject({
      code: 'TRUSTLINE_CREATION_FAILED',
      // B5: the fail-loud message must name the production config key.
      message: expect.stringContaining('config.trustlineProvider'),
    });
  });

  it('B5: uses config trustlineProvider instead of _test when present', async () => {
    const seen: string[] = [];
    const sdk = createAnchorCCTP({
      network: 'testnet',
      signer: async () => 'SIGNED_TX_123',
      dustCollectorAddress: validDestination,
      sponsorAccount: validSponsor,
      sorobanTransport: fakeTransport(),
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      trustlineProvider: {
        hasTrustline: async (addr: string) => {
          seen.push(addr);
          return true;
        },
        createTrustline: async () => {
          throw new Error('must not be called');
        },
      },
      _test: {
        attestation: async () => ({
          status: 'complete',
          attestation: '0x' + 'ab'.repeat(40),
          message: wellFormedMsg(1000000n),
          signature: goodSig,
        }),
        hasTrustline: async () => {
          throw new Error('must not be called');
        },
      },
    } as any);

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('cafe42'),
      destinationAddress: validDestination,
      amount: 1000000n,
    });

    expect(seen).toEqual([validDestination]);
    expect(r.settled).toBe(true);
  });

  it('B5: createTrustline resolves from config provider, not the signer', async () => {
    const created: string[] = [];
    const signedBySigner: string[] = [];
    const sdk = createAnchorCCTP({
      network: 'testnet',
      signer: async (xdr: string) => {
        signedBySigner.push(xdr);
        return 'SIGNED_TX_123';
      },
      dustCollectorAddress: validDestination,
      sponsorAccount: validSponsor,
      sorobanTransport: fakeTransport(),
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      trustline: { allowCreation: true, spendCapXlm: 2 },
      trustlineProvider: {
        hasTrustline: async () => false,
        createTrustline: async (xdr: string) => {
          created.push(xdr);
          return 'TRUSTLINE_TX';
        },
      },
      _test: {
        attestation: async () => ({
          status: 'complete',
          attestation: '0x' + 'ab'.repeat(40),
          message: wellFormedMsg(1000000n),
          signature: goodSig,
        }),
        hasTrustline: async () => {
          throw new Error('must not be called');
        },
        createTrustline: async () => {
          throw new Error('must not be called');
        },
      },
    } as any);

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('cafe43'),
      destinationAddress: validDestination,
      amount: 1000000n,
    });

    // The trustline change-trust XDR went to the config creator, never to the signer
    // (the signer fallback would have been handed exactly that XDR).
    expect(created.length).toBe(1);
    expect(signedBySigner.length).toBe(1);
    expect(signedBySigner[0]).not.toBe(created[0]);
    expect(r.settled).toBe(true);
  });

  it('O5/M1: normalizes replay key case (0xABC same as 0xabc)', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_NORM',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await sdk.receive({
      sourceDomain: 0,
      burnTxHash: '0x' + 'AA'.repeat(32),
      destinationAddress: validDestination,
      amount,
    });

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: '0x' + 'aa'.repeat(32),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });
  });

  it('O5/M1: rejects malformed burnTxHash (non-hex, wrong length)', () => {
    expect(() => normalizeBurnTxHash('not-a-hash')).toThrow(InvalidBurnHashError);
    expect(() => normalizeBurnTxHash('0x' + 'ab'.repeat(16))).toThrow(InvalidBurnHashError);
    expect(() => normalizeBurnTxHash('')).toThrow(InvalidBurnHashError);
  });

  it('O15: sourceSequence must be numeric string', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_SEQ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0008'),
        destinationAddress: validDestination,
        amount,
        sourceSequence: 'abc',
      })
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });

  it('M4: invalid dust collector StrKey in resolved path throws', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SIGNED_DUST',
      dustCollectorAddress: 'INVALID_DUST',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('cafe0d01'),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });

  it('C4: onSettled never fires when submitMint fails + replay not marked', async () => {
    const replayStore = new ReplayStore();
    const amount = 1000000n;
    const settled: unknown[] = [];
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => { throw new Error('sign boom'); },
      replayStore,
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);
    sdk.on('onSettled', (p: unknown) => settled.push(p));

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('c4fail01'),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toThrow();

    expect(settled).toHaveLength(0);
    const replayed = await replayStore.isProcessed(H('c4fail01'));
    expect(replayed).toBe(false);
  });

  // --- C5: Crash window tests ---

  it('C5: pre-marked submitted record → ReplayTransferError, submitMint never called', async () => {
    const burnHash = H('c5cafe01');
    const amount = 1000000n;
    const replayStore = new ReplayStore();
    const submittedRecord: SettlementRecord = {
      burnTxHash: burnHash,
      txHash: 'TX_AFTER_MINT',
      sourceDomain: 0,
      destinationAddress: validDestination,
      timestamp: new Date().toISOString(),
      status: 'submitted',
    };
    await replayStore.markProcessed(burnHash, submittedRecord);

    const spy = jest.spyOn(forwarderMod, 'submitMint');
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SHOULD_NOT_SIGN',
      replayStore,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: burnHash,
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('C5: markProcessed writes status submitted then settled', async () => {
    const burnHash = H('c5cafe02');
    const amount = 1000000n;
    const replayStore = new ReplayStore();
    const marks: string[] = [];
    const origMark = replayStore.markProcessed.bind(replayStore);
    replayStore.markProcessed = async (h: string, r: SettlementRecord) => {
      marks.push(r.status ?? 'none');
      return origMark(h, r);
    };

    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'C5_SIGNED',
      replayStore,
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await sdk.receive({
      sourceDomain: 0,
      burnTxHash: burnHash,
      destinationAddress: validDestination,
      amount,
    });

    expect(marks).toEqual(['submitted', 'settled']);
  });

  // --- O2: Amount binding tests ---

  it('O2: amount mismatch between params and attestation message throws InvalidAmountError', async () => {
    const amount = 1000000n;
    const wrongAmount = 9999999n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SHOULD_NOT_SIGN',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(wrongAmount), // message says 9999999
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('02cafe01'),
        destinationAddress: validDestination,
        amount, // caller says 1000000
      })
    ).rejects.toThrow(InvalidAmountError);
  });

  it('O2: message too short to contain amount throws AttestationVerificationError (fail closed)', async () => {
    const amount = 1000000n;
    // Short message: only 4 bytes (8 hex chars) — below minimum 12 bytes
    const shortMsg = '0x' + 'ab'.repeat(4);
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SHOULD_NOT_SIGN',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: shortMsg,
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('02cafe02'),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toThrow(AttestationVerificationError);
  });

  it('O2: matching amount passes validation', async () => {
    const amount = 5000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'O2_MATCH_SIGNED',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('02cafe03'),
      destinationAddress: validDestination,
      amount,
    });

    expect(r.settled).toBe(true);
    expect(r.amount).toBe(50000000n); // 5 * 10
  });

  it('B6: message passing the byte-shape check but too short for the amount fields fails closed', async () => {
    const amount = 1000000n;
    // 64 bytes: long enough for isWellFormedAttestation (>= 32 bytes), far short of 344.
    const shapeOkButShort = '0x' + 'ab'.repeat(64);
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SHOULD_NOT_SIGN',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: shapeOkButShort,
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('02b60001'),
        destinationAddress: validDestination,
        amount,
      })
    ).rejects.toThrow(/too short/i);
  });

  // --- B7: Fast-transfer fee netting ---

  it('B7: receipt reports the net amount (amount - feeExecuted) * 10 on a Fast transfer', async () => {
    const amount = 5000000n;
    const feeExecuted = 1300n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'B7_SIGNED',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount, feeExecuted),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    const settled: any[] = [];
    sdk.on('onSettled', (p) => settled.push(p));

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('02b70001'),
      destinationAddress: validDestination,
      amount, // caller still passes the GROSS attested amount
    });

    // (5000000 - 1300) * 10 — the fee is netted out, not multiplied.
    expect(r.settled).toBe(true);
    expect(r.amount).toBe(49987000n);
    expect(r.dust).toBe(0n);
    expect(settled.length).toBe(1);
    expect(settled[0].amount).toBe(49987000n);
  });

  it('B7: caller-supplied amount is still cross-checked against the GROSS parsed amount', async () => {
    const amount = 5000000n;
    const feeExecuted = 1300n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'SHOULD_NOT_SIGN',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount, feeExecuted),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    // Supplying the *net* amount must fail: the check is against the gross.
    await expect(
      sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('02b70002'),
        destinationAddress: validDestination,
        amount: amount - feeExecuted,
      })
    ).rejects.toThrow(InvalidAmountError);
  });

  // --- O15: Sponsor param tests ---

  it('O15: sponsorAccount used as tx source', async () => {
    const amount = 1000000n;
    const sponsor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x77));
    const spy = jest.spyOn(forwarderMod, 'submitMint');
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'O15_SIGNED',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('015cafe01'),
      destinationAddress: validDestination,
      amount,
      sponsorAccount: sponsor,
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]?.sourceAccount).toBe(sponsor);
    spy.mockRestore();
  });

  it('O15: invalid sponsorAccount throws InvalidAddressError', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'O15_SIGNED',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    try {
      await sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('bad015'),
        destinationAddress: validDestination,
        amount,
        sponsorAccount: 'INVALID_SPONSOR',
      });
      fail('should have thrown InvalidAddressError');
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidAddressError);
      expect((e as any).code).toBe('INVALID_ADDRESS');
    }
  });

  it('O15/B2: receive fails loud when no sponsorAccount and no config.sponsorAccount', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sorobanTransport: fakeTransport(),
      signer: async () => 'NO_SPONSOR_SIGNED',
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    try {
      await sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('b2cafe01'),
        destinationAddress: validDestination,
        amount,
      });
      fail('should have thrown InvalidConfigError');
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidConfigError);
      expect((e as any).code).toBe('INVALID_CONFIG');
      expect((e as Error).message).toContain('sponsorAccount');
    }
  });

  // --- B3/B4: Soroban transport seam ---

  it('B3/B4: receive fails loud when no transport and no config.sorobanTransport', async () => {
    const amount = 1000000n;
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async () => 'NO_TRANSPORT_SIGNED',
      sponsorAccount: validSponsor,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    try {
      await sdk.receive({
        sourceDomain: 0,
        burnTxHash: H('b3cafe01'),
        destinationAddress: validDestination,
        amount,
      });
      fail('should have thrown MintFailedError');
    } catch (e) {
      expect(e).toBeInstanceOf(MintFailedError);
      expect((e as any).code).toBe('MINT_FAILED');
      // names both the param and the config key — no silent testnet default
      expect((e as Error).message).toContain('params.rpc');
      expect((e as Error).message).toContain('config.sorobanTransport');
    }
  });

  it('B3/B4: params.rpc wins over config.sorobanTransport', async () => {
    const amount = 1000000n;
    const used: string[] = [];
    const paramRpc: SorobanTransport = {
      simulateTransaction: async () => {
        used.push('param');
        return {};
      },
      assembleTransaction: (xdr: string) => xdr,
      sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
      getTransaction: async () => ({ status: 'SUCCESS' }),
      getAccountSequence: async () => '1',
    };
    const configRpc: SorobanTransport = {
      simulateTransaction: async () => {
        used.push('config');
        return {};
      },
      assembleTransaction: (xdr: string) => xdr,
      sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
      getTransaction: async () => ({ status: 'SUCCESS' }),
      getAccountSequence: async () => '1',
    };
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async () => 'PRECEDENCE_TX',
      sponsorAccount: validSponsor,
      sorobanTransport: configRpc,
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(amount),
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as any);

    await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('b3cafe02'),
      destinationAddress: validDestination,
      amount,
      rpc: paramRpc,
    });

    expect(used).toEqual(['param']);
  });

  /** receive() of a Fast message carrying `expirationBlock`, a Stellar ledger sequence. */
  function makeExpiringSdk(expirationBlock: bigint, over: any = {}) {
    return makeSdk({
      attestation: async () => ({
        status: 'complete',
        attestation: '0x' + 'ab'.repeat(40),
        message: wellFormedMsg(1000000n, 0n, { expirationBlock }),
        signature: goodSig,
      }),
      ...over,
    });
  }

  it('accepts a Fast message whose expiry is below the source chain block number', async () => {
    const rpc = { ...fakeTransport(), getLatestLedger: async () => 4969340 };
    const sdk = makeExpiringSdk(4984877n);

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('e1'),
      destinationAddress: validDestination,
      amount: 1000000n,
      sourceChainBlockNumber: 47546642,
      rpc,
    });

    expect(r.settled).toBe(true);
  });

  it('rejects an expired message before creating a trustline or minting', async () => {
    let ledger = 4984877;
    const sendTransaction = jest.fn(async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }));
    let trusted = false;
    const createTrustline = jest.fn(async () => {
      trusted = true;
      return 'TRUSTLINE_HASH';
    });
    const rpc = { ...fakeTransport(), sendTransaction, getLatestLedger: async () => ledger };
    const sdk = makeExpiringSdk(4984877n, { hasTrustline: async () => trusted, createTrustline });
    const errors: any[] = [];
    sdk.on('onError', (p) => errors.push(p));
    const params = {
      sourceDomain: 0,
      burnTxHash: H('e2'),
      destinationAddress: validDestination,
      amount: 1000000n,
      allowTrustlineCreation: true,
      spendCapXlm: 1,
      rpc,
    };

    const rejected = sdk.receive(params);
    await expect(rejected).rejects.toBeInstanceOf(AttestationVerificationError);
    await expect(rejected).rejects.toThrow('expired at Stellar ledger 4984877');
    expect(errors).toHaveLength(1);
    expect(createTrustline).not.toHaveBeenCalled();
    expect(sendTransaction).not.toHaveBeenCalled();

    ledger = 4984876;
    await expect(sdk.receive(params)).resolves.toMatchObject({ settled: true });
  });

  it('leaves expiry to the contract when the transport returns a malformed ledger', async () => {
    const sdk = makeExpiringSdk(4984877n);

    for (const [i, ledger] of ([undefined, Number.NaN, 1.5] as number[]).entries()) {
      const rpc = { ...fakeTransport(), getLatestLedger: async () => ledger };
      const r = await sdk.receive({
        sourceDomain: 0,
        burnTxHash: H(`f${String(i)}`),
        destinationAddress: validDestination,
        amount: 1000000n,
        rpc,
      });
      expect(r.settled).toBe(true);
    }
  });

  it('accepts a message one ledger before its expiry', async () => {
    const rpc = { ...fakeTransport(), getLatestLedger: async () => 4984876 };
    const sdk = makeExpiringSdk(4984877n);

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('e3'),
      destinationAddress: validDestination,
      amount: 1000000n,
      rpc,
    });

    expect(r.settled).toBe(true);
  });

  it('does not read the ledger for a message without an expiry', async () => {
    const getLatestLedger = jest.fn(async () => 4969340);
    const rpc = { ...fakeTransport(), getLatestLedger };
    const sdk = makeExpiringSdk(0n);

    const r = await sdk.receive({
      sourceDomain: 0,
      burnTxHash: H('e4'),
      destinationAddress: validDestination,
      amount: 1000000n,
      rpc,
    });

    expect(r.settled).toBe(true);
    expect(getLatestLedger).not.toHaveBeenCalled();
  });

  it('leaves expiry to the contract when the ledger cannot be read', async () => {
    const failing: SorobanTransport = {
      ...fakeTransport(),
      getLatestLedger: async () => {
        throw new Error('rpc unavailable');
      },
    };

    for (const [suffix, rpc] of [['e5', failing], ['e6', fakeTransport()]] as const) {
      const sdk = makeExpiringSdk(4984877n);
      await expect(
        sdk.receive({
          sourceDomain: 0,
          burnTxHash: H(suffix),
          destinationAddress: validDestination,
          amount: 1000000n,
          rpc,
        }),
      ).resolves.toMatchObject({ settled: true });
    }
  });
});

describe('resolveDustCollector', () => {
  const dest = 'GDEST';
  it('prefers param over config over destination', () => {
    expect(resolveDustCollector({ dest, param: 'GPARAM', cfg: 'GCFG' })).toBe('GPARAM');
    expect(resolveDustCollector({ dest, cfg: 'GCFG' })).toBe('GCFG');
    expect(resolveDustCollector({ dest })).toBe(dest);
  });
});

describe('networkPassphrase threading (mainnet XDRs must be built for PUBLIC)', () => {
  const dest = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x77));
  const sponsor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x88));
  const sig = '0x' + 'cd'.repeat(70);

  /** Captures the XDR the mint path simulated, then confirms immediately. */
  function capturingTransport(seen: string[]): SorobanTransport {
    return {
      simulateTransaction: async (xdr) => {
        seen.push(xdr);
        return {};
      },
      assembleTransaction: (xdr) => xdr,
      sendTransaction: async (signed) => ({ status: 'PENDING', hash: signed }),
      getTransaction: async () => ({ status: 'SUCCESS' }),
      getAccountSequence: async () => '1',
    };
  }

  function sdkWith(network?: 'testnet' | 'mainnet') {
    const seen: string[] = [];
    const sdk = createAnchorCCTP({ network: 'testnet', 
      ...(network === undefined ? {} : { network }),
      ...(network === 'mainnet' ? { usdcIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' } : {}),
      signer: async () => 'SIGNED',
      sponsorAccount: sponsor,
      sorobanTransport: capturingTransport(seen),
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({ status: 'complete', message: wellFormedMsg(1_000_000n, 0n, { hookRecipient: dest }), signature: sig }),
        hasTrustline: async () => true,
      },
    } as never);
    return { sdk, seen };
  }

  function params(extra: Record<string, unknown> = {}) {
    return {
      sourceDomain: 0,
      burnTxHash: '0x' + 'ab'.repeat(32),
      destinationAddress: dest,
      amount: 1000000n,
      ...extra,
    };
  }

  it('accepts an explicit per-call networkPassphrase', async () => {
    const { sdk, seen } = sdkWith();
    const res = await sdk.receive(params({ networkPassphrase: Networks.PUBLIC }));
    expect(res.settled).toBe(true);
    expect(seen).toHaveLength(1);
  });

  it('derives PUBLIC from config.network = mainnet', async () => {
    const { sdk, seen } = sdkWith('mainnet');
    await sdk.receive(params());
    expect(seen).toHaveLength(1);
  });

  it('derives TESTNET from config.network = testnet', async () => {
    const { sdk, seen } = sdkWith('testnet');
    await sdk.receive(params());
    expect(seen).toHaveLength(1);
  });
});

describe('Task A2: inbound frame trust boundary', () => {
  const G_DEST = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x55));
  const G_OTHER = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
  const goodSig = '0x' + 'cd'.repeat(70);
  const H = (suffix: string) => '0x' + suffix.padStart(64, '0').slice(0, 64);

  function makeA2Sdk(message: string) {
    return createAnchorCCTP({ network: 'testnet', 
      signer: async () => 'SIGNED_TX_123',
      dustCollectorAddress: G_DEST,
      sponsorAccount: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66)),
      sorobanTransport: {
        simulateTransaction: async () => ({}),
        assembleTransaction: (xdr: string) => xdr,
        sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
        getTransaction: async () => ({ status: 'SUCCESS' }),
        getAccountSequence: async () => '1',
      },
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          attestation: '0x' + 'ab'.repeat(40),
          message,
          signature: goodSig,
        }),
        hasTrustline: async () => true,
      },
    } as never);
  }

  it('rejects a frame whose hookData names a different recipient', async () => {
    const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, hookRecipient: G_OTHER }));
    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: H('cd'), destinationAddress: G_DEST, amount: 1_000_000n }),
    ).rejects.toThrow(/hookData recipient .* does not match destinationAddress/);
  });

  it('rejects a forwarder frame with no hook recipient', async () => {
    const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, hookRecipient: null }));
    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: H('66'), destinationAddress: G_DEST, amount: 1_000_000n }),
    ).rejects.toThrow(/hookData recipient is missing/);
  });

  it('rejects a frame whose hook recipient is not a valid StrKey', async () => {
    const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, hookRecipient: 'not-a-strkey' }));
    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: H('67'), destinationAddress: G_DEST, amount: 1_000_000n }),
    ).rejects.toBeInstanceOf(AttestationVerificationError);
  });

  it('receive returns decoded hook metadata', async () => {
    const metadata = {
      memo: { type: 'text' as const, value: 'inv-42' },
      anchorTransactionId: 'sep24-abc',
      routeId: 'demo',
    };
    const hookHex = encodeHookData({ forwardRecipient: G_DEST, metadata });
    const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, hookHex }));
    const r = await sdk.receive({ sourceDomain: 6, burnTxHash: H('68'), destinationAddress: G_DEST, amount: 1_000_000n });
    expect(r.hook.forwardRecipient).toBe(G_DEST);
    expect(r.hook.metadata).toEqual(metadata);
  });

  it('rejects a frame whose sourceDomain differs from the request', async () => {
    const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6 }));
    await expect(
      sdk.receive({ sourceDomain: 5, burnTxHash: '3SX8qWb1m1cGZ1RsmfxbaugYSSx8ixxjkKZJgDnakYBd8qy7DqenRYRVnHejDkixdS1WBDWFWFEmJFkP6L5iKkbg', destinationAddress: G_DEST, amount: 1_000_000n }),
    ).rejects.toThrow(/sourceDomain 6 does not match requested 5/);
  });

  it('rejects non-V2 header and body versions and a non-Stellar destination', async () => {
    for (const bad of [{ version: 2 }, { burnVersion: 0 }, { destinationDomain: 6 }]) {
      const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, ...bad }));
      await expect(
        sdk.receive({ sourceDomain: 6, burnTxHash: H('11'), destinationAddress: G_DEST, amount: 1_000_000n }),
      ).rejects.toThrow(AttestationVerificationError);
    }
  });

  it('rejects a mintRecipient that is not the configured forwarder', async () => {
    const sdk = makeA2Sdk(wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, mintRecipient: '0x' + '99'.repeat(32) }));
    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: H('22'), destinationAddress: G_DEST, amount: 1_000_000n }),
    ).rejects.toThrow(/mintRecipient .* does not match forwarder/);
  });

  it('rejects feeExecuted >= amount', async () => {
    const sdk = makeA2Sdk(wellFormedMsg(100n, 100n, { sourceDomain: 6 }));
    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: H('33'), destinationAddress: G_DEST, amount: 100n }),
    ).rejects.toThrow(InvalidAmountError);
  });

  it('Task A3: does not require a trustline provider or G... dust collector for a contract destination', async () => {
    const CONTRACT_DEST = 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP';
    const sdk = createAnchorCCTP({ network: 'testnet', 
      signer: async () => 'SIGNED_TX_123',
      sponsorAccount: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66)),
      sorobanTransport: {
        simulateTransaction: async () => ({}),
        assembleTransaction: (xdr: string) => xdr,
        sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
        getTransaction: async () => ({ status: 'SUCCESS' }),
        getAccountSequence: async () => '1',
      },
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      _test: {
        attestation: async () => ({
          status: 'complete',
          attestation: '0x' + 'ab'.repeat(40),
          message: wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6, hookRecipient: CONTRACT_DEST }),
          signature: goodSig,
        }),
      },
    } as never);

    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: H('44'), destinationAddress: CONTRACT_DEST, amount: 1_000_000n }),
    ).resolves.toMatchObject({ settled: true, dust: 0n });
  });

  it('Task A4: signs change-trust with the owner and the mint with the sponsor', async () => {
    const ownerSigner = jest.fn(async (x: string) => x);
    const sponsorSigner = jest.fn(async (x: string) => x);
    const sdk = createAnchorCCTP({ network: 'testnet', 
      sponsorAccount: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66)),
      sorobanTransport: {
        simulateTransaction: async () => ({}),
        assembleTransaction: (xdr: string) => xdr,
        sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
        getTransaction: async () => ({ status: 'SUCCESS' }),
        getAccountSequence: async () => '1',
      },
      forwarderContractId: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
      trustline: { allowCreation: true, spendCapXlm: 5 },
      _test: {
        attestation: async () => ({
          status: 'complete',
          attestation: '0x' + 'ab'.repeat(40),
          message: wellFormedMsg(1_000_000n, 0n, { sourceDomain: 6 }),
          signature: goodSig,
        }),
        hasTrustline: async () => false,
        createTrustline: async (x: string) => ownerSigner(x),
      },
    } as never);

    await sdk.receive({
      sourceDomain: 6,
      burnTxHash: H('a1'),
      destinationAddress: G_DEST,
      amount: 1_000_000n,
      signer: ownerSigner,
      sponsorSigner,
    });
    expect(ownerSigner).toHaveBeenCalledTimes(1);
    expect(sponsorSigner).toHaveBeenCalledTimes(1);
  });
});

describe('P3: non-EVM sources and replay keys', () => {
  const sigSol = '3SX8qWb1m1cGZ1RsmfxbaugYSSx8ixxjkKZJgDnakYBd8qy7DqenRYRVnHejDkixdS1WBDWFWFEmJFkP6L5iKkbg';
  const dest = 'GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD';
  const sponsor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66));
  const forwarder = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
  const transport = (): SorobanTransport => ({
    simulateTransaction: async () => ({}),
    assembleTransaction: (xdr: string) => xdr,
    sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
    getTransaction: async () => ({ status: 'SUCCESS' }),
    getAccountSequence: async () => '1',
  });
  const fixture = JSON.parse(
    readFileSync(join(__dirname, 'fixtures/iris/messages-solana-to-stellar.json'), 'utf8'),
  ) as { response: unknown };

  function sdkWith(over: Record<string, unknown>) {
    return createAnchorCCTP({
      network: 'testnet',
      sorobanTransport: transport(),
      signer: async () => 'SIGNED_P3',
      sponsorAccount: sponsor,
      forwarderContractId: forwarder,
      pollIntervalMs: 1,
      _test: { hasTrustline: async () => true },
      ...over,
    } as any);
  }

  it('receives a Solana-sourced transfer and refuses its replay', async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => fixture.response } as unknown as Response;
    };
    const store = new ReplayStore();
    const sdk = sdkWith({ fetchImpl, replayStore: store, attestationBaseUrl: 'https://iris-api-sandbox.circle.com' });
    const params = { sourceDomain: 5, burnTxHash: sigSol, destinationAddress: dest, amount: 1000000n };

    const r = await sdk.receive(params);
    expect(r.settled).toBe(true);
    expect(r.hook.forwardRecipient).toBe('GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD');
    expect(r.hook.metadata).toBeUndefined();
    expect(r.finality).toEqual({ requested: 2000, executed: 2000, mode: 'standard' });
    expect(r.fee).toEqual({ max: 0n, executed: 0n });
    // ReceiveResult has no burnTxHash field (public API frozen); the replay store holds the prefixed key.
    expect(await store.getRecord(`5:${sigSol}`)).not.toBeNull();
    expect(urls[0]).toContain(`/v2/messages/5?transactionHash=${sigSol}`);

    await expect(sdk.receive(params)).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });
  });

  it('rejects an invalid Solana hash before any network call', async () => {
    const fetchImpl = jest.fn();
    const sdk = sdkWith({ fetchImpl });
    const suiDigest = '8ZP5y3ZXvqVJ8qC3m5nA9Hh5mNqk4bYtqYy2qY2oQxXw';
    await expect(
      sdk.receive({ sourceDomain: 5, burnTxHash: suiDigest, destinationAddress: dest, amount: 1000000n }),
    ).rejects.toBeInstanceOf(InvalidSourceTxHashError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps v1 replay keys for EVM sources', async () => {
    const lower = '0x' + 'ab'.repeat(32);
    const dir = mkdtempSync(join(tmpdir(), 'p3-'));
    const file = join(dir, 'replay.json');
    writeFileSync(
      file,
      JSON.stringify({ [lower]: { burnTxHash: lower, txHash: 'OLD', sourceDomain: 6, status: 'settled', timestamp: '2026-01-01T00:00:00.000Z' } }),
    );
    const store = new FileReplayStore(file);
    const sdk = sdkWith({ replayStore: new ReplayStore(store) });
    await expect(
      sdk.receive({ sourceDomain: 6, burnTxHash: '0x' + 'AB'.repeat(32), destinationAddress: dest, amount: 1000000n }),
    ).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });

    const mem = new ReplayStore();
    const evmDest = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x55));
    const sdk2 = sdkWith({
      replayStore: mem,
      _test: {
        hasTrustline: async () => true,
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(1000000n, 0n, { sourceDomain: 6 }),
          signature: '0x' + 'cd'.repeat(70),
        }),
      },
    });
    const mixed = '0x' + 'Cd'.repeat(32);
    await sdk2.receive({ sourceDomain: 6, burnTxHash: mixed, destinationAddress: evmDest, amount: 1000000n });
    expect((await mem.getRecord(mixed.toLowerCase()))?.burnTxHash).toBe(mixed.toLowerCase());
  });

  it('refuses a non-EVM transfer already settled under its v1 replay key', async () => {
    const lower = '0x' + 'ab'.repeat(32);
    for (const domain of [9, 25]) {
      const dir = mkdtempSync(join(tmpdir(), 'p3-'));
      const file = join(dir, 'replay.json');
      writeFileSync(
        file,
        JSON.stringify({ [lower]: { burnTxHash: lower, txHash: 'OLD', sourceDomain: domain, status: 'settled', timestamp: '2026-01-01T00:00:00.000Z' } }),
      );
      const fetchImpl = jest.fn();
      const sdk = sdkWith({ fetchImpl, replayStore: new ReplayStore(new FileReplayStore(file)) });
      await expect(
        sdk.receive({ sourceDomain: domain, burnTxHash: '0x' + 'AB'.repeat(32), destinationAddress: dest, amount: 1000000n }),
      ).rejects.toMatchObject({ code: 'REPLAY_TRANSFER' });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe('P6: executed finality, fee and degradation', () => {
  const dest = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x55));
  const sponsor = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 0x66));
  const forwarder = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
  const sig = '0x' + 'cd'.repeat(70);
  const transport = (): SorobanTransport => ({
    simulateTransaction: async () => ({}),
    assembleTransaction: (xdr: string) => xdr,
    sendTransaction: async (signedXdr: string) => ({ status: 'PENDING', hash: signedXdr }),
    getTransaction: async () => ({ status: 'SUCCESS' }),
    getAccountSequence: async () => '1',
  });
  function sdkWith(over: Record<string, unknown>) {
    return createAnchorCCTP({
      network: 'testnet',
      sorobanTransport: transport(),
      signer: async () => 'SIGNED_P6',
      sponsorAccount: sponsor,
      forwarderContractId: forwarder,
      pollIntervalMs: 1,
      _test: { hasTrustline: async () => true },
      ...over,
    } as any);
  }
  const burn = '0x' + 'ab'.repeat(32);

  it('reports executed finality and fee from the attested frame', async () => {
    const fast = sdkWith({
      _test: {
        hasTrustline: async () => true,
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(1000000n, 130n, { sourceDomain: 6, minFinalityThreshold: 1000, finalityThresholdExecuted: 1000, maxFee: 200n }),
          signature: sig,
        }),
      },
    });
    const rf = await fast.receive({ sourceDomain: 6, burnTxHash: burn, destinationAddress: dest, amount: 1000000n });
    expect(rf.finality).toEqual({ requested: 1000, executed: 1000, mode: 'fast' });
    expect(rf.fee).toEqual({ max: 200n, executed: 130n });

    const std = sdkWith({
      _test: {
        hasTrustline: async () => true,
        attestation: async () => ({
          status: 'complete',
          message: wellFormedMsg(1000000n, 0n, { sourceDomain: 6, minFinalityThreshold: 2000, finalityThresholdExecuted: 2000 }),
          signature: sig,
        }),
      },
    });
    const rs = await std.receive({ sourceDomain: 6, burnTxHash: '0x' + 'cd'.repeat(32), destinationAddress: dest, amount: 1000000n });
    expect(rs.finality).toEqual({ requested: 2000, executed: 2000, mode: 'standard' });
    expect(rs.fee).toEqual({ max: 0n, executed: 0n });
  });

  it('emits transfer.degraded on insufficient_fee and keeps polling', async () => {
    const message = wellFormedMsg(1000000n, 0n, { sourceDomain: 6, minFinalityThreshold: 1000, finalityThresholdExecuted: 2000 });
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      const messages =
        calls <= 2
          ? [{ status: 'pending_confirmations', delayReason: 'insufficient_fee', message: '0x', attestation: 'PENDING' }]
          : [{ status: 'complete', delayReason: 'insufficient_fee', message, attestation: sig, decodedMessage: { finalityThresholdExecuted: '2000' } }];
      return { ok: true, status: 200, json: async () => ({ messages }) } as unknown as Response;
    };
    const sdk = sdkWith({ fetchImpl, replayStore: new ReplayStore() });
    const degraded: unknown[] = [];
    sdk.on('onDegraded', (p: unknown) => degraded.push(p));
    const r = await sdk.receive({ sourceDomain: 6, burnTxHash: burn, destinationAddress: dest, amount: 1000000n });
    expect(calls).toBe(3);
    expect(r.settled).toBe(true);
    expect(degraded).toEqual([{ burnTxHash: burn, sourceDomain: 6, reason: 'insufficient_fee' }]);
    expect(r.finality.mode).toBe('standard');
    expect(r.finality.requested).toBe(1000);
  });

  async function receiveDelayed(delayReason: string) {
    const message = wellFormedMsg(1000000n, 0n, { sourceDomain: 6, minFinalityThreshold: 1000, finalityThresholdExecuted: 2000 });
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      const messages =
        calls <= 2
          ? [{ status: 'pending_confirmations', delayReason, message: '0x', attestation: 'PENDING' }]
          : [{ status: 'complete', delayReason, message, attestation: sig, decodedMessage: { finalityThresholdExecuted: '2000' } }];
      return { ok: true, status: 200, json: async () => ({ messages }) } as unknown as Response;
    };
    const sdk = sdkWith({ fetchImpl, replayStore: new ReplayStore() });
    const degraded: unknown[] = [];
    sdk.on('onDegraded', (p: unknown) => degraded.push(p));
    const result = await sdk.receive({ sourceDomain: 6, burnTxHash: burn, destinationAddress: dest, amount: 1000000n });
    return { result, degraded, calls };
  }

  it.each(['amount_above_max', 'insufficient_allowance_available'])(
    'emits transfer.degraded once for amount_above_max and insufficient_allowance_available',
    async (reason) => {
      const { result, degraded, calls } = await receiveDelayed(reason);
      expect(calls).toBe(3);
      expect(result.settled).toBe(true);
      expect(degraded).toEqual([{ burnTxHash: burn, sourceDomain: 6, reason }]);
    },
  );

  it('does not emit transfer.degraded for an unknown delay reason', async () => {
    const { result, degraded } = await receiveDelayed('something_new');
    expect(result.settled).toBe(true);
    expect(degraded).toEqual([]);
  });
});
