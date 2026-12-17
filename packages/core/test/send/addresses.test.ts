import { StrKey } from '@stellar/stellar-sdk';
import {
  STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2,
  STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2,
  STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2,
  STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2,
  STELLAR_TESTNET_USDC_SAC,
  STELLAR_MAINNET_USDC_SAC,
  EVM_TESTNET_MESSAGE_TRANSMITTER_V2,
  EVM_MAINNET_MESSAGE_TRANSMITTER_V2,
  resolveOutboundContracts,
} from '../../src/send/addresses.js';
import { InvalidConfigError } from '../../src/errors/index.js';
import { TESTNET_FORWARDER, MAINNET_FORWARDER } from '../../src/forwarder/index.js';

describe('send/addresses (S1)', () => {
  it('pins valid Stellar C... contract addresses for testnet and mainnet', () => {
    for (const id of [
      STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2,
      STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2,
      STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2,
      STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2,
      STELLAR_TESTNET_USDC_SAC,
      STELLAR_MAINNET_USDC_SAC,
    ]) {
      expect(StrKey.isValidContract(id)).toBe(true);
    }
    expect(STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2).not.toBe(
      STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2
    );
  });

  it('pins Circle Stellar contract IDs', () => {
    expect(STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2).toBe(
      'CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL'
    );
    expect(STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2).toBe(
      'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP'
    );
    expect(STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2).toBe(
      'CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV'
    );
    expect(STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2).toBe(
      'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY'
    );
    for (const id of [
      STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2,
      STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2,
      STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2,
      STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2,
    ]) {
      expect(StrKey.isValidContract(id)).toBe(true);
    }
    expect([TESTNET_FORWARDER, MAINNET_FORWARDER]).not.toContain(STELLAR_TESTNET_MESSAGE_TRANSMITTER_V2);
    expect([TESTNET_FORWARDER, MAINNET_FORWARDER]).not.toContain(STELLAR_MAINNET_MESSAGE_TRANSMITTER_V2);
  });

  it('pins valid 20-byte non-zero EVM MessageTransmitterV2 addresses', () => {
    for (const addr of [EVM_TESTNET_MESSAGE_TRANSMITTER_V2, EVM_MAINNET_MESSAGE_TRANSMITTER_V2]) {
      expect(addr).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(addr).not.toMatch(/^0x0+$/);
    }
  });

  it('resolves outbound contracts by network and fails closed on invalid network', () => {
    const testnet = resolveOutboundContracts('testnet');
    expect(testnet.tokenMessengerMinterV2).toBe(STELLAR_TESTNET_TOKEN_MESSENGER_MINTER_V2);
    expect(testnet.usdcSac).toBe(STELLAR_TESTNET_USDC_SAC);
    expect(testnet.evmMessageTransmitterV2).toBe(EVM_TESTNET_MESSAGE_TRANSMITTER_V2);

    const mainnet = resolveOutboundContracts('mainnet');
    expect(mainnet.tokenMessengerMinterV2).toBe(STELLAR_MAINNET_TOKEN_MESSENGER_MINTER_V2);
    expect(mainnet.usdcSac).toBe(STELLAR_MAINNET_USDC_SAC);
    expect(mainnet.evmMessageTransmitterV2).toBe(EVM_MAINNET_MESSAGE_TRANSMITTER_V2);

    expect(() => resolveOutboundContracts('devnet' as 'testnet')).toThrow(InvalidConfigError);
  });
});
