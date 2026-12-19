import { EVM_CHAINS_BY_CHAIN_ID, evmDomainForChainId } from '../../src/evm/chains.js';
import { MAINNET_CHAIN_IDS, TESTNET_CHAIN_IDS } from '../../src/evm/burn.js';

describe('evmDomainForChainId', () => {
  test.each([
    [84532, 6],
    [421614, 3],
    [11155111, 0],
    [43113, 1],
  ])('testnet chain %i maps to domain %i', (id, domain) => {
    expect(evmDomainForChainId(id)).toEqual({ domain, network: 'testnet' });
  });

  test.each([
    [1, 0],
    [43114, 1],
    [10, 2],
    [42161, 3],
    [8453, 6],
    [137, 7],
    [59144, 11],
    [146, 13],
    [480, 14],
    [1329, 16],
    [50, 18],
    [57073, 21],
  ])('mainnet chain %i maps to domain %i', (id, domain) => {
    expect(evmDomainForChainId(id)).toEqual({ domain, network: 'mainnet' });
  });

  test.each([999999, 5115, 998, 98865])('returns undefined for unmapped chain %i', (id) => {
    expect(evmDomainForChainId(id)).toBeUndefined();
  });

  test('never maps a chain on the wrong network allowlist', () => {
    for (const [key, entry] of Object.entries(EVM_CHAINS_BY_CHAIN_ID)) {
      const set = entry.network === 'testnet' ? TESTNET_CHAIN_IDS : MAINNET_CHAIN_IDS;
      expect(set.has(Number(key))).toBe(true);
    }
  });
});
