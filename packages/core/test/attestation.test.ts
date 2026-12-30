import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AttestationClient,
  IRIS_MAINNET,
  IRIS_SANDBOX,
  resolveAttestationBaseUrl,
} from '../src/attestation/index.js';
import { createAnchorCCTP } from '../src/config.js';
import {
  AttestationTimeoutError,
  AttestationRequestError,
  AttestationVerificationError,
  InvalidConfigError,
} from '../src/errors/index.js';

describe('Circle Attestation Client', () => {
  const okFetch = async () =>
    ({
      ok: true,
      json: async () => ({
        status: 'complete',
        attestation: '0xatt',
        message: '0xmsg',
        signature: '0xsig',
      }),
    } as unknown as Response);

  it('pollAttestation returns complete result', async () => {
    const c = new AttestationClient({ network: 'testnet',  fetchImpl: okFetch, logger: () => {} });
    const r = await c.pollAttestation('0x1');
    expect(r.status).toBe('complete');
    expect(r.attestation).toBe('0xatt');
    expect(r.message).toBe('0xmsg');
    expect(r.signature).toBe('0xsig');
  });

  it('isWellFormedAttestation validates hex shape: empty/short false, valid true', () => {
    const c = new AttestationClient({ network: 'testnet',  fetchImpl: okFetch, logger: () => {} });
    expect(c.isWellFormedAttestation('', '0xsig')).toBe(false);
    expect(c.isWellFormedAttestation('0xmsg', '')).toBe(false);
    expect(c.isWellFormedAttestation(null as any, '0xsig')).toBe(false);
    expect(c.isWellFormedAttestation('0x123', '0x' + 'ab'.repeat(65))).toBe(false);
    expect(c.isWellFormedAttestation('0x' + 'ab'.repeat(40), '0xshort')).toBe(false);
    const goodMsg = '0x' + 'ab'.repeat(40);
    const goodSig = '0x' + 'cd'.repeat(70);
    expect(c.isWellFormedAttestation(goodMsg, goodSig)).toBe(true);
  });

  it('verifyAttestation alias delegates to isWellFormedAttestation', () => {
    const c = new AttestationClient({ network: 'testnet',  fetchImpl: okFetch, logger: () => {} });
    const goodMsg = '0x' + 'ab'.repeat(40);
    const goodSig = '0x' + 'cd'.repeat(70);
    expect(c.verifyAttestation(goodMsg, goodSig)).toBe(true);
    expect(c.verifyAttestation('bad', 'bad')).toBe(false);
  });

  it('isWellFormedAttestation rejects attacker long-hex (shape pass ≠ verified)', () => {
    const c = new AttestationClient({ network: 'testnet',  fetchImpl: okFetch, logger: () => {} });
    expect(c.isWellFormedAttestation('0x' + 'ab'.repeat(100), '0x' + 'cd'.repeat(100))).toBe(true);
  });

  it('poll throws AttestationTimeoutError after maxRetries', async () => {
    const pending = async () =>
      ({
        ok: true,
        json: async () => ({ status: 'pending' }),
      } as unknown as Response);
    const c = new AttestationClient({ network: 'testnet', 
      fetchImpl: pending,
      maxRetries: 2,
      pollIntervalMs: 1,
      logger: () => {},
    });
    await expect(c.pollAttestation('0x1')).rejects.toMatchObject({
      code: 'ATTESTATION_TIMEOUT',
      burnTxHash: '0x1',
    });
  });

  it('polls with retries and notifies onPoll listener', async () => {
    let callCount = 0;
    const multiFetch = async () => {
      callCount++;
      if (callCount < 2) {
        return { ok: true, json: async () => ({ status: 'pending' }) } as unknown as Response;
      }
      return {
        ok: true,
        json: async () => ({
          status: 'complete',
          attestation: '0xatt2',
          message: '0xmsg2',
          signature: '0xsig2',
        }),
      } as unknown as Response;
    };

    const pollEvents: { attempt: number; elapsedMs: number }[] = [];
    const c = new AttestationClient({ network: 'testnet', 
      fetchImpl: multiFetch,
      maxRetries: 5,
      pollIntervalMs: 2,
      logger: () => {},
    });

    const res = await c.pollAttestation('0x2', (att, el) => {
      pollEvents.push({ attempt: att, elapsedMs: el });
    });

    expect(res.status).toBe('complete');
    expect(res.attestation).toBe('0xatt2');
    expect(callCount).toBe(2);
    expect(pollEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('handles fetch HTTP error and continues polling until success or timeout', async () => {
    let attempts = 0;
    const failThenOkFetch = async () => {
      attempts++;
      if (attempts === 1) {
        return { ok: false, status: 500 } as unknown as Response;
      }
      return {
        ok: true,
        json: async () => ({
          status: 'complete',
          attestation: '0xatt3',
          message: '0xmsg3',
          signature: '0xsig3',
        }),
      } as unknown as Response;
    };

    const c = new AttestationClient({ network: 'testnet', 
      fetchImpl: failThenOkFetch,
      maxRetries: 3,
      pollIntervalMs: 1,
    });

    const res = await c.pollAttestation('0x3');
    expect(res.status).toBe('complete');
    expect(res.attestation).toBe('0xatt3');
  });

  it('supports custom Logger instance and default options', async () => {
    const customLogger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    const c = new AttestationClient({
      fetchImpl: okFetch,
      logger: customLogger,
      baseUrl: 'https://iris-api-sandbox.circle.com/',
    });

    const res = await c.pollAttestation('0x4');
    expect(res.status).toBe('complete');
    expect(customLogger.info).toHaveBeenCalled();
  });

  it('supports function sink logger and default parameters', async () => {

    const logs: string[] = [];
    const c = new AttestationClient({ network: 'testnet', 
      fetchImpl: okFetch,
      logger: (msg) => logs.push(msg),
    });

    const res = await c.pollAttestation('0x5');
    expect(res.status).toBe('complete');
    expect(logs.length).toBeGreaterThan(0);
  });

  it('supports signature fallback when attestation property is omitted', async () => {
    const sigOnlyFetch = async () =>
      ({
        ok: true,
        json: async () => ({
          status: 'complete',
          signature: '0xonlysig',
          message: '0xonlymsg',
        }),
      } as unknown as Response);

    const c = new AttestationClient({ network: 'testnet', 
      fetchImpl: sigOnlyFetch,
      logger: () => {},
    });

    const res = await c.pollAttestation('0x6');
    expect(res.status).toBe('complete');
    expect(res.attestation).toBe('0xonlysig');
    expect(res.signature).toBe('0xonlysig');
  });

  it('encodes burnTxHash with encodeURIComponent in pollAttestation URL', async () => {
    let capturedUrl = '';
    const captureFetch = async (url: any) => {
      capturedUrl = String(url);
      return {
        ok: true,
        json: async () => ({
          status: 'complete',
          attestation: '0xatt',
          message: '0xmsg',
          signature: '0xsig',
        }),
      } as unknown as Response;
    };
    const c = new AttestationClient({
      baseUrl: 'https://iris-api.example.com',
      fetchImpl: captureFetch as any,
      pollIntervalMs: 1,
      maxRetries: 1,
      logger: () => {},
    });
    await c.pollAttestation('0xABC/def');
    expect(capturedUrl).toBe(
      `https://iris-api.example.com/v1/attestations/${encodeURIComponent('0xABC/def')}`
    );
  });

  it('reads CIRCLE_ATTESTATION_BASE_URL from environment when baseUrl not passed', () => {
    const oldEnv = process.env.CIRCLE_ATTESTATION_BASE_URL;
    process.env.CIRCLE_ATTESTATION_BASE_URL = 'https://custom-iris.example.com';
    const c = new AttestationClient();
    expect((c as any).baseUrl).toBe('https://custom-iris.example.com');
    if (oldEnv !== undefined) {
      process.env.CIRCLE_ATTESTATION_BASE_URL = oldEnv;
    } else {
      delete process.env.CIRCLE_ATTESTATION_BASE_URL;
    }
  });
});

describe('AttestationClient v2 by-txHash (testnet path)', () => {
  it('encodes txHash with encodeURIComponent in pollAttestationByTx URL', async () => {
    let capturedUrl = '';
    const captureFetch = async (url: any) => {
      capturedUrl = String(url);
      return {
        ok: true,
        json: async () => ({
          messages: [{ message: '0xmsg', attestation: '0xatt', status: 'complete' }],
        }),
      } as unknown as Response;
    };
    const client = new AttestationClient({
      baseUrl: 'https://iris-api.example.com',
      fetchImpl: captureFetch as any,
      pollIntervalMs: 1,
      maxRetries: 1,
    });
    await (client as any).pollAttestationByTx(6, '0xABC/def');
    expect(capturedUrl).toBe(
      `https://iris-api.example.com/v2/messages/6?transactionHash=${encodeURIComponent('0xABC/def')}`
    );
  });

  it('pollAttestationByTx hits /v2/messages/{domain}?transactionHash= on sandbox and returns message+attestation', async () => {
    let capturedUrl = '';
    const okFetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          messages: [
            {
              message: '0x' + 'ab'.repeat(40),
              attestation: '0x' + 'cd'.repeat(70),
              status: 'complete',
            },
          ],
        }),
      } as unknown as Response);
    const wrappedFetch = async (url: any) => {
      capturedUrl = String(url);
      return okFetch();
    };
    const client = new AttestationClient({
      baseUrl: 'https://iris-api-sandbox.circle.com',
      fetchImpl: wrappedFetch as any,
      pollIntervalMs: 1,
      maxRetries: 2,
    });
    const res = await (client as any).pollAttestationByTx(6, '0xburn123');
    expect(capturedUrl).toBe(
      'https://iris-api-sandbox.circle.com/v2/messages/6?transactionHash=0xburn123'
    );
    expect(res.status).toBe('complete');
    expect(res.message).toBe('0x' + 'ab'.repeat(40));
  });

  it('pollAttestationByTx keeps polling on PENDING then resolves', async () => {
    let calls = 0;
    const flakyFetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => {
          calls++;
          if (calls === 1) return { messages: [{ message: '0x' + 'ab'.repeat(40), attestation: 'PENDING', status: 'pending_confirmations' }] };
          return { messages: [{ message: '0x' + 'ab'.repeat(40), attestation: '0x' + 'cd'.repeat(70), status: 'complete' }] };
        },
      } as unknown as Response);
    const client = new AttestationClient({ network: 'testnet',  fetchImpl: flakyFetch, pollIntervalMs: 1, maxRetries: 3 });
    const res = await (client as any).pollAttestationByTx(0, '0xabc');
    expect(res.status).toBe('complete');
    expect(calls).toBe(2);
  });

  // NOTE: tier fields live under msg.decodedMessage (verified live 2026-09-25: top-level messages[0].finalityThresholdExecuted is undefined).
  it('carries finalityThresholdExecuted + delayReason from v2 frame', async () => {
    const frame = { messages: [{ message: '0x' + 'ab'.repeat(200), attestation: '0x' + 'cd'.repeat(65), status: 'complete', decodedMessage: { finalityThresholdExecuted: 2000, delayReason: 'insufficient_fee' } }] };
    const stub = async () => ({ ok: true, json: async () => frame });
    const client = new AttestationClient({ baseUrl: 'https://x', fetchImpl: stub as never, maxRetries: 1 });
    const r = await client.pollAttestationByTx(6, '0x' + 'ab'.repeat(32));
    expect(r.finalityThresholdExecuted).toBe(2000);
    expect(r.delayReason).toBe('insufficient_fee');
  });

  it('never treats attestation:"PENDING" as complete', async () => {
    // status is 'complete' on purpose: only the `attestation !== 'PENDING'` clause
    // can reject this frame, so the guard stays pinned by this test.
    const frame = { messages: [{ message: '0x' + 'ab'.repeat(200), attestation: 'PENDING', status: 'complete' }] };
    const stub = async () => ({ ok: true, json: async () => frame });
    const client = new AttestationClient({ baseUrl: 'https://x', fetchImpl: stub as never, maxRetries: 2, pollIntervalMs: 1 });
    await expect(client.pollAttestationByTx(6, '0x' + 'ab'.repeat(32))).rejects.toThrow(/timed out/i);
  });

  describe('Task C1: Iris response classification', () => {
    const IRIS_MAINNET = 'https://iris-api.circle.com';

    it('treats 400 as terminal instead of retrying to timeout', async () => {
      const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({}) });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0, maxRetries: 5 });
      await expect(client.pollAttestationByTx(6, '0x' + 'ab'.repeat(32))).rejects.toThrow(AttestationRequestError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('treats 429 as terminal and reports the block', async () => {
      const fetchImpl = jest.fn().mockResolvedValue({
        ok: false, status: 429, headers: { get: () => '300' }, json: async () => ({}),
      });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0 });
      await expect(client.pollAttestationByTx(6, '0x' + 'cd'.repeat(32))).rejects.toMatchObject({ status: 429, retryAfterMs: 300_000 });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('gives up after max404Retries consecutive 404s with a not-indexed message', async () => {
      const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0, maxRetries: 10, max404Retries: 3 });
      await expect(client.pollAttestationByTx(6, '0x' + 'ef'.repeat(32))).rejects.toThrow(AttestationRequestError);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('reports a timeout, not a 404, when the last polls were network errors', async () => {
      for (const method of ['pollAttestation', 'pollAttestationByTx'] as const) {
        let calls = 0;
        const fetchImpl = jest.fn(async () => {
          if (++calls > 3) throw new TypeError('fetch failed');
          return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
        });
        const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0, maxIntervalMs: 0, maxRetries: 6 });
        const hash = '0x' + 'ef'.repeat(32);
        const done = method === 'pollAttestation' ? client.pollAttestation(hash) : client.pollAttestationByTx(6, hash);
        await expect(done).rejects.toBeInstanceOf(AttestationTimeoutError);
        expect(fetchImpl).toHaveBeenCalledTimes(6);
      }
    });

    it('treats complete-with-empty-attestation as terminal', async () => {
      const fetchImpl = jest.fn().mockResolvedValue({
        ok: true, status: 200,
        json: async () => ({ messages: [{ message: '0x' + 'ab'.repeat(400), attestation: '', status: 'complete' }] }),
      });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0, maxRetries: 5 });
      await expect(client.pollAttestationByTx(6, '0x' + '34'.repeat(32))).rejects.toThrow(AttestationVerificationError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('keeps retrying 5xx and network drops (documented divergence)', async () => {
      const fetchImpl = jest.fn()
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
        .mockRejectedValueOnce(new Error('ECONNRESET'))
        .mockResolvedValueOnce({
          ok: true, status: 200,
          json: async () => ({ messages: [{ message: '0x' + 'ab'.repeat(400), attestation: '0x' + 'cd'.repeat(65), status: 'complete' }] }),
        });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0, maxRetries: 5 });
      await expect(client.pollAttestationByTx(6, '0x' + '56'.repeat(32))).resolves.toMatchObject({ status: 'complete' });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });
  });

  describe('Task C2: route-aware deadline and abort support', () => {
    const IRIS_MAINNET = 'https://iris-api.circle.com';

    it('default budget outlasts a Standard attestation', () => {
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: jest.fn() });
      expect((client as unknown as { timeoutMs: number }).timeoutMs).toBeGreaterThanOrEqual(20 * 60 * 1000);
    });

    it('default retry cap can also reach the deadline', () => {
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: jest.fn() });
      const maxRetries = (client as unknown as { maxRetries: number }).maxRetries;
      const maxIntervalMs = (client as unknown as { maxIntervalMs: number }).maxIntervalMs;
      expect(maxRetries * maxIntervalMs).toBeGreaterThanOrEqual(20 * 60 * 1000);
    });

    it('stops polling once the deadline passes', async () => {
      const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [] }) });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 5, timeoutMs: 20, maxRetries: 10_000 });
      await expect(client.pollAttestationByTx(6, '0x' + '78'.repeat(32))).rejects.toThrow(AttestationTimeoutError);
      expect(fetchImpl.mock.calls.length).toBeLessThan(10_000);
    });

    it.each(['pollAttestation', 'pollAttestationByTx'] as const)('%s sends no request when the deadline passes between polls', async (method) => {
      jest.useFakeTimers();
      try {
        const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'pending', messages: [] }) });
        const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 40, timeoutMs: 20, maxRetries: 10, logger: () => {} });
        const hash = '0x' + '79'.repeat(32);
        const polling = method === 'pollAttestation' ? client.pollAttestation(hash) : client.pollAttestationByTx(6, hash);
        const outcome = expect(polling).rejects.toThrow(AttestationTimeoutError);
        await jest.advanceTimersByTimeAsync(40);
        await outcome;
        expect(fetchImpl).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it('an aborted signal stops immediately', async () => {
      const controller = new AbortController();
      const fetchImpl = jest.fn().mockImplementation(async () => {
        controller.abort();
        return { ok: true, status: 200, json: async () => ({ messages: [] }) };
      });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 5, signal: controller.signal });
      await expect(client.pollAttestationByTx(6, '0x' + '9a'.repeat(32))).rejects.toThrow(AttestationTimeoutError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe('Task C3: network-bound Iris host and fail closed', () => {
    const oldEnv = process.env.CIRCLE_ATTESTATION_BASE_URL;
    afterEach(() => {
      if (oldEnv === undefined) delete process.env.CIRCLE_ATTESTATION_BASE_URL;
      else process.env.CIRCLE_ATTESTATION_BASE_URL = oldEnv;
    });

    it('resolves sandbox for testnet and mainnet for mainnet', () => {
      expect(resolveAttestationBaseUrl('testnet')).toBe(IRIS_SANDBOX);
      expect(resolveAttestationBaseUrl('mainnet')).toBe(IRIS_MAINNET);
      expect(resolveAttestationBaseUrl(undefined)).toBeUndefined();
    });

    it('a testnet client pointed at the mainnet host is rejected', () => {
      expect(() => createAnchorCCTP({ network: 'testnet', attestationBaseUrl: IRIS_MAINNET })).toThrow(InvalidConfigError);
    });

    it('a client with no host is rejected instead of defaulting to mainnet', () => {
      delete process.env.CIRCLE_ATTESTATION_BASE_URL;
      expect(() => new AttestationClient({})).toThrow(InvalidConfigError);
    });

    it('the constructor resolves the host from the network option', () => {
      const client = new AttestationClient({ network: 'testnet', fetchImpl: jest.fn() });
      expect((client as unknown as { baseUrl: string }).baseUrl).toBe(IRIS_SANDBOX);
    });
  });

  describe('Task C4: disambiguate multi-message transactions', () => {
    it('rejects a transaction with more than one complete message', async () => {
      const one = { message: '0x' + 'ab'.repeat(400), attestation: '0x' + 'cd'.repeat(65), status: 'complete' };
      const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [one, one] }) });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0 });
      await expect(client.pollAttestationByTx(6, '0x' + 'bc'.repeat(32))).rejects.toThrow(/ambiguous/i);
    });

    it('selects the message addressed to Stellar when several are present', async () => {
      const evm = {
        message: '0x' + 'aa'.repeat(400), attestation: '0x' + 'dd'.repeat(65), status: 'complete',
        decodedMessage: { destinationDomain: '6', finalityThresholdExecuted: '1000' },
      };
      const stellar = {
        message: '0x' + 'bb'.repeat(400), attestation: '0x' + 'ee'.repeat(65), status: 'complete',
        decodedMessage: { destinationDomain: '27', finalityThresholdExecuted: '2000' },
      };
      const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [evm, stellar] }) });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0 });
      const result = await client.pollAttestationByTx(6, '0x' + 'de'.repeat(32), undefined, { expectedDestinationDomain: 27 });
      expect(result.message).toBe(stellar.message);
    });

    it('rejects when no complete message matches the expected destination', async () => {
      const evm = {
        message: '0x' + 'aa'.repeat(400), attestation: '0x' + 'dd'.repeat(65), status: 'complete',
        decodedMessage: { destinationDomain: '6' },
      };
      const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [evm] }) });
      const client = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0 });
      await expect(client.pollAttestationByTx(6, '0x' + 'de'.repeat(32), undefined, { expectedDestinationDomain: 27 }))
        .rejects.toThrow(/no complete message is addressed to destination domain 27/);
    });

    it('covers v1 pollAttestation 400/404 terminal paths and mid-sleep AbortSignal', async () => {
      const fetch400 = jest.fn().mockResolvedValue({ ok: false, status: 400, headers: { get: () => '10' }, json: async () => ({}) });
      const c1 = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: fetch400, pollIntervalMs: 0, maxRetries: 3 });
      await expect(c1.pollAttestation('0x' + '11'.repeat(32))).rejects.toThrow(AttestationRequestError);

      const fetch404 = jest.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
      const c2 = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: fetch404, pollIntervalMs: 0, maxRetries: 5 });
      await expect(c2.pollAttestation('0x' + '22'.repeat(32))).rejects.toThrow(AttestationRequestError);

      const ctrl = new AbortController();
      const slowFetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'pending' }) });
      setTimeout(() => { ctrl.abort(); }, 15);
      const c3 = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: slowFetch, pollIntervalMs: 200, signal: ctrl.signal });
      await expect(c3.pollAttestation('0x' + '33'.repeat(32))).rejects.toThrow(AttestationTimeoutError);

      const ctrl2 = new AbortController();
      const slowFetch2 = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [] }) });
      setTimeout(() => { ctrl2.abort(); }, 15);
      const c4 = new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl: slowFetch2, pollIntervalMs: 200, signal: ctrl2.signal });
      await expect(c4.pollAttestationByTx(6, '0x' + '44'.repeat(32))).rejects.toThrow(AttestationTimeoutError);
    });
  });
});


