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
