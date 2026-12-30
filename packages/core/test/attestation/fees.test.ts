import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchTransferFee, fetchFastBurnAllowance } from '../../src/attestation/fees.js';
import { FeeUnavailableError, InvalidDomainError, FastTransferUnavailableError } from '../../src/errors/index.js';

/**
 * Live sandbox shape for GET /v2/burn/USDC/fees/6/27 (verified 2026-09-25).
 * `minimumFee` is fractional basis points — a ratio, never an amount.
 */
const TIERS = [
  { finalityThreshold: 1000, minimumFee: 1.3 },
  { finalityThreshold: 2000, minimumFee: 0 },
];

const stub = (async () => ({
  ok: true,
  status: 200,
  json: async () => TIERS,
})) as unknown as typeof fetch;

function stubOf(body: unknown, ok = true, status = 200): typeof fetch {
  return (async () => ({ ok, status, json: async () => body })) as unknown as typeof fetch;
}

function captureStub(sink: { url?: string }, body: unknown): typeof fetch {
  return (async (url: unknown) => {
    sink.url = String(url);
    return { ok: true, status: 200, json: async () => body };
  }) as unknown as typeof fetch;
}

describe('fetchTransferFee', () => {
  it('fetchTransferFee refuses a tier whose fee is null, empty or negative', async () => {
    for (const bad of [null, '', '  ', -1, '-1', true, []]) {
      for (const tier of [
        { finalityThreshold: 1000, minimumFee: bad },
        { finalityThreshold: bad, minimumFee: 1.3 },
      ]) {
        await expect(fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf([tier]), mode: 'fast' }))
          .rejects.toThrow(FeeUnavailableError);
      }
    }
    const strings = [{ finalityThreshold: '1000', minimumFee: '1.3' }];
    expect(await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(strings), mode: 'fast' }))
      .toEqual({ minimumFeeBps: 1.3, finalityThreshold: 1000 });
  });

  it('selects fast tier and returns bps for mode fast', async () => {
    expect(await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stub, mode: 'fast' }))
      .toEqual({ minimumFeeBps: 1.3, finalityThreshold: 1000 });
  });

  it('selects the higher (Standard) tier for mode standard', async () => {
    expect(await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stub, mode: 'standard' }))
      .toEqual({ minimumFeeBps: 0, finalityThreshold: 2000 });
  });

  it('reads the per-route Iris fee endpoint with both domains, no hardcoded table', async () => {
    const sink: { url?: string } = {};
    await fetchTransferFee(6, 27, { baseUrl: 'https://iris-api-sandbox.circle.com/', fetch: captureStub(sink, TIERS), mode: 'fast' });
    expect(sink.url).toBe('https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/6/27');
  });

  it('resolves the Iris base from CIRCLE_ATTESTATION_BASE_URL before the mainnet default, with global fetch', async () => {
    const originalFetch = globalThis.fetch;
    const originalEnv = process.env.CIRCLE_ATTESTATION_BASE_URL;
    try {
      // Env-first (mirrors AttestationClient): a missing env var must not silently
      // point testnet quotes at mainnet Iris.
      process.env.CIRCLE_ATTESTATION_BASE_URL = 'https://iris-api-sandbox.circle.com/';
      const envSink: { url?: string } = {};
      globalThis.fetch = captureStub(envSink, TIERS);
      const fee = await fetchTransferFee(6, 27, { mode: 'standard' });
      expect(fee).toEqual({ minimumFeeBps: 0, finalityThreshold: 2000 });
      expect(envSink.url).toBe('https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/6/27');

      // Only when the env var is absent does the public default apply.
      delete process.env.CIRCLE_ATTESTATION_BASE_URL;
      const defaultSink: { url?: string } = {};
      globalThis.fetch = captureStub(defaultSink, TIERS);
      await fetchTransferFee(6, 27, { mode: 'fast' });
      expect(defaultSink.url).toBe('https://iris-api.circle.com/v2/burn/USDC/fees/6/27');
    } finally {
      globalThis.fetch = originalFetch;
      if (originalEnv !== undefined) {
        process.env.CIRCLE_ATTESTATION_BASE_URL = originalEnv;
      } else {
        delete process.env.CIRCLE_ATTESTATION_BASE_URL;
      }
    }
  });

  it('coerces string-encoded threshold and fee from the JSON body', async () => {
    const body = [
      { finalityThreshold: '1000', minimumFee: '1.3' },
      { finalityThreshold: '2000', minimumFee: '0' },
    ];
    expect(await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(body), mode: 'fast' }))
      .toEqual({ minimumFeeBps: 1.3, finalityThreshold: 1000 });
  });

  it('picks the lowest eligible tier on the fast side when several qualify', async () => {
    const body = [
      { finalityThreshold: 1000, minimumFee: 1.3 },
      { finalityThreshold: 500, minimumFee: 0.25 },
    ];
    expect(await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(body), mode: 'fast' }))
      .toEqual({ minimumFeeBps: 0.25, finalityThreshold: 500 });
  });

  it('picks the highest eligible tier on the standard side when several qualify', async () => {
    const body = [
      { finalityThreshold: 2000, minimumFee: 0 },
      { finalityThreshold: 2500, minimumFee: 0.1 },
    ];
    expect(await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(body), mode: 'standard' }))
      .toEqual({ minimumFeeBps: 0.1, finalityThreshold: 2500 });
  });

  it('throws FeeUnavailableError on a 5xx response', async () => {
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf({}, false, 503), mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);
    expect(err).toMatchObject({ code: 'FEE_UNAVAILABLE', sourceDomain: 6, destDomain: 27 });
  });

  it('throws FeeUnavailableError when the route is missing (404)', async () => {
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf({ error: 'not found' }, false, 404), mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);
    expect((err as FeeUnavailableError).message).toMatch(/404/);
  });

  it('rejects unsupported domains before building the URL (§4)', async () => {
    const fetchSpy = jest.fn();
    const badSource = await fetchTransferFee(999, 27, { baseUrl: 'https://x', fetch: fetchSpy, mode: 'fast' })
      .catch((e: unknown) => e);
    expect(badSource).toBeInstanceOf(InvalidDomainError);
    expect(badSource).toMatchObject({ code: 'INVALID_DOMAIN', domainId: 999 });

    const badDest = await fetchTransferFee(6, 999, { baseUrl: 'https://x', fetch: fetchSpy, mode: 'fast' })
      .catch((e: unknown) => e);
    expect(badDest).toBeInstanceOf(InvalidDomainError);
    expect(badDest).toMatchObject({ code: 'INVALID_DOMAIN', domainId: 999 });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('wraps a network failure (rejecting fetch) in FeeUnavailableError', async () => {
    const dnsFailure = (async () => {
      throw new Error('getaddrinfo ENOTFOUND iris-api.circle.com');
    }) as unknown as typeof fetch;
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: dnsFailure, mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);
    expect((err as FeeUnavailableError).message).toMatch(/ENOTFOUND/);

    const nonErrorRejection = (async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately rejecting with a non-Error to cover that branch
      throw 'boom';
    }) as unknown as typeof fetch;
    const err2 = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: nonErrorRejection, mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(FeeUnavailableError);
    expect((err2 as FeeUnavailableError).message).toMatch(/boom/);
  });

  it('wraps an unparseable 200 body in FeeUnavailableError', async () => {
    const badJson = (async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    })) as unknown as typeof fetch;
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: badJson, mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);
    expect((err as FeeUnavailableError).message).toMatch(/JSON/);
  });

  it('throws FeeUnavailableError when the requested fast tier is absent', async () => {
    const standardOnly = [{ finalityThreshold: 2000, minimumFee: 0 }];
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(standardOnly), mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);
    expect((err as FeeUnavailableError).message).toMatch(/fast/i);
  });

  it('throws FeeUnavailableError when the requested standard tier is absent', async () => {
    const fastOnly = [{ finalityThreshold: 1000, minimumFee: 1.3 }];
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(fastOnly), mode: 'standard' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);
    expect((err as FeeUnavailableError).message).toMatch(/standard/i);
  });

  it('throws FeeUnavailableError when the body carries no usable tier rows', async () => {
    const err = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf({ error: 'unexpected shape' }), mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeeUnavailableError);

    const partialRows = [{ finalityThreshold: 1000 }, { minimumFee: '1.3' }];
    const err2 = await fetchTransferFee(6, 27, { baseUrl: 'https://x', fetch: stubOf(partialRows), mode: 'fast' })
      .catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(FeeUnavailableError);
  });
});