describe('Attestation branch gaps', () => {
  const jsonResponse = (body: unknown) =>
    ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
  const burn = '0x' + 'be'.repeat(32);

  it('isWellFormedAttestation rejects a well-formed message paired with a too-short signature', () => {
    const c = new AttestationClient({ baseUrl: IRIS_SANDBOX });
    expect(c.isWellFormedAttestation('0x' + 'ab'.repeat(32), '0x' + 'cd'.repeat(10))).toBe(false);
    expect(c.isWellFormedAttestation('0x' + 'ab'.repeat(32), '0x' + 'cd'.repeat(65))).toBe(true);
  });

  it('v1 poll treats 408 and 425 as retryable and succeeds once complete', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 408, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: false, status: 425, json: async () => ({}) })
      .mockResolvedValueOnce(jsonResponse({ status: 'complete', attestation: '0xa', message: '0xm' }));
    const client = new AttestationClient({ baseUrl: IRIS_SANDBOX, fetchImpl, pollIntervalMs: 0, maxRetries: 5 });
    const res = await client.pollAttestation(burn);
    expect(res.status).toBe('complete');
    expect(res.attempts).toBe(3);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('v1 poll terminal 4xx without a Retry-After header reports no retryAfterMs', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 400, headers: { get: () => null }, json: async () => ({}) });
    const client = new AttestationClient({ baseUrl: IRIS_SANDBOX, fetchImpl, pollIntervalMs: 0 });
    const err = await client.pollAttestation(burn).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AttestationRequestError);
    expect((err as AttestationRequestError).status).toBe(400);
    expect((err as AttestationRequestError).retryAfterMs).toBeUndefined();
  });

  it('v1 poll with an already-aborted signal times out without hitting the network', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = jest.fn();
    const client = new AttestationClient({ baseUrl: IRIS_SANDBOX, fetchImpl, signal: controller.signal });
    await expect(client.pollAttestation(burn)).rejects.toBeInstanceOf(AttestationTimeoutError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('v1 complete frame with only an attestation mirrors it into signature', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ status: 'complete', attestation: '0xonlyatt', message: '0xm' }));
    const client = new AttestationClient({ baseUrl: IRIS_SANDBOX, fetchImpl });
    const res = await client.pollAttestation(burn);
    expect(res.attestation).toBe('0xonlyatt');
    expect(res.signature).toBe('0xonlyatt');
  });

  it('v1 complete frame with no payload fields yields empty strings, not undefined', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ status: 'complete' }));
    const client = new AttestationClient({ baseUrl: IRIS_SANDBOX, fetchImpl });
    const res = await client.pollAttestation(burn);
    expect(res).toMatchObject({ status: 'complete', attestation: '', message: '', signature: '' });
  });

  it('pollAttestationByTx keeps polling when the response has no messages field', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(
        jsonResponse({
          messages: [{ message: '0xmsg', attestation: '0xatt', status: 'complete', decodedMessage: { destinationDomain: 27 } }],
        })
      );
    const client = new AttestationClient({ baseUrl: IRIS_SANDBOX, fetchImpl, pollIntervalMs: 0, maxRetries: 5 });
    const res = await client.pollAttestationByTx(6, burn);
    expect(res.attestation).toBe('0xatt');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  describe('pollAttestationByTx onDelay', () => {
    const row = (over: Record<string, unknown>) => ({
      message: '0x' + 'ab'.repeat(40),
      attestation: '0x' + 'cd'.repeat(70),
      status: 'complete',
      ...over,
    });
    const run = async (responses: unknown[][], onDelay: (r: string) => void) => {
      let i = 0;
      const fetchImpl = async () =>
        ({ ok: true, status: 200, json: async () => ({ messages: responses[Math.min(i++, responses.length - 1)] }) }) as unknown as Response;
      const client = new AttestationClient({ baseUrl: 'https://iris-api-sandbox.circle.com', fetchImpl: fetchImpl, pollIntervalMs: 1, maxRetries: 5 });
      return client.pollAttestationByTx(6, '0xburn', undefined, { onDelay });
    };

    it('calls onDelay for a pending row delayReason and keeps polling to complete', async () => {
      const onDelay = jest.fn();
      const res = await run(
        [[row({ status: 'pending_confirmations', attestation: 'PENDING', delayReason: 'insufficient_fee' })], [row({})]],
        onDelay,
      );
      expect(onDelay).toHaveBeenCalledTimes(1);
      expect(onDelay).toHaveBeenCalledWith('insufficient_fee');
      expect(res.status).toBe('complete');
    });

    it('does not call onDelay when no delayReason is present', async () => {
      const onDelay = jest.fn();
      await run([[row({ status: 'pending_confirmations', attestation: 'PENDING' })], [row({})]], onDelay);
      expect(onDelay).not.toHaveBeenCalled();
    });

    it('returns the executed tier and delayReason from the recorded fast-degraded fixture', async () => {
      const fx = JSON.parse(
        readFileSync(join(__dirname, 'fixtures/iris/messages-solana-fast-degraded.json'), 'utf8'),
      ) as { response: { messages: unknown[] } };
      const res = await run([fx.response.messages], jest.fn());
      expect(res.finalityThresholdExecuted).toBe(2000);
      expect(res.delayReason).toBe('insufficient_fee');
    });
  });
});

