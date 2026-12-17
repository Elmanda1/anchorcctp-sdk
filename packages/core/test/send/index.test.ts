import { Keypair, Networks } from '@stellar/stellar-sdk';
import { send, type DestinationMinter } from '../../src/send/index.js';
import { InMemoryOutboundStore } from '../../src/send/store.js';
import { createEventEmitter } from '../../src/events/index.js';
import { createLogger } from '../../src/logger/index.js';
import { AttestationClient } from '../../src/attestation/index.js';
import {
  BurnFailedError,
  DestinationMintError,
  FastTransferUnsupportedError,
  IdempotencyConflictError,
  InvalidConfigError,
} from '../../src/errors/index.js';
import type { SorobanTransport } from '../../src/forwarder/index.js';

describe('send() orchestration (S5)', () => {
  const sourceAccount = Keypair.random().publicKey();
  const recipient = '0x' + '22'.repeat(20);

  function makeAttestationClient(): AttestationClient {
    return new AttestationClient({
      network: 'testnet',
      pollIntervalMs: 0,
      maxRetries: 2,
      fetchImpl: async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            messages: [
              {
                status: 'complete',
                message: '0x' + 'aa'.repeat(376),
                attestation: '0x' + 'bb'.repeat(65),
                decodedMessage: { destinationDomain: 6, finalityThresholdExecuted: 2000 },
              },
            ],
          }),
        }) as unknown as Response,
    });
  }

  function makeTransport(sendSpy = jest.fn()): SorobanTransport {
    return {
      getAccountSequence: async () => '100',
      simulateTransaction: async () => ({}),
      assembleTransaction: (xdr) => xdr,
      sendTransaction: async (signedXdr) => {
        sendSpy(signedXdr);
        return { status: 'PENDING', hash: 'stellar-burn-hash-1' };
      },
      getTransaction: async () => ({ status: 'SUCCESS' }),
    };
  }

  it('burns, polls Iris, emits onSendBurned & onSendAttested, and mints when destinationMinter is provided', async () => {
    const store = new InMemoryOutboundStore();
    const emitter = createEventEmitter();
    const events: string[] = [];
    emitter.on('onSendBurned', () => events.push('burned'));
    emitter.on('onSendAttested', () => events.push('attested'));

    const minter: DestinationMinter = {
      mint: async () => ({ txHash: '0xevm_mint_hash' }),
    };

    const res = await send(
      {
        amountStroops: 10_000_009n,
        destinationDomain: 6,
        mintRecipient: recipient,
        maxFee: 100n,
        idempotencyKey: 'idem-1',
        sourceAccount,
        signer: async (xdr) => xdr,
        destinationMinter: minter,
      },
      {
        network: 'testnet',
        networkPassphrase: Networks.TESTNET,
        rpc: makeTransport(),
        attestationClient: makeAttestationClient(),
        outboundStore: store,
        emitter,
        logger: createLogger('send-test', () => undefined),
      }
    );

    expect(res.status).toBe('minted');
    expect(res.burnTxHash).toBe('stellar-burn-hash-1');
    expect(res.mintTxHash).toBe('0xevm_mint_hash');
    expect(res.cctpAmount).toBe(1_000_000n);
    expect(res.dustStroops).toBe(9n);
    expect(events).toEqual(['burned', 'attested']);
  });

  it('send resumes after a crash without a second burn', async () => {
    const store = new InMemoryOutboundStore();
    const sendSpy = jest.fn();

    await send(
      {
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: recipient,
        maxFee: 100n,
        idempotencyKey: 'idem-resume',
        sourceAccount,
        signer: async (xdr) => xdr,
      },
      {
        network: 'testnet',
        networkPassphrase: Networks.TESTNET,
        rpc: makeTransport(sendSpy),
        attestationClient: makeAttestationClient(),
        outboundStore: store,
        emitter: createEventEmitter(),
        logger: createLogger('send-test', () => undefined),
      }
    );
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Retry with same key & params — must resume without calling sendTransaction again
    const resumed = await send(
      {
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: recipient,
        maxFee: 100n,
        idempotencyKey: 'idem-resume',
        sourceAccount,
        signer: async (xdr) => xdr,
      },
      {
        network: 'testnet',
        networkPassphrase: Networks.TESTNET,
        rpc: makeTransport(sendSpy),
        attestationClient: makeAttestationClient(),
        outboundStore: store,
        emitter: createEventEmitter(),
        logger: createLogger('send-test', () => undefined),
      }
    );
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(resumed.status).toBe('attested');
    expect(resumed.burnTxHash).toBe('stellar-burn-hash-1');
  });

  it('send refuses fast mode from Stellar', async () => {
    const store = new InMemoryOutboundStore();
    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          mode: 'fast',
          idempotencyKey: 'idem-fast',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc: makeTransport(),
          attestationClient: makeAttestationClient(),
          outboundStore: store,
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
        }
      )
    ).rejects.toThrow(FastTransferUnsupportedError);
    expect(await store.get('idem-fast')).toBeNull();
  });

  it('handles idempotency conflict, simulation failure, and destination minter error', async () => {
    const store = new InMemoryOutboundStore();
    const baseCtx = {
      network: 'testnet' as const,
      networkPassphrase: Networks.TESTNET,
      rpc: makeTransport(),
      attestationClient: makeAttestationClient(),
      outboundStore: store,
      emitter: createEventEmitter(),
      logger: createLogger('send-test', () => undefined),
    };

    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: '',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        baseCtx
      )
    ).rejects.toThrow(InvalidConfigError);

    await send(
      {
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: recipient,
        maxFee: 100n,
        idempotencyKey: 'idem-conflict',
        sourceAccount,
        signer: async (xdr) => xdr,
      },
      baseCtx
    );

    await expect(
      send(
        {
          amountStroops: 20_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-conflict',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        baseCtx
      )
    ).rejects.toThrow(IdempotencyConflictError);

    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-sim-err',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          ...baseCtx,
          rpc: {
            ...makeTransport(),
            simulateTransaction: async () => ({ error: 'Error(Contract, #7100)' }),
          },
        }
      )
    ).rejects.toThrow(BurnFailedError);

    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-mint-err',
          sourceAccount,
          signer: async (xdr) => xdr,
          destinationMinter: {
            mint: async () => {
              throw new Error('evm revert');
            },
          },
        },
        baseCtx
      )
    ).rejects.toThrow(DestinationMintError);

    // Minted record returns immediately without re-burning or re-minting
    const mintedRes = await send(
      {
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: recipient,
        maxFee: 100n,
        idempotencyKey: 'idem-minted-fast',
        sourceAccount,
        signer: async (xdr) => xdr,
        destinationMinter: { mint: async () => ({ txHash: '0xmint_ok' }) },
      },
      baseCtx
    );
    expect(mintedRes.status).toBe('minted');
    const cachedMinted = await send(
      {
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: recipient,
        maxFee: 100n,
        idempotencyKey: 'idem-minted-fast',
        sourceAccount,
        signer: async (xdr) => xdr,
      },
      baseCtx
    );
    expect(cachedMinted.mintTxHash).toBe('0xmint_ok');

    // Missing getAccountSequence throws InvalidConfigError
    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-no-seq',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          ...baseCtx,
          rpc: { ...makeTransport(), getAccountSequence: undefined },
        }
      )
    ).rejects.toThrow(InvalidConfigError);

    // restoreFootprint + TRY_AGAIN_LATER + FAILED tx throws BurnFailedError
    let sendCalls = 0;
    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-failed-tx',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          ...baseCtx,
          rpc: {
            ...makeTransport(),
            simulateTransaction: async () => ({ restorePreamble: {} }),
            restoreFootprint: async (xdr) => xdr,
            sendTransaction: async () => {
              sendCalls++;
              return sendCalls === 1
                ? { status: 'TRY_AGAIN_LATER' }
                : { status: 'PENDING', hash: 'failed-hash' };
            },
            getTransaction: async () => ({ status: 'FAILED' }),
          },
        }
      )
    ).rejects.toThrow(BurnFailedError);

    // send status=ERROR and unconfirmed tx throw BurnFailedError
    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-send-err',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          ...baseCtx,
          rpc: {
            ...makeTransport(),
            sendTransaction: async () => ({ status: 'ERROR' }),
          },
        }
      )
    ).rejects.toThrow(BurnFailedError);

    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-unconfirmed',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          ...baseCtx,
          confirmMaxAttempts: 1,
          rpc: {
            ...makeTransport(),
            getTransaction: async () => ({ status: 'NOT_FOUND' }),
          },
        }
      )
    ).rejects.toThrow(BurnFailedError);
  });
});