function loadRaw(name: string): string {
  const f = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'iris', `${name}.json`), 'utf8')) as { rawBody: string };
  return f.rawBody;
}
function textStub(raw: string, ok = true, status = 200, sink?: { url?: string }): typeof fetch {
  return (async (url: unknown) => {
    if (sink) sink.url = String(url);
    return { ok, status, text: async () => raw };
  }) as unknown as typeof fetch;
}

describe('fetchFastBurnAllowance', () => {
  it('parses the mainnet fixture into 6-decimal bigint', async () => {
    const r = await fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: textStub(loadRaw('fast-allowance-mainnet')) });
    expect(r.allowance).toBe(54665069103648n);
    expect(r.lastUpdated).toBe('2026-12-16T10:24:33.721Z');
  });
  it('parses the sandbox fixture', async () => {
    const r = await fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: textStub(loadRaw('fast-allowance-sandbox')) });
    expect(r.allowance).toBe(99999999748095580n);
  });
  it('truncates digits beyond 6 decimals', async () => {
    const r = await fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: textStub('{"allowance":1.1234567,"lastUpdated":"x"}') });
    expect(r.allowance).toBe(1123456n);
  });
  it('requests the allowance URL with trailing slashes stripped', async () => {
    const sink: { url?: string } = {};
    await fetchFastBurnAllowance({ baseUrl: 'https://x//', fetch: textStub('{"allowance":1,"lastUpdated":"x"}', true, 200, sink) });
    expect(sink.url).toBe('https://x/v2/fastBurn/USDC/allowance');
  });
  it.each([
    ['not JSON', 'nope'],
    ['missing', '{"lastUpdated":"x"}'],
    ['negative', '{"allowance":-1,"lastUpdated":"x"}'],
    ['exponent', '{"allowance":1e5,"lastUpdated":"x"}'],
    ['string', '{"allowance":"5","lastUpdated":"x"}'],
    ['missing lastUpdated', '{"allowance":5}'],
  ])('fails closed on %s', async (_n, raw) => {
    await expect(fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: textStub(raw) }))
      .rejects.toBeInstanceOf(FastTransferUnavailableError);
  });
  it('fails closed on HTTP 500 and network error', async () => {
    await expect(fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: textStub('{}', false, 500) }))
      .rejects.toBeInstanceOf(FastTransferUnavailableError);
    const boom = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
    await expect(fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: boom }))
      .rejects.toBeInstanceOf(FastTransferUnavailableError);
  });
  it('fails closed when the allowance literal sits in a body that is not valid JSON', async () => {
    await expect(fetchFastBurnAllowance({ baseUrl: 'https://x', fetch: textStub('{"allowance":5, oops') }))
      .rejects.toBeInstanceOf(FastTransferUnavailableError);
  });
  it('resolves the base URL from env, then the public default', async () => {
    const saved = process.env.CIRCLE_ATTESTATION_BASE_URL;
    try {
      const sink: { url?: string } = {};
      const ok = '{"allowance":1,"lastUpdated":"x"}';
      process.env.CIRCLE_ATTESTATION_BASE_URL = 'https://env/';
      await fetchFastBurnAllowance({ baseUrl: '', fetch: textStub(ok, true, 200, sink) });
      expect(sink.url).toBe('https://env/v2/fastBurn/USDC/allowance');
      process.env.CIRCLE_ATTESTATION_BASE_URL = '';
      const realFetch = globalThis.fetch;
      globalThis.fetch = textStub(ok, true, 200, sink);
      try { await fetchFastBurnAllowance(); } finally { globalThis.fetch = realFetch; }
      expect(sink.url).toBe('https://iris-api.circle.com/v2/fastBurn/USDC/allowance');
      await fetchFastBurnAllowance({ fetch: textStub(ok, true, 200, sink) });
      expect(sink.url).toBe('https://iris-api.circle.com/v2/fastBurn/USDC/allowance');
    } finally {
      if (saved === undefined) delete process.env.CIRCLE_ATTESTATION_BASE_URL;
      else process.env.CIRCLE_ATTESTATION_BASE_URL = saved;
    }
  });
});
