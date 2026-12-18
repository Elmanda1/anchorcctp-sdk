import { Keypair } from '@stellar/stellar-sdk';
import { planSend } from '../../src/send/plan.js';
import {
  DestinationNotSupportedError,
  FastTransferUnsupportedError,
  InvalidAddressError,
  InvalidAmountError,
  InvalidDomainError,
} from '../../src/errors/index.js';

describe('send/plan (S4)', () => {
  const sourceAccount = Keypair.random().publicKey();
  const evmRecipient = '0x' + 'ab'.repeat(20);

  it('burns whole micro-USDC and reports dust', () => {
    const plan = planSend({
      amountStroops: 10_000_009n,
      destinationDomain: 6,
      mintRecipient: evmRecipient,
      maxFee: 100n,
      sourceAccount,
      network: 'testnet',
    });

    expect(plan.cctpAmount).toBe(1_000_000n);
    expect(plan.dustStroops).toBe(9n);
    expect(plan.destinationDomain).toBe(6);
    expect(plan.minFinalityThreshold).toBe(2000);
    expect(plan.mintRecipient.length).toBe(32);
    expect(plan.mintRecipient.subarray(0, 12).every((b) => b === 0)).toBe(true);
  });

  it('rejects Stellar domain 27, unknown domains, invalid amounts, zero recipient, and fast mode', () => {
    expect(() =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain: 27,
        mintRecipient: evmRecipient,
        maxFee: 100n,
        sourceAccount,
        network: 'testnet',
      })
    ).toThrow(DestinationNotSupportedError);

    expect(() =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain: 999,
        mintRecipient: evmRecipient,
        maxFee: 100n,
        sourceAccount,
        network: 'testnet',
      })
    ).toThrow(InvalidDomainError);

    expect(() =>
      planSend({
        amountStroops: 5n,
        destinationDomain: 6,
        mintRecipient: evmRecipient,
        maxFee: 0n,
        sourceAccount,
        network: 'testnet',
      })
    ).toThrow(InvalidAmountError);

    expect(() =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: '0x' + '00'.repeat(20),
        maxFee: 100n,
        sourceAccount,
        network: 'testnet',
      })
    ).toThrow(InvalidAddressError);

    expect(() =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: evmRecipient,
        maxFee: 100n,
        mode: 'fast',
        sourceAccount,
        network: 'testnet',
      })
    ).toThrow(FastTransferUnsupportedError);

    expect(() =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: evmRecipient,
        maxFee: 100n,
        sourceAccount: 'INVALID',
        network: 'testnet',
      })
    ).toThrow(InvalidAddressError);

    expect(() =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain: 6,
        mintRecipient: evmRecipient,
        maxFee: 1_000_000n,
        sourceAccount,
        network: 'testnet',
      })
    ).toThrow(InvalidAmountError);

    const withCaller = planSend({
      amountStroops: 10_000_000n,
      destinationDomain: 6,
      mintRecipient: evmRecipient,
      destinationCaller: '0x' + '33'.repeat(20),
      maxFee: 10n,
      hookData: Buffer.from('test'),
      sourceAccount,
      network: 'testnet',
    });
    expect(withCaller.destinationCaller.length).toBe(32);
    expect(withCaller.hookData.toString()).toBe('test');
  });

  describe('recipient encoding by destination network type', () => {
    const solanaMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const solanaMintHex = 'c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61';
    const plan = (destinationDomain: number, mintRecipient: string) =>
      planSend({
        amountStroops: 10_000_000n,
        destinationDomain,
        mintRecipient,
        maxFee: 10n,
        sourceAccount,
        network: 'testnet',
      });

    it('encodes a base58 recipient as bytes32', () => {
      expect(plan(5, solanaMint).mintRecipient.toString('hex')).toBe(solanaMintHex);
    });

    it('refuses base58 for an EVM domain and hex-20 for Solana', () => {
      expect(() => plan(6, solanaMint)).toThrow(InvalidAddressError);
      expect(() => plan(5, evmRecipient)).toThrow(InvalidAddressError);
    });

    it('refuses an oversized base58 recipient without decoding it', () => {
      const started = Date.now();
      expect(() => plan(5, '2'.repeat(200_000))).toThrow(InvalidAddressError);
      expect(Date.now() - started).toBeLessThan(100);
    });

    it('refuses base58 that is not 32 bytes and the all-zero key', () => {
      expect(() => plan(5, '3yZe7d')).toThrow(InvalidAddressError);
      expect(() => plan(5, '1'.repeat(32))).toThrow(InvalidAddressError);
      expect(() => plan(5, 'not base58 0OIl')).toThrow(InvalidAddressError);
    });

    const move64 = '0x' + 'ab'.repeat(32);
    const evm20 = '0x' + 'ab'.repeat(20);

    it('rejects a 20-byte EVM address for a Move destination', () => {
      expect(() => plan(8, evm20)).toThrow(InvalidAddressError);
      expect(() => plan(9, evm20)).toThrow(/20-byte EVM address is not valid/);
    });

    it('rejects a base58 key for a Move destination', () => {
      expect(() => plan(8, solanaMint)).toThrow(InvalidAddressError);
    });

    it('accepts a 64-hex address for a Move destination and keeps the exact bytes', () => {
      expect(plan(8, move64).mintRecipient.toString('hex')).toBe('ab'.repeat(32));
      expect(plan(9, 'cd'.repeat(32)).mintRecipient.toString('hex')).toBe('cd'.repeat(32));
    });

    it('rejects a Starknet address at or above 2^251', () => {
      expect(() => plan(25, '0x08' + '00'.repeat(31))).toThrow(InvalidAddressError);
      expect(() => plan(25, '08' + '00'.repeat(31))).toThrow(InvalidAddressError);
    });

    it('accepts Starknet addresses below 2^251', () => {
      const max = '07' + 'ff'.repeat(31);
      expect(plan(25, '0x' + max).mintRecipient.toString('hex')).toBe(max);
      expect(plan(25, move64.replace('ab', '04')).mintRecipient.length).toBe(32);
    });

    it('rejects a 20-byte address and base58 for a Cairo destination', () => {
      expect(() => plan(25, evm20)).toThrow(/20-byte EVM address is not valid/);
      expect(() => plan(25, solanaMint)).toThrow(InvalidAddressError);
    });

    it('rejects a 32-byte EVM value with nonzero high bytes', () => {
      expect(() => plan(6, '0x' + 'ab'.repeat(32))).toThrow(InvalidAddressError);
      expect(() => plan(6, '0x' + '00'.repeat(11) + '01' + 'ab'.repeat(20))).toThrow(InvalidAddressError);
    });

    it('accepts 40-hex and zero-high-byte 64-hex EVM values with identical bytes', () => {
      const a = plan(6, evm20).mintRecipient;
      const b = plan(6, '0x' + '00'.repeat(12) + 'ab'.repeat(20)).mintRecipient;
      expect(a.equals(b)).toBe(true);
    });
  });
});
