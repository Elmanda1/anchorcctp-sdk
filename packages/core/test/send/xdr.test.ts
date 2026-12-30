import { Address, Keypair, Networks, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { planSend } from '../../src/send/plan.js';
import { buildAllowanceQueryXdr, buildApproveXdr, buildDepositForBurnXdr } from '../../src/send/xdr.js';
import { InvalidAddressError, InvalidConfigError } from '../../src/errors/index.js';

const at = (a: xdr.ScVal[], i: number): xdr.ScVal => {
  const v = a[i];
  if (!v) throw new Error('missing arg');
  return v;
};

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

  it('builds deposit_for_burn in Circle argument order', () => {
    // TokenMessengerMinterV2 (circlefin/stellar-cctp 45746f2): caller, amount, destination_domain,
    // mint_recipient, burn_token, destination_caller, max_fee, min_finality_threshold.
    const { args } = decode(planSend(base));
    expect(Address.fromScVal(at(args, 0)).toString()).toBe(sourceAccount);
    expect(i128Of(args[1])).toBe(10_000_000n);
    expect(at(args, 2).u32()).toBe(6);
    expect(Buffer.from(at(args, 3).bytes()).toString('hex')).toBe('00'.repeat(12) + '11'.repeat(20));
    expect(Address.fromScVal(at(args, 4)).toString()).toBe(
      'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    );
    expect(Buffer.from(at(args, 5).bytes()).toString('hex')).toBe('00'.repeat(32));
    expect(i128Of(args[6])).toBe(1000n);
    expect(at(args, 7).u32()).toBe(2000);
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

describe('send/xdr approve builders (O4)', () => {
  const sourceAccount = Keypair.random().publicKey();
  const plan = planSend({
    amountStroops: 10_000_009n,
    destinationDomain: 6,
    mintRecipient: '0x' + '11'.repeat(20),
    maxFee: 100n,
    sourceAccount,
    network: 'testnet',
  });
  const common = { plan, sourceAccount, sourceSequence: '42', networkPassphrase: Networks.TESTNET };

  function call(envelopeXdr: string) {
    const c = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64')
      .v1()
      .tx()
      .operations()[0]
      ?.body()
      .invokeHostFunctionOp()
      .hostFunction()
      .invokeContract();
    return {
      name: c?.functionName().toString(),
      contract: Address.fromScAddress(c?.contractAddress() ?? xdr.ScAddress.scAddressTypeAccount(xdr.PublicKey.publicKeyTypeEd25519(Buffer.alloc(32)))).toString(),
      args: c?.args() ?? [],
    };
  }

  it('allowance query targets the USDC token with (from, spender)', () => {
    const { name, contract, args } = call(buildAllowanceQueryXdr(common));
    expect(name).toBe('allowance');
    expect(contract).toBe(plan.burnToken);
    expect(args.length).toBe(2);
    expect(scValToNative(at(args, 0))).toBe(sourceAccount);
    expect(scValToNative(at(args, 1))).toBe(plan.tokenMessengerMinterV2);
  });

  it('approve grants exactly the local burn amount to the TokenMessengerMinter with a bounded expiry', () => {
    const { name, contract, args } = call(buildApproveXdr({ ...common, expirationLedger: 6000 }));
    expect(name).toBe('approve');
    expect(contract).toBe(plan.burnToken);
    expect(args.length).toBe(4);
    expect(scValToNative(at(args, 0))).toBe(sourceAccount);
    expect(scValToNative(at(args, 1))).toBe(plan.tokenMessengerMinterV2);
    expect(args[2]?.switch().name).toBe('scvI128');
    expect(scValToNative(at(args, 2))).toBe(10_000_000n);
    expect(args[3]?.switch().name).toBe('scvU32');
    expect(args[3]?.u32()).toBe(6000);
  });

  it('rejects a non-positive expiration ledger', () => {
    expect(() => buildApproveXdr({ ...common, expirationLedger: 0 })).toThrow(InvalidConfigError);
  });

  it('rejects invalid source account, sequence and passphrase', () => {
    expect(() => buildAllowanceQueryXdr({ ...common, sourceAccount: 'nope' })).toThrow(InvalidAddressError);
    expect(() => buildAllowanceQueryXdr({ ...common, sourceSequence: 'x' })).toThrow(InvalidConfigError);
    expect(() => buildAllowanceQueryXdr({ ...common, networkPassphrase: '' })).toThrow(InvalidConfigError);
  });
});
