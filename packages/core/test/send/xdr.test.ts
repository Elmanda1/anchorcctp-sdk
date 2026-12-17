import { Keypair, Networks, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { planSend } from '../../src/send/plan.js';
import { buildDepositForBurnXdr } from '../../src/send/xdr.js';
import { InvalidAddressError, InvalidConfigError } from '../../src/errors/index.js';

describe('send/xdr (S4)', () => {
  const sourceAccount = Keypair.random().publicKey();
  const base = {
    amountStroops: 10_000_009n,
    destinationDomain: 6,
    mintRecipient: '0x' + '11'.repeat(20),
    maxFee: 100n,
    sourceAccount,
    network: 'testnet' as const,
  };

  function i128Of(arg: xdr.ScVal | undefined): bigint {
    if (!arg) throw new Error('missing arg');
    return scValToNative(arg) as bigint;
  }

  function decode(plan: ReturnType<typeof planSend>) {
    const envelopeXdr = buildDepositForBurnXdr({
      plan,
      sourceAccount,
      sourceSequence: '42',
      networkPassphrase: Networks.TESTNET,
    });
    const tx = TransactionBuilder.fromXDR(envelopeXdr, Networks.TESTNET);
    expect(tx.operations.length).toBe(1);
    const call = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64')
      .v1()
      .tx()
      .operations()[0]
      ?.body()
      .invokeHostFunctionOp()
      .hostFunction()
      .invokeContract();
    return { name: call?.functionName().toString(), args: call?.args() ?? [] };
  }

  it('deposit_for_burn uses 8 args in local units', () => {
    const { name, args } = decode(planSend(base));
    expect(name).toBe('deposit_for_burn');
    expect(args.length).toBe(8);
    // amount: 10_000_009 stroops, dust stripped -> 10_000_000 local (7-dp) units, i128
    expect(args[1]?.switch().name).toBe('scvI128');
    expect(i128Of(args[1])).toBe(10_000_000n);
    expect(args[2]?.u32()).toBe(6);
    // max_fee: 100 (6-dp) -> 1000 local units, i128
    expect(args[6]?.switch().name).toBe('scvI128');
    expect(i128Of(args[6])).toBe(1000n);
    expect(args[7]?.u32()).toBe(2000);
  });

  it('metadata calls deposit_for_burn_with_hook', () => {
    const hookData = Buffer.from('anchor-metadata');
    const { name, args } = decode(planSend({ ...base, hookData }));
    expect(name).toBe('deposit_for_burn_with_hook');
    expect(args.length).toBe(9);
    expect(args[8]?.switch().name).toBe('scvBytes');
    expect(Buffer.from(args[8]?.bytes() ?? []).equals(hookData)).toBe(true);
  });

  it('rejects invalid builder inputs', () => {
    const plan = planSend(base);
    expect(() =>
      buildDepositForBurnXdr({
        plan,
        sourceAccount: 'BAD',
        sourceSequence: '42',
        networkPassphrase: Networks.TESTNET,
      })
    ).toThrow(InvalidAddressError);

    expect(() =>
      buildDepositForBurnXdr({
        plan,
        sourceAccount,
        sourceSequence: 'abc',
        networkPassphrase: Networks.TESTNET,
      })
    ).toThrow(InvalidConfigError);

    expect(() =>
      buildDepositForBurnXdr({
        plan,
        sourceAccount,
        sourceSequence: '42',
        networkPassphrase: '',
      })
    ).toThrow(InvalidConfigError);
  });
});
