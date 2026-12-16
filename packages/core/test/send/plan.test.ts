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
});