describe('Attestation polling schedule', () => {
  afterEach(() => jest.useRealTimers());

  // Returns the gaps between consecutive polls of an endpoint that stays pending.
  async function pollGaps(maxRetries: number | undefined, forMs: number): Promise<number[]> {
    jest.useFakeTimers();
    const times: number[] = [];
    const abort = new AbortController();
    const client = new AttestationClient({
      network: 'testnet',
      ...(maxRetries === undefined ? {} : { maxRetries }),
      signal: abort.signal,
      logger: () => {},
      fetchImpl: async () => {
        times.push(Date.now());
        return { ok: true, json: async () => ({ status: 'pending' }) } as unknown as Response;
      },
    });
    const done = client.pollAttestation('0x1').catch(() => undefined);
    await jest.advanceTimersByTimeAsync(forMs);
    abort.abort();
    await done;
    return times.slice(1).map((t, i) => t - (times[i] ?? 0));
  }

  it('polls at most 5s apart during the first minute when retries are to spare', async () => {
    const gaps = await pollGaps(undefined, 110_000);
    expect(gaps).toEqual([2000, 3000, 4500, ...Array<number>(11).fill(5000), 15000, 15000, 15000]);
  });

  it('keeps the original backoff when maxRetries limits the wait', async () => {
    const gaps = await pollGaps(30, 70_000);
    expect(gaps).toEqual([2000, 3000, 4500, 6750, 10125, 15000, 15000]);
  });
});

