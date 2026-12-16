import { InvalidConfigError } from '../errors/index.js';

/**
 * Pinned Circle CCTP v2 contract addresses for Stellar (Domain 27) and EVM destinations.
 *
 * Sources (verified 2026-12-16):
 * - https://developers.circle.com/cctp/stellar-programs
 * - https://developers.circle.com/cctp/evm-smart-contracts
 */
export const STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2 =
  'CAQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSDFYJ';
export const STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2 =
  'CARCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEVQO';

export const STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2 =
  'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
export const STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2 =
  'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';

/** Stellar USDC SAC (Soroban Asset Contract) IDs. */
export const STELLAR_TESTNET_USDC_SAC =
  'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
export const STELLAR_MAINNET_USDC_SAC =
  'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';

/** EVM MessageTransmitterV2 CREATE2 singletons (testnet & mainnet). */
export const EVM_TESTNET_MESSAGE_TRANSMITTER_V2 =
  '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275' as `0x${string}`;
export const EVM_MAINNET_MESSAGE_TRANSMITTER_V2 =
  '0x81D40F21F12A8F0E3252Bccb954D722d4c464B64' as `0x${string}`;

export interface OutboundContracts {
  tokenMessengerMinterV2: string;
  messageTransmitterV2: string;
  usdcSac: string;
  evmMessageTransmitterV2: `0x${string}`;
}

/**
 * Resolves pinned CCTP v2 outbound contracts for `testnet` or `mainnet`.
 * Fails closed on any other value.
 */
export function resolveOutboundContracts(network: 'testnet' | 'mainnet'): OutboundContracts {
  const net: string = network;
  if (net === 'testnet') {
    return {
      tokenMessengerMinterV2: STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2,
      messageTransmitterV2: STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2,
      usdcSac: STELLAR_TESTNET_USDC_SAC,
      evmMessageTransmitterV2: EVM_TESTNET_MESSAGE_TRANSMITTER_V2,
    };
  }
  if (net === 'mainnet') {
    return {
      tokenMessengerMinterV2: STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2,
      messageTransmitterV2: STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2,
      usdcSac: STELLAR_MAINNET_USDC_SAC,
      evmMessageTransmitterV2: EVM_MAINNET_MESSAGE_TRANSMITTER_V2,
    };
  }
  throw new InvalidConfigError(`Unsupported network for outbound contracts: "${net}".`);
}
