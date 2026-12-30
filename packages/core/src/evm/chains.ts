import { MAINNET_CHAIN_IDS, TESTNET_CHAIN_IDS } from './burn.js';

/**
 * CCTP destination domain and network for an EVM chain.
 */
export interface EvmChainInfo {
  domain: number;
  network: 'testnet' | 'mainnet';
}

/**
 * EVM chain ID (EIP-155) to CCTP domain and network, pinned.
 *
 * Domains: Circle, read 2026-12-19:
 *   https://developers.circle.com/cctp/concepts/supported-chains-and-domains
 *   https://developers.circle.com/cctp/references/contract-addresses
 *   (https://developers.circle.com/cctp/evm-smart-contracts and /cctp/supported-domains list domains only).
 * Chain IDs: Circle's pages carry none, so each ID was matched to the chain name
 * Circle lists at https://chainlist.org/chain/<id> (read 2026-12-19).
 * Left out on purpose, here and in burn.ts's mainnet USDC table, so the minter and the burn
 * planner refuse them: 5115 (Citrea Testnet), 998 (HyperEVM testnet, not a mainnet),
 * 98865 (Plume legacy, not Circle's Plume mainnet).
 */
export const EVM_CHAINS_BY_CHAIN_ID: Readonly<Record<number, EvmChainInfo>> = {
  // testnet
  11155111: { domain: 0, network: 'testnet' }, // Ethereum Sepolia
  43113: { domain: 1, network: 'testnet' }, // Avalanche Fuji
  421614: { domain: 3, network: 'testnet' }, // Arbitrum Sepolia
  84532: { domain: 6, network: 'testnet' }, // Base Sepolia
  // mainnet
  1: { domain: 0, network: 'mainnet' }, // Ethereum
  43114: { domain: 1, network: 'mainnet' }, // Avalanche C-Chain
  10: { domain: 2, network: 'mainnet' }, // OP Mainnet
  42161: { domain: 3, network: 'mainnet' }, // Arbitrum One
  8453: { domain: 6, network: 'mainnet' }, // Base
  137: { domain: 7, network: 'mainnet' }, // Polygon PoS
  59144: { domain: 11, network: 'mainnet' }, // Linea
  146: { domain: 13, network: 'mainnet' }, // Sonic
  480: { domain: 14, network: 'mainnet' }, // World Chain
  1329: { domain: 16, network: 'mainnet' }, // Sei
  50: { domain: 18, network: 'mainnet' }, // XDC
  57073: { domain: 21, network: 'mainnet' }, // Ink
};

/** CCTP domain and network for an EVM chain ID, or undefined when the chain is not pinned. */
export function evmDomainForChainId(chainId: number): EvmChainInfo | undefined {
  const entry: EvmChainInfo | undefined = EVM_CHAINS_BY_CHAIN_ID[chainId];
  if (entry === undefined) return undefined;
  const allowed = entry.network === 'testnet' ? TESTNET_CHAIN_IDS : MAINNET_CHAIN_IDS;
  return allowed.has(chainId) ? entry : undefined;
}