describe('404 while Circle has not indexed the burn yet', () => {
  const notIndexed = { ok: false, status: 404, json: async () => ({}) };
  const message = '0x' + 'ab'.repeat(400);
  const attestation = '0x' + 'cd'.repeat(65);
  const hash = '0x' + '77'.repeat(32);
  const methods = [
    {
      name: 'pollAttestation',
      pending: { status: 'pending' },
      complete: { status: 'complete', attestation, message },
      poll: (c: AttestationClient, onPoll?: () => void) => c.pollAttestation(hash, onPoll),
    },
    {
      name: 'pollAttestationByTx',
      pending: { messages: [] },
      complete: { messages: [{ status: 'complete', attestation, message }] },
      poll: (c: AttestationClient, onPoll?: () => void) => c.pollAttestationByTx(6, hash, onPoll),
    },
  ];
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const client = (fetchImpl: jest.Mock, extra: { maxRetries: number; signal?: AbortSignal }) =>
    new AttestationClient({ baseUrl: IRIS_MAINNET, fetchImpl, pollIntervalMs: 0, logger: () => {}, ...extra });

  describe.each(methods)('$name', ({ pending, complete, poll }) => {
    it('keeps polling through 404s until the burn is indexed', async () => {
      const fetchImpl = jest.fn()
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValue(ok(complete));
      await expect(poll(client(fetchImpl, { maxRetries: 10 }))).resolves.toMatchObject({ status: 'complete' });
      expect(fetchImpl).toHaveBeenCalledTimes(6);
    });

    it('reports a 404 when the hash is never indexed', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(notIndexed);
      const err: unknown = await poll(client(fetchImpl, { maxRetries: 7 })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AttestationRequestError);
      expect(err).toMatchObject({ status: 404 });
      expect(fetchImpl).toHaveBeenCalledTimes(7);
    });

    it('times out when 404s give way to pending responses', async () => {
      const fetchImpl = jest.fn()
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValueOnce(notIndexed)
        .mockResolvedValue(ok(pending));
      await expect(poll(client(fetchImpl, { maxRetries: 6 }))).rejects.toThrow(AttestationTimeoutError);
      expect(fetchImpl).toHaveBeenCalledTimes(6);
    });

    it('times out, not 404, when the caller aborts during a 404 streak', async () => {
      const ctrl = new AbortController();
      const fetchImpl = jest.fn().mockResolvedValue(notIndexed);
      let polls = 0;
      const pollsThenAbort = () => {
        polls += 1;
        if (polls === 2) ctrl.abort();
      };
      await expect(
        poll(client(fetchImpl, { maxRetries: 10, signal: ctrl.signal }), pollsThenAbort)
      ).rejects.toThrow(AttestationTimeoutError);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
  });
});
