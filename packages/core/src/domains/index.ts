import { InvalidDomainError } from '../errors/index.js';

export interface DomainMeta {
  domainId: number;
  chain: string;
  name: string;
  networkType: 'EVM' | 'SVM' | 'Stellar' | 'Cosmos' | string;
  /** True when the source chain settles instantly, so Fast adds nothing. */
  instantFinality: boolean;
  /** True when Circle lists the domain for testnet only. */
  testnetOnly?: boolean;
}

/**
 * Official CCTP V2 Domain ID Mapping Registry (31 domains, verified 2026-11-08).
 * Noble (4) is V1-only and intentionally absent.
 */
export const CCTP_DOMAINS: Readonly<Record<number, DomainMeta>> = {
  0: { domainId: 0, chain: 'ethereum', name: 'Ethereum', networkType: 'EVM', instantFinality: false },
  1: { domainId: 1, chain: 'avalanche', name: 'Avalanche', networkType: 'EVM', instantFinality: true },
  2: { domainId: 2, chain: 'optimism', name: 'OP Mainnet', networkType: 'EVM', instantFinality: false },
  3: { domainId: 3, chain: 'arbitrum', name: 'Arbitrum', networkType: 'EVM', instantFinality: false },
  5: { domainId: 5, chain: 'solana', name: 'Solana', networkType: 'SVM', instantFinality: false },
  6: { domainId: 6, chain: 'base', name: 'Base', networkType: 'EVM', instantFinality: false },
  7: { domainId: 7, chain: 'polygon', name: 'Polygon PoS', networkType: 'EVM', instantFinality: true },
  8: { domainId: 8, chain: 'sui', name: 'Sui', networkType: 'Move', instantFinality: true },
  9: { domainId: 9, chain: 'aptos', name: 'Aptos', networkType: 'Move', instantFinality: false },
  10: { domainId: 10, chain: 'unichain', name: 'Unichain', networkType: 'EVM', instantFinality: false },
  11: { domainId: 11, chain: 'linea', name: 'Linea', networkType: 'EVM', instantFinality: false },
  12: { domainId: 12, chain: 'codex', name: 'Codex', networkType: 'EVM', instantFinality: false },
  13: { domainId: 13, chain: 'sonic', name: 'Sonic', networkType: 'EVM', instantFinality: true },
  14: { domainId: 14, chain: 'worldchain', name: 'World Chain', networkType: 'EVM', instantFinality: false },
  15: { domainId: 15, chain: 'monad', name: 'Monad', networkType: 'EVM', instantFinality: false },
  16: { domainId: 16, chain: 'sei', name: 'Sei', networkType: 'EVM', instantFinality: true },
  17: { domainId: 17, chain: 'bnb', name: 'BNB Smart Chain', networkType: 'EVM', instantFinality: false },
  18: { domainId: 18, chain: 'xdc', name: 'XDC', networkType: 'EVM', instantFinality: true },
  19: { domainId: 19, chain: 'hyperevm', name: 'HyperEVM', networkType: 'EVM', instantFinality: true },
  21: { domainId: 21, chain: 'ink', name: 'Ink', networkType: 'EVM', instantFinality: false },
  22: { domainId: 22, chain: 'plume', name: 'Plume', networkType: 'EVM', instantFinality: false },
  25: { domainId: 25, chain: 'starknet', name: 'Starknet', networkType: 'Cairo', instantFinality: false },
  26: { domainId: 26, chain: 'arc', name: 'Arc', networkType: 'EVM', instantFinality: true, testnetOnly: true },
  27: { domainId: 27, chain: 'stellar', name: 'Stellar', networkType: 'Stellar', instantFinality: false },
  28: { domainId: 28, chain: 'edge', name: 'EDGE', networkType: 'EVM', instantFinality: false },
  29: { domainId: 29, chain: 'injective', name: 'Injective', networkType: 'EVM', instantFinality: false },
  30: { domainId: 30, chain: 'morph', name: 'Morph', networkType: 'EVM', instantFinality: false },
  31: { domainId: 31, chain: 'pharos', name: 'Pharos', networkType: 'EVM', instantFinality: false },
  32: { domainId: 32, chain: 'cronos', name: 'Cronos', networkType: 'EVM', instantFinality: false },
  33: { domainId: 33, chain: 'plasma', name: 'Plasma', networkType: 'EVM', instantFinality: false },
  37: { domainId: 37, chain: 'xlayer', name: 'X Layer', networkType: 'EVM', instantFinality: false },
};

/**
 * Checks if a domain ID is supported by CCTP.
 */
export function isSupportedDomain(domainId: number): boolean {
  if (!Number.isInteger(domainId)) return false;
  return Object.hasOwn(CCTP_DOMAINS, domainId);
}

/**
 * Asserts that a domain ID is valid or throws InvalidDomainError.
 */
export function assertSupportedDomain(domainId: number): DomainMeta {
  if (!isSupportedDomain(domainId)) {
    throw new InvalidDomainError(domainId);
  }
  const meta = CCTP_DOMAINS[domainId];
  if (meta === undefined) {
    throw new InvalidDomainError(domainId);
  }
  return meta;
}

/**
 * Returns metadata for a supported domain or throws InvalidDomainError.
 */
export function getDomainMeta(domainId: number): DomainMeta {
  return assertSupportedDomain(domainId);
}
