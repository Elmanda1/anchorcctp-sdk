import { InvalidConfigError } from '../errors/index.js';

/**
 * Pinned Circle CCTP v2 contract addresses for Stellar (Domain 27) and EVM destinations.
 *
 * Sources (verified 2026-12-17):
 * - https://developers.circle.com/cctp/references/stellar-contracts
 * - circlefin/stellar-cctp@45746f2 examples/.env.example
 * - https://developers.circle.com/cctp/evm-smart-contracts
 *
 * The Stellar MessageTransmitter is distinct from the CCTP forwarder contract in `forwarder/`.
 */
export const STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2 =
  'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP';
export const STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2 =
  'CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL';

export const STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2 =
  'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY';
export const STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2 =
  'CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV';

/** Stellar USDC SAC (Soroban Asset Contract) IDs. */
export const STELLAR_TESTNET_USDC_SAC =
  'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
export const STELLAR_MAINNET_USDC_SAC =
  'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';

/**
 * EVM MessageTransmitterV2 CREATE2 singletons (testnet & mainnet).
 * Not valid for EDGE (domain 28): its mainnet transmitter is
 * 0x5b61381Fc9e58E70EfC13a4A97516997019198ee, so the singleton does not apply there.
 */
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
