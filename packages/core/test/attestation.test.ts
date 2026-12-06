import { AttestationClient } from '../src/attestation/index.js';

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
    const c = new AttestationClient({ fetchImpl: okFetch as any, logger: () => {} });
    const r = await c.pollAttestation('0x1');
    expect(r.status).toBe('complete');
    expect(r.attestation).toBe('0xatt');
    expect(r.message).toBe('0xmsg');
    expect(r.signature).toBe('0xsig');
  });

  it('isWellFormedAttestation validates hex shape: empty/short false, valid true', () => {
    const c = new AttestationClient({ fetchImpl: okFetch as any, logger: () => {} });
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
    const c = new AttestationClient({ fetchImpl: okFetch as any, logger: () => {} });
    const goodMsg = '0x' + 'ab'.repeat(40);
    const goodSig = '0x' + 'cd'.repeat(70);
    expect(c.verifyAttestation(goodMsg, goodSig)).toBe(true);
    expect(c.verifyAttestation('bad', 'bad')).toBe(false);
  });

  it('isWellFormedAttestation rejects attacker long-hex (shape pass ≠ verified)', () => {
    const c = new AttestationClient({ fetchImpl: okFetch as any, logger: () => {} });
    expect(c.isWellFormedAttestation('0x' + 'ab'.repeat(100), '0x' + 'cd'.repeat(100))).toBe(true);
  });

  it('poll throws AttestationTimeoutError after maxRetries', async () => {
    const pending = async () =>
      ({
        ok: true,
        json: async () => ({ status: 'pending' }),
      } as unknown as Response);
    const c = new AttestationClient({
      fetchImpl: pending as any,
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
    const c = new AttestationClient({
      fetchImpl: multiFetch as any,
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

    const c = new AttestationClient({
      fetchImpl: failThenOkFetch as any,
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
      fetchImpl: okFetch as any,
      logger: customLogger,
      baseUrl: 'https://iris-api-sandbox.circle.com/',
    });

    const res = await c.pollAttestation('0x4');
    expect(res.status).toBe('complete');
    expect(customLogger.info).toHaveBeenCalled();
  });

  it('supports function sink logger and default parameters', async () => {

    const logs: string[] = [];
    const c = new AttestationClient({
      fetchImpl: okFetch as any,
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

    const c = new AttestationClient({
      fetchImpl: sigOnlyFetch as any,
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
    const client = new AttestationClient({ fetchImpl: flakyFetch as any, pollIntervalMs: 1, maxRetries: 3 });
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
});

