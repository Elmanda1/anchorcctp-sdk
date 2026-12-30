import {
  Keypair,
  Memo,
  Networks,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { send, type DestinationMinter } from '../../src/send/index.js';
import { InMemoryOutboundStore } from '../../src/send/store.js';
import { createEventEmitter } from '../../src/events/index.js';
import { createLogger } from '../../src/logger/index.js';
import { AttestationClient } from '../../src/attestation/index.js';
import {
  BurnFailedError,
  DestinationMintError,
  FastTransferUnsupportedError,
  FeeUnavailableError,
  IdempotencyConflictError,
  InvalidConfigError,
} from '../../src/errors/index.js';
import { decodeHookData } from '../../src/hooks/index.js';
import { planSend } from '../../src/send/plan.js';
import type { SorobanTransport } from '../../src/forwarder/index.js';

const at = (a: xdr.ScVal[], i: number): xdr.ScVal => {
  const v = a[i];
  if (!v) throw new Error('missing arg');
  return v;
};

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

  // The real RPC returns the tx hash derived from the envelope; the fake does the same.
  const hashOf = (xdr: string): string =>
    TransactionBuilder.fromXDR(xdr, Networks.TESTNET).hash().toString('hex');

  const bigAllowance = nativeToScVal(10n ** 30n, { type: 'i128' });

  function makeTransport(sendSpy = jest.fn()): SorobanTransport {
    return {
      getAccountSequence: async () => '100',
      // Allowance reads (and the burn, which ignores it) see a large allowance.
      simulateTransaction: async () => ({ result: { retval: bigAllowance } }),
      getLatestLedger: async () => 5000,
      assembleTransaction: (xdr) => xdr,
      sendTransaction: async (signedXdr) => {
        sendSpy(signedXdr);
        return { status: 'PENDING', hash: hashOf(signedXdr) };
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
    expect(res.burnTxHash).toMatch(/^[0-9a-f]{64}$/);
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
    expect(resumed.burnTxHash).toMatch(/^[0-9a-f]{64}$/);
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
            simulateTransaction: async () => ({ restorePreamble: {}, result: { retval: bigAllowance } }),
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

  it('does not re-burn after a crash between submit and store write', async () => {
    const store = new InMemoryOutboundStore();
    const sendSpy = jest.fn();
    let crash = true;
    const base = makeTransport(sendSpy);
    const rpc: SorobanTransport = {
      ...base,
      getTransaction: async () => {
        if (crash) {
          crash = false;
          throw new Error('process died after sendTransaction');
        }
        return { status: 'SUCCESS' };
      },
    };
    const run = () =>
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-crash',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc,
          attestationClient: makeAttestationClient(),
          outboundStore: store,
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
        }
      );

    await expect(run()).rejects.toThrow('process died');
    const res = await run();
    expect(res.status).toBe('attested');
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  describe('resuming a submitted burn', () => {
    const params = (key: string) => ({
      amountStroops: 10_000_000n,
      destinationDomain: 6,
      mintRecipient: recipient,
      maxFee: 100n,
      idempotencyKey: key,
      sourceAccount,
      signer: async (xdr: string) => xdr,
    });
    const ctxFor = (rpc: SorobanTransport, store: InMemoryOutboundStore) => ({
      network: 'testnet' as const,
      networkPassphrase: Networks.TESTNET,
      rpc,
      attestationClient: makeAttestationClient(),
      outboundStore: store,
      emitter: createEventEmitter(),
      logger: createLogger('send-test', () => undefined),
      confirmMaxAttempts: 1,
    });

    it('a getTransaction error never clears a submitted burn', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-gettx-error');
      await expect(
        send(
          p,
          ctxFor({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'NOT_FOUND' }) }, store)
        )
      ).rejects.toThrow(BurnFailedError);
      const hash = (await store.get(p.idempotencyKey))?.burnTxHash;
      expect(hash).toMatch(/^[0-9a-f]{64}$/);

      await expect(
        send(
          p,
          ctxFor(
            {
              ...makeTransport(sendSpy),
              getTransaction: async () => {
                throw new Error('rpc down');
              },
            },
            store
          )
        )
      ).rejects.toThrow(BurnFailedError);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect((await store.get(p.idempotencyKey))?.burnTxHash).toBe(hash);
    });

    it('a pruned burn with a consumed sequence needs manual reconciliation', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-pruned');
      const notFound = async () => ({ status: 'NOT_FOUND' });
      await expect(
        send(p, ctxFor({ ...makeTransport(sendSpy), getTransaction: notFound }, store))
      ).rejects.toThrow(BurnFailedError);
      const rec = await store.get(p.idempotencyKey);
      // Account is at 100, so the burn used 101; the burn landing moves the account to 101.
      expect(rec?.burnSequence).toBe('101');

      await expect(
        send(
          p,
          ctxFor(
            { ...makeTransport(sendSpy), getTransaction: notFound, getAccountSequence: async () => '101' },
            store
          )
        )
      ).rejects.toThrow(/manual|reconcil|explorer/i);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect((await store.get(p.idempotencyKey))?.burnTxHash).toBe(rec?.burnTxHash);
    });

    it('rebuilds only when the account sequence proves the burn never applied', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-never-applied');
      await expect(
        send(
          p,
          ctxFor({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'NOT_FOUND' }) }, store)
        )
      ).rejects.toThrow(BurnFailedError);
      const oldSeq = BigInt((await store.get(p.idempotencyKey))?.burnSequence ?? '0');
      expect(oldSeq).toBe(101n);

      let polls = 0;
      const res = await send(
        p,
        ctxFor(
          {
            ...makeTransport(sendSpy),
            // First poll is the resume check; later polls confirm the rebuilt burn.
            getTransaction: async () => ({ status: polls++ === 0 ? 'NOT_FOUND' : 'SUCCESS' }),
          },
          store
        )
      );
      expect(res.status).toBe('attested');
      expect(sendSpy).toHaveBeenCalledTimes(2);
      const newSeq = (
        TransactionBuilder.fromXDR(sendSpy.mock.calls[1][0] as string, Networks.TESTNET) as Transaction
      ).sequence;
      expect(BigInt(newSeq)).toBeLessThanOrEqual(oldSeq);
    });

    it('a burn that lands during rebuild is not burned twice', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-lands-during-rebuild');
      const notFound = async () => ({ status: 'NOT_FOUND' });
      await expect(
        send(p, ctxFor({ ...makeTransport(sendSpy), getTransaction: notFound }, store))
      ).rejects.toThrow(BurnFailedError);
      const oldHash = (await store.get(p.idempotencyKey))?.burnTxHash;
      expect(oldHash).toMatch(/^[0-9a-f]{64}$/);

      // The resume check sees 100 (never applied); by the time the rebuild reads it, the old burn
      // has landed and the account is at 101.
      let reads = 0;
      await expect(
        send(
          p,
          ctxFor(
            {
              ...makeTransport(sendSpy),
              getTransaction: notFound,
              getAccountSequence: async () => (reads++ === 0 ? '100' : '101'),
            },
            store
          )
        )
      ).rejects.toThrow(BurnFailedError);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const rec = await store.get(p.idempotencyKey);
      expect([rec?.burnTxHash, ...(rec?.priorBurnHashes ?? [])]).toContain(oldHash);
    });

    it('the rebuilt first transaction reuses the old burn sequence', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-reuses-sequence');
      await expect(
        send(
          p,
          ctxFor({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'NOT_FOUND' }) }, store)
        )
      ).rejects.toThrow(BurnFailedError);
      const old = await store.get(p.idempotencyKey);
      expect(old?.burnSequence).toBe('101');

      let polls = 0;
      const res = await send(
        p,
        ctxFor(
          {
            ...makeTransport(sendSpy),
            getTransaction: async () => ({ status: polls++ === 0 ? 'NOT_FOUND' : 'SUCCESS' }),
          },
          store
        )
      );
      expect(res.status).toBe('attested');
      expect(sendSpy).toHaveBeenCalledTimes(2);
      const firstRebuilt = TransactionBuilder.fromXDR(
        sendSpy.mock.calls[1][0] as string,
        Networks.TESTNET
      ) as Transaction;
      expect(firstRebuilt.sequence).toBe(old?.burnSequence);
      expect((await store.get(p.idempotencyKey))?.priorBurnHashes).toContain(old?.burnTxHash);
    });

    it('pins the rebuilt approve to the old burn sequence, then burns on the next one', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-pinned-approve');
      await expect(
        send(
          p,
          ctxFor({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'NOT_FOUND' }) }, store)
        )
      ).rejects.toThrow(BurnFailedError);

      let account = 100;
      let polls = 0;
      const seqOf = (x: string) => Number((TransactionBuilder.fromXDR(x, Networks.TESTNET) as Transaction).sequence);
      const rpc: SorobanTransport = {
        ...makeTransport(sendSpy),
        simulateTransaction: async () => ({ result: { retval: nativeToScVal(0n, { type: 'i128' }) } }),
        getAccountSequence: async () => String(account),
        sendTransaction: async (signed) => {
          sendSpy(signed);
          account = seqOf(signed);
          return { status: 'PENDING', hash: hashOf(signed) };
        },
        getTransaction: async () => ({ status: polls++ === 0 ? 'NOT_FOUND' : 'SUCCESS' }),
      };
      const res = await send(p, ctxFor(rpc, store));
      expect(res.status).toBe('attested');
      expect(sendSpy).toHaveBeenCalledTimes(3);
      expect(seqOf(sendSpy.mock.calls[1][0] as string)).toBe(101);
      expect(seqOf(sendSpy.mock.calls[2][0] as string)).toBe(102);
      expect((await store.get(p.idempotencyKey))?.rebuildFromSequence).toBeUndefined();
    });

    it('a rejected pinned transaction keeps the pin so the next attempt pins again', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const p = params('idem-pin-kept');
      await expect(
        send(
          p,
          ctxFor({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'NOT_FOUND' }) }, store)
        )
      ).rejects.toThrow(BurnFailedError);

      let polls = 0;
      await expect(
        send(
          p,
          ctxFor(
            {
              ...makeTransport(sendSpy),
              getTransaction: async () => ({ status: polls++ === 0 ? 'NOT_FOUND' : 'SUCCESS' }),
              sendTransaction: async () => ({ status: 'ERROR' }),
            },
            store
          )
        )
      ).rejects.toThrow(BurnFailedError);
      const rec = await store.get(p.idempotencyKey);
      expect(rec?.burnTxHash).toBeUndefined();
      expect(rec?.rebuildFromSequence).toBe('101');

      const res = await send(p, ctxFor(makeTransport(sendSpy), store));
      expect(res.status).toBe('attested');
      expect((await store.get(p.idempotencyKey))?.rebuildFromSequence).toBeUndefined();
    });
  });

  it('rebuilds when the earlier burn FAILED on chain', async () => {
    const store = new InMemoryOutboundStore();
    const sendSpy = jest.fn();
    const ctx = (rpc: SorobanTransport) => ({
      network: 'testnet' as const,
      networkPassphrase: Networks.TESTNET,
      rpc,
      attestationClient: makeAttestationClient(),
      outboundStore: store,
      emitter: createEventEmitter(),
      logger: createLogger('send-test', () => undefined),
    });
    const params = {
      amountStroops: 10_000_000n,
      destinationDomain: 6,
      mintRecipient: recipient,
      maxFee: 100n,
      idempotencyKey: 'idem-failed-rebuild',
      sourceAccount,
      signer: async (xdr: string) => xdr,
    };
    await expect(
      send(params, ctx({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'FAILED' }) }))
    ).rejects.toThrow(BurnFailedError);
    const res = await send(params, ctx(makeTransport(sendSpy)));
    expect(res.status).toBe('attested');
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it('an unconfirmed burn is never rebuilt', async () => {
    const store = new InMemoryOutboundStore();
    const sendSpy = jest.fn();
    let txStatus = 'NOT_FOUND';
    const submitted = () => sendSpy.mock.calls.length > 0;
    const rpc: SorobanTransport = {
      ...makeTransport(sendSpy),
      // The submitted burn used sequence 101; the account has moved past it.
      getAccountSequence: async () => (txStatus === 'NOT_FOUND' && submitted() ? '101' : '100'),
      getTransaction: async () => ({ status: txStatus }),
    };
    const run = () =>
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-unconfirmed-resume',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc,
          attestationClient: makeAttestationClient(),
          outboundStore: store,
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
          confirmMaxAttempts: 3,
          confirmPollMs: 0,
        }
      );

    await expect(run()).rejects.toThrow(BurnFailedError);
    const pending = await store.get('idem-unconfirmed-resume');
    expect(pending?.status).toBe('pending');
    const hash = pending?.burnTxHash;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    await expect(run()).rejects.toThrow(BurnFailedError);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    txStatus = 'SUCCESS';
    const res = await run();
    expect(res.status).toBe('attested');
    expect(res.burnTxHash).toBe(hash);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('concurrent sends with one key burn once', async () => {
    const store = new InMemoryOutboundStore();
    const sendSpy = jest.fn();
    const run = () =>
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-concurrent',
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

    const results = await Promise.allSettled([run(), run()]);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(BurnFailedError);

    // The lock is released afterwards, so a later call resumes normally.
    const again = await run();
    expect(again.status).toBe('attested');
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses a store without lock', async () => {
    const rpcSpy = jest.fn();
    const signer = jest.fn(async (x: string) => x);
    const rpc = makeTransport(rpcSpy);
    const touched = jest.fn();
    const guarded = new Proxy(rpc, {
      get: (target, prop, receiver) => {
        touched(String(prop));
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const inner = new InMemoryOutboundStore();
    const lockless = { get: (k: string) => inner.get(k), put: (r: Parameters<typeof inner.put>[0]) => inner.put(r) };
    await expect(
      send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-nolock',
          sourceAccount,
          signer,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc: guarded,
          attestationClient: makeAttestationClient(),
          outboundStore: lockless as unknown as InMemoryOutboundStore,
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
        }
      )
    ).rejects.toBeInstanceOf(InvalidConfigError);
    expect(touched).not.toHaveBeenCalled();
    expect(rpcSpy).not.toHaveBeenCalled();
    expect(signer).not.toHaveBeenCalled();
  });

  describe('USDC approve step (O4)', () => {
    function callOf(envelopeXdr: string) {
      const c = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64')
        .v1()
        .tx()
        .operations()[0]
        ?.body()
        .invokeHostFunctionOp()
        .hostFunction()
        .invokeContract();
      return { name: c?.functionName().toString() ?? '', args: c?.args() ?? [] };
    }

    function transport(allowance: bigint | 'unreadable', submitted: string[]): SorobanTransport {
      return {
        ...makeTransport(),
        getLatestLedger: async () => 5000,
        simulateTransaction: async (x: string) =>
          callOf(x).name === 'allowance'
            ? allowance === 'unreadable'
              ? {}
              : { result: { retval: nativeToScVal(allowance, { type: 'i128' }) } }
            : {},
        sendTransaction: async (signed: string) => {
          submitted.push(callOf(signed).name);
          return { status: 'PENDING', hash: hashOf(signed) };
        },
      };
    }

    const runWith = (rpc: SorobanTransport, key: string) =>
      send(
        {
          amountStroops: 10_000_009n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: key,
          sourceAccount,
          signer: async (x) => x,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc,
          attestationClient: makeAttestationClient(),
          outboundStore: new InMemoryOutboundStore(),
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
        }
      );

    it('adds an approve step when allowance is short', async () => {
      const submitted: string[] = [];
      const approvals: { amount: bigint; spender: string; expiry: number }[] = [];
      const rpc = transport(0n, submitted);
      const inner = rpc.sendTransaction.bind(rpc);
      rpc.sendTransaction = async (signed) => {
        const c = callOf(signed);
        if (c.name === 'approve') {
          approvals.push({
            amount: scValToNative(at(c.args, 2)) as bigint,
            spender: scValToNative(at(c.args, 1)) as string,
            expiry: c.args[3]?.u32() ?? 0,
          });
        }
        return inner(signed);
      };
      const res = await runWith(rpc, 'idem-approve');
      expect(submitted).toEqual(['approve', 'deposit_for_burn']);
      expect(approvals).toHaveLength(1);
      expect(approvals[0]?.amount).toBe(10_000_000n);
      expect(approvals[0]?.spender).toBe(planSend({
        amountStroops: 10_000_009n, destinationDomain: 6, mintRecipient: recipient,
        maxFee: 100n, sourceAccount, network: 'testnet',
      }).tokenMessengerMinterV2);
      expect(approvals[0]?.expiry).toBe(6000);
      expect(res.status).toBe('attested');
    });

    it('submits no approve when allowance already covers the burn', async () => {
      const submitted: string[] = [];
      await runWith(transport(10_000_000n, submitted), 'idem-allowed');
      expect(submitted).toEqual(['deposit_for_burn']);
    });

    it('fails closed when the allowance cannot be read', async () => {
      const submitted: string[] = [];
      await expect(runWith(transport('unreadable', submitted), 'idem-unreadable')).rejects.toThrow(
        BurnFailedError
      );
      expect(submitted).toEqual([]);
    });

    it('requires getLatestLedger when an approve is needed', async () => {
      const submitted: string[] = [];
      const rpc = { ...transport(0n, submitted), getLatestLedger: undefined };
      await expect(runWith(rpc, 'idem-no-ledger')).rejects.toThrow(InvalidConfigError);
      expect(submitted).toEqual([]);
    });

    it('reads a base64 retval and rejects an allowance simulation error', async () => {
      const submitted: string[] = [];
      const b64 = nativeToScVal(10_000_000n, { type: 'i128' }).toXDR('base64');
      const ok = {
        ...transport(0n, submitted),
        simulateTransaction: async () => ({ result: { retval: b64 } }),
      };
      await runWith(ok, 'idem-b64');
      expect(submitted).toEqual(['deposit_for_burn']);

      const bad = { ...transport(0n, submitted), simulateTransaction: async () => ({ error: 'boom' }) };
      await expect(runWith(bad, 'idem-allow-err')).rejects.toThrow(BurnFailedError);
    });

    it.each([
      ['simulation error', { sim: { error: 'nope' } }],
      ['send rejected', { send: { status: 'ERROR' } }],
      ['approve tx FAILED', { tx: 'FAILED' }],
    ])('stops before burning when the approve fails (%s)', async (_name, opt: {
      sim?: unknown;
      send?: { status: string; hash?: string };
      tx?: string;
    }) => {
      const submitted: string[] = [];
      const base = transport(0n, submitted);
      const rpc: SorobanTransport = {
        ...base,
        simulateTransaction: async (x: string) =>
          callOf(x).name === 'approve' && opt.sim ? opt.sim : base.simulateTransaction(x),
        sendTransaction: async (signed: string) =>
          opt.send ?? base.sendTransaction(signed),
        getTransaction: async () => ({ status: opt.tx ?? 'SUCCESS' }),
      };
      await expect(runWith(rpc, `idem-approve-fail-${_name}`)).rejects.toThrow(BurnFailedError);
      expect(submitted).not.toContain('deposit_for_burn');
    });
  });

  it('a rejected submit (ERROR) lets the next attempt rebuild, and a throwing RPC on resume blocks it', async () => {
    const store = new InMemoryOutboundStore();
    const sendSpy = jest.fn();
    const params = {
      amountStroops: 10_000_000n,
      destinationDomain: 6,
      mintRecipient: recipient,
      maxFee: 100n,
      idempotencyKey: 'idem-rejected',
      sourceAccount,
      signer: async (x: string) => x,
    };
    const ctx = (rpc: SorobanTransport) => ({
      network: 'testnet' as const,
      networkPassphrase: Networks.TESTNET,
      rpc,
      attestationClient: makeAttestationClient(),
      outboundStore: store,
      confirmMaxAttempts: 1,
      emitter: createEventEmitter(),
      logger: createLogger('send-test', () => undefined),
    });
    await expect(
      send(params, ctx({ ...makeTransport(sendSpy), sendTransaction: async () => ({ status: 'ERROR' }) }))
    ).rejects.toThrow(BurnFailedError);
    expect((await store.get('idem-rejected'))?.burnTxHash).toBeUndefined();

    // Now a burn that is submitted but whose status RPC is down: resume must not rebuild.
    await expect(
      send(params, ctx({ ...makeTransport(sendSpy), getTransaction: async () => ({ status: 'NOT_FOUND' }), }))
    ).rejects.toThrow(BurnFailedError);
    await expect(
      send(
        params,
        ctx({
          ...makeTransport(sendSpy),
          getTransaction: async () => {
            throw new Error('rpc down');
          },
        })
      )
    ).rejects.toThrow(BurnFailedError);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  describe('signer output is bound to the assembled transaction', () => {
    const baseParams = {
      amountStroops: 10_000_000n,
      destinationDomain: 6,
      mintRecipient: recipient,
      maxFee: 100n,
      sourceAccount,
    };
    const ctxFor = (rpc: SorobanTransport, store: InMemoryOutboundStore) => ({
      network: 'testnet' as const,
      networkPassphrase: Networks.TESTNET,
      rpc,
      attestationClient: makeAttestationClient(),
      outboundStore: store,
      confirmMaxAttempts: 1,
      emitter: createEventEmitter(),
      logger: createLogger('send-test', () => undefined),
    });

    it('refuses a signed burn that differs from the assembled transaction', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const swapMemo = async (x: string): Promise<string> =>
        TransactionBuilder.cloneFrom(
          TransactionBuilder.fromXDR(x, Networks.TESTNET) as Transaction,
          { fee: '100000' }
        )
          .addMemo(Memo.text('tampered'))
          .build()
          .toXDR();
      await expect(
        send(
          { ...baseParams, idempotencyKey: 'idem-tamper', signer: swapMemo },
          ctxFor(makeTransport(sendSpy), store)
        )
      ).rejects.toThrow(BurnFailedError);
      expect(sendSpy).not.toHaveBeenCalled();
      expect((await store.get('idem-tamper'))?.burnTxHash).toBeUndefined();
    });

    it('refuses a fee-bump envelope from the signer', async () => {
      const store = new InMemoryOutboundStore();
      const sendSpy = jest.fn();
      const bump = async (x: string): Promise<string> =>
        TransactionBuilder.buildFeeBumpTransaction(
          Keypair.random(),
          '1000000',
          TransactionBuilder.fromXDR(x, Networks.TESTNET) as Transaction,
          Networks.TESTNET
        ).toXDR();
      await expect(
        send(
          { ...baseParams, idempotencyKey: 'idem-feebump', signer: bump },
          ctxFor(makeTransport(sendSpy), store)
        )
      ).rejects.toThrow(BurnFailedError);
      expect(sendSpy).not.toHaveBeenCalled();
      expect((await store.get('idem-feebump'))?.burnTxHash).toBeUndefined();
    });
  });

  describe('spec 4.4 params: quoted maxFee and metadata', () => {
    function burnCall(envelopeXdr: string) {
      const c = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64')
        .v1()
        .tx()
        .operations()[0]
        ?.body()
        .invokeHostFunctionOp()
        .hostFunction()
        .invokeContract();
      return { name: c?.functionName().toString() ?? '', args: c?.args() ?? [] };
    }
    const run = async (
      extra: Record<string, unknown>,
      key: string,
      ctxExtra: Record<string, unknown> = {}
    ) => {
      const submitted: string[] = [];
      const rpc: SorobanTransport = {
        ...makeTransport(),
        sendTransaction: async (signed: string) => {
          submitted.push(signed);
          return { status: 'PENDING', hash: hashOf(signed) };
        },
      };
      await send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          idempotencyKey: key,
          sourceAccount,
          signer: async (x: string) => x,
          ...extra,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc,
          attestationClient: makeAttestationClient(),
          outboundStore: new InMemoryOutboundStore(),
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
          ...ctxExtra,
        }
      );
      return submitted.map(burnCall);
    };

    it('sizes maxFee from the Iris quote when omitted', async () => {
      const urls: string[] = [];
      const fetchImpl = (async (url: string) => {
        urls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => [
            { finalityThreshold: 1000, minimumFee: 1 },
            { finalityThreshold: 2000, minimumFee: 1 },
          ],
        } as unknown as Response;
      }) as unknown as typeof fetch;
      const calls = await run({}, 'idem-quote', { fetchImpl });
      expect(urls).toEqual(['https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/27/6']);
      // 1 bp quote + 1 bp default buffer on 1_000_000 cctp = 200; the contract takes 7-dp (x10).
      expect(scValToNative(at(calls[0]?.args ?? [], 6))).toBe(2000n);
    });

    it('fails closed when the quote is unavailable and maxFee is omitted', async () => {
      const fetchImpl = (async () => ({ ok: false, status: 503 }) as unknown as Response) as unknown as typeof fetch;
      await expect(run({}, 'idem-noquote', { fetchImpl })).rejects.toThrow(FeeUnavailableError);
    });

    it('encodes metadata into hook data', async () => {
      const metadata = { memo: { type: 'text' as const, value: 'invoice-7' } };
      const calls = await run({ maxFee: 100n, metadata }, 'idem-meta');
      expect(calls[0]?.name).toBe('deposit_for_burn_with_hook');
      const hook = scValToNative(at(calls[0]?.args ?? [], 8)) as Buffer;
      expect(decodeHookData('0x' + Buffer.from(hook).toString('hex')).metadata).toEqual(metadata);
      const plain = await run({ maxFee: 100n }, 'idem-nometa');
      expect(plain[0]?.name).toBe('deposit_for_burn');
    });
  });

  it('checks burn confirmation every second at first and still waits 40s in total', async () => {
    jest.useFakeTimers();
    try {
      const start = Date.now();
      const polls: number[] = [];
      const result = send(
        {
          amountStroops: 10_000_000n,
          destinationDomain: 6,
          mintRecipient: recipient,
          maxFee: 100n,
          idempotencyKey: 'idem-schedule',
          sourceAccount,
          signer: async (xdr) => xdr,
        },
        {
          network: 'testnet',
          networkPassphrase: Networks.TESTNET,
          rpc: {
            ...makeTransport(),
            getTransaction: async () => {
              polls.push(Date.now() - start);
              return { status: 'NOT_FOUND' };
            },
          },
          attestationClient: makeAttestationClient(),
          outboundStore: new InMemoryOutboundStore(),
          emitter: createEventEmitter(),
          logger: createLogger('send-test', () => undefined),
        }
      ).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(120_000);
      expect(await result).toBeInstanceOf(BurnFailedError);
      expect(polls).toEqual([
        ...Array.from({ length: 11 }, (_, i) => i * 1000),
        ...Array.from({ length: 15 }, (_, i) => 12_000 + i * 2000),
      ]);
    } finally {
      jest.useRealTimers();
    }
  });
});
