import { describe, it, expect, vi } from 'vitest';
import { mintOnBase, preloadMint, MintCodeUnavailableError } from './evm';

const loaded: string[] = [];
const faults = { buffer: 0 };

vi.mock('../polyfills', () => ({
  ensureBuffer: () => {
    if (faults.buffer > 0) {
      faults.buffer -= 1;
      return Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    }
    loaded.push('buffer');
    return Promise.resolve();
  },
}));
vi.mock('@anchor-cctp/core-sdk/evm', () => {
  loaded.push('core');
  return { createEvmMinter: () => ({ mint: () => Promise.resolve({ txHash: '0x1' }) }) };
});

const provider = {
  request: ({ method }: { method: string }) =>
    Promise.resolve(method === 'eth_chainId' ? '0x14a34' : ['0x' + 'a1'.repeat(20)]),
};

describe('mint code', () => {
  it('preloads everything the mint needs', async () => {
    preloadMint();
    await vi.waitFor(() => { expect(loaded).toEqual(['buffer', 'core']); }, { timeout: 30_000 });
  }, 60_000);

  it('says the download failed, and works on the next try', async () => {
    faults.buffer = 1;
    const mint = () => mintOnBase(provider, 'testnet', '0x00', '0x00');
    const failure = await mint().catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(MintCodeUnavailableError);
    expect((failure as Error).message).toMatch(/could not load the mint code.*connection.*nothing was sent/i);
    await expect(mint()).resolves.toEqual({ txHash: '0x1' });
  });
});
