import { Keypair, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { planSend } from '../../src/send/plan.js';
import { buildDepositForBurnXdr } from '../../src/send/xdr.js';
import { InvalidAddressError, InvalidConfigError } from '../../src/errors/index.js';

describe('send/xdr (S4)', () => {
  it('builds deposit_for_burn in Circle argument order', () => {
    const sourceAccount = Keypair.random().publicKey();
    const plan = planSend({
      amountStroops: 10_000_009n,
      destinationDomain: 6,
      mintRecipient: '0x' + '11'.repeat(20),
      maxFee: 100n,
      sourceAccount,
      network: 'testnet',
    });

    const envelopeXdr = buildDepositForBurnXdr({
      plan,
      sourceAccount,
      sourceSequence: '42',
      networkPassphrase: Networks.TESTNET,
    });

    const tx = TransactionBuilder.fromXDR(envelopeXdr, Networks.TESTNET);
    expect(tx.operations.length).toBe(1);
    const op = tx.operations[0] as unknown as {
      type: string;
      func: xdr.InvokeHostFunctionOp;
    };
    expect(op.type).toBe('invokeHostFunction');

    // Verify Soroban invokeHostFunction contract call args order:
    // (caller, amount, destination_domain, mint_recipient, burn_token, destination_caller, max_fee, min_finality_threshold, hook_data)
    const body = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64')
      .v1()
      .tx()
      .operations()[0]
      ?.body()
      .invokeHostFunctionOp()
      .hostFunction()
      .invokeContract();

    expect(body?.functionName().toString()).toBe('deposit_for_burn');
    const args = body?.args() ?? [];
    expect(args.length).toBe(9);
    expect(args[2]?.u32()).toBe(6);
    expect(args[7]?.u32()).toBe(2000);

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
