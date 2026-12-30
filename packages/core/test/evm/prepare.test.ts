import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareBurn, BurnError, FeeUnavailableError, FastTransferUnavailableError } from '../../src/index.js';

const FWD = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
const DEST = 'GCX2EQXSPCHMBSEGYZRVTZWOIDRXWRWYEFRTCNVOZPYXE4QEFPKNUF3V';
const MAINNET_FWD = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
const base = { amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD };

/** Live sandbox shape for GET /v2/burn/USDC/fees/6/27 (see test/attestation/fees.test.ts). */
const TIERS = [
  { finalityThreshold: 1000, minimumFee: 1.3 },
  { finalityThreshold: 2000, minimumFee: 0 },
];
const ALLOWANCE = (JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'iris', 'fast-allowance-sandbox.json'), 'utf8')
) as { rawBody: string }).rawBody;

/** Fake Iris: serves the fee route and the allowance route, records every URL. */
function iris(opts: { tiers?: unknown; allowance?: string; feeStatus?: number; allowanceStatus?: number } = {}) {
  const urls: string[] = [];
  const fetch = (async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    const isAllowance = url.endsWith('/v2/fastBurn/USDC/allowance');
    const status = (isAllowance ? opts.allowanceStatus : opts.feeStatus) ?? 200;
    return {
      ok: status === 200,
      status,
      json: async () => opts.tiers ?? TIERS,
      text: async () => opts.allowance ?? ALLOWANCE,
    };
  }) as unknown as typeof globalThis.fetch;
  return { fetch, urls };
}

describe('prepareBurn', () => {
  test("prepareBurn sizes maxFee from Circle's Fast quote", async () => {
    const { fetch, urls } = iris();
    const plan = await prepareBurn({ ...base, chainId: 8453, network: 'mainnet', forwarderContractId: MAINNET_FWD, fetch });
    expect(plan.maxFee).toBe(230n);
    expect(plan.minFinalityThreshold).toBe(1000);
    expect(urls).toContain('https://iris-api.circle.com/v2/burn/USDC/fees/6/27');
  });

  test('prepareBurn uses the sandbox Iris host on testnet', async () => {
    const { fetch, urls } = iris();
    await prepareBurn({ ...base, chainId: 84532, fetch });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith('https://iris-api-sandbox.circle.com/'))).toBe(true);
  });

  test("prepareBurn refuses a Fast burn above Circle's remaining allowance", async () => {
    const { fetch, urls } = iris({ allowance: '{"allowance":0.5,"lastUpdated":"2026-12-16T10:24:31.998Z"}' });
    await expect(prepareBurn({ ...base, chainId: 84532, fetch })).rejects.toBeInstanceOf(FastTransferUnavailableError);
    expect(urls).toContain('https://iris-api-sandbox.circle.com/v2/fastBurn/USDC/allowance');
  });

  test("prepareBurn refuses a maxFee below Circle's quote", async () => {
    const params = { ...base, chainId: 8453, network: 'mainnet' as const, forwarderContractId: MAINNET_FWD, fetch: iris().fetch };
    const err = await prepareBurn({ ...params, maxFee: 100n }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BurnError);
    expect(err).toMatchObject({ code: 'INVALID_BURN_AMOUNT' });
    expect((err as Error).message).toMatch(/downgrade.*Standard.*130/);
    await expect(prepareBurn({ ...params, maxFee: 130n })).resolves.toMatchObject({ maxFee: 130n });
    const standardFee = [{ finalityThreshold: 2000, minimumFee: 1 }];
    await expect(prepareBurn({ ...params, fetch: iris({ tiers: standardFee }).fetch, transferMode: 'standard', maxFee: 99n }))
      .rejects.toThrow(/at least 100/);
  });

  test('prepareBurn plans Standard without reading the allowance for a source without Fast', async () => {
    const { fetch, urls } = iris();
    const plan = await prepareBurn({ ...base, chainId: 43114, network: 'mainnet', forwarderContractId: MAINNET_FWD, fetch });
    expect(plan.minFinalityThreshold).toBe(2000);
    expect(urls).toEqual(['https://iris-api.circle.com/v2/burn/USDC/fees/1/27']);
  });

  test('prepareBurn fails closed when the fee or the allowance cannot be read', async () => {
    const attempt = (opts: Parameters<typeof iris>[0]) => prepareBurn({ ...base, chainId: 84532, fetch: iris(opts).fetch });
    await expect(attempt({ feeStatus: 503 })).rejects.toBeInstanceOf(FeeUnavailableError);
    await expect(attempt({ allowanceStatus: 500 })).rejects.toBeInstanceOf(FastTransferUnavailableError);
    const err = await attempt({ feeStatus: 503, allowanceStatus: 500 }).catch((e: unknown) => e);
    expect(err instanceof FeeUnavailableError || err instanceof FastTransferUnavailableError).toBe(true);
  });

  test('prepareBurn makes no request for a burn planBurn would refuse', async () => {
    const { fetch, urls } = iris();
    const good = { ...base, chainId: 84532, fetch };
    const refused = [
      { ...good, amount: 0n },
      { ...good, amount: 1n },
      { ...good, stellarDestination: 'nope' },
      { ...good, forwarderContractId: 'nope' },
      { ...good, burnToken: '0x123' as const },
      { ...good, chainId: 8453 },
      { ...good, sourceChainDomain: 1 },
      { ...good, chainId: 999999 },
      { ...good, transferMode: 'turbo' as never },
      { ...good, maxFee: -1n },
      { ...good, maxFee: 1_000_000n },
    ];
    for (const params of refused) {
      await expect(prepareBurn(params)).rejects.toThrow();
    }
    expect(urls).toEqual([]);
    await expect(prepareBurn({ ...good, chainId: 999999 })).rejects.toThrow(/sourceChainDomain/);
    await expect(prepareBurn({ ...good, amount: 1n })).rejects.toMatchObject({ code: 'INVALID_BURN_AMOUNT' });
    // A 1-subunit Standard burn has no fee to leave room for, and stays valid.
    await expect(prepareBurn({ ...good, amount: 1n, transferMode: 'standard' })).resolves.toMatchObject({ maxFee: 0n });
  });

  test("prepareBurn refuses the other network's forwarder without any request", async () => {
    const { fetch, urls } = iris();
    const refused = [
      { ...base, chainId: 8453, network: 'mainnet' as const, fetch },
      { ...base, chainId: 84532, forwarderContractId: MAINNET_FWD, fetch },
    ];
    for (const params of refused) {
      await expect(prepareBurn(params)).rejects.toThrow(/permanently stuck/);
    }
    expect(urls).toEqual([]);
  });

  test('prepareBurn plans a Fast burn when Circle quotes zero', async () => {
    const tiers = [{ finalityThreshold: 1000, minimumFee: 0 }];
    const plan = await prepareBurn({ ...base, chainId: 84532, fetch: iris({ tiers }).fetch });
    expect(plan).toMatchObject({ maxFee: 1n, minFinalityThreshold: 1000 });
  });
});
