import { Account, Address, Contract, TransactionBuilder, nativeToScVal, type xdr } from '@stellar/stellar-sdk';
import { InvalidAddressError, InvalidConfigError } from '../errors/index.js';
import type { SendPlan } from './plan.js';

const INCLUSION_FEE_BID = '100000';
const TX_VALIDITY_SECONDS = 180;
const LOCAL_PER_CCTP = 10n;

export interface BuildDepositForBurnXdrParams {
  plan: SendPlan;
  sourceAccount: string;
  sourceSequence: string;
  networkPassphrase: string;
}

/**
 * Pure XDR builder invoking Circle's Stellar TokenMessengerMinterV2. Uses `deposit_for_burn`
 * (caller, amount, destination_domain, mint_recipient, burn_token, destination_caller, max_fee, min_finality_threshold)
 * when hookData is empty, else `deposit_for_burn_with_hook` with hook_data appended.
 * amount and max_fee are i128 local 7-dp units.
 */
export function buildDepositForBurnXdr(params: BuildDepositForBurnXdrParams): string {
  if (!params.sourceAccount || !StrKeyValid(params.sourceAccount)) {
    throw new InvalidAddressError(params.sourceAccount, 'sourceAccount must be a valid G... StrKey');
  }
  if (!params.sourceSequence || !/^\d+$/.test(params.sourceSequence)) {
    throw new InvalidConfigError('sourceSequence must be a numeric string');
  }
  if (!params.networkPassphrase) {
    throw new InvalidConfigError('networkPassphrase is required');
  }

  const source = new Account(params.sourceAccount, params.sourceSequence);
  const contract = new Contract(params.plan.tokenMessengerMinterV2);

  // Circle's contract takes LOCAL 7-dp stroops for amount and max_fee; the plan stores canonical 6-dp.
  const amount = nativeToScVal(params.plan.cctpAmount * LOCAL_PER_CCTP, { type: 'i128' });
  const maxFee = nativeToScVal(params.plan.maxFee * LOCAL_PER_CCTP, { type: 'i128' });
  const baseArgs = [
    Address.fromString(params.sourceAccount).toScVal(),
    amount,
    nativeToScVal(params.plan.destinationDomain, { type: 'u32' }),
    nativeToScVal(params.plan.mintRecipient, { type: 'bytes' }),
    Address.fromString(params.plan.burnToken).toScVal(),
    nativeToScVal(params.plan.destinationCaller, { type: 'bytes' }),
    maxFee,
    nativeToScVal(params.plan.minFinalityThreshold, { type: 'u32' }),
  ];

  const op =
    params.plan.hookData.length === 0
      ? contract.call('deposit_for_burn', ...baseArgs)
      : contract.call(
          'deposit_for_burn_with_hook',
          ...baseArgs,
          nativeToScVal(params.plan.hookData, { type: 'bytes' })
        );

  return new TransactionBuilder(source, {
    fee: INCLUSION_FEE_BID,
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(TX_VALIDITY_SECONDS)
    .build()
    .toXDR();
}

export interface BuildApproveQueryXdrParams {
  plan: SendPlan;
  sourceAccount: string;
  sourceSequence: string;
  networkPassphrase: string;
}

export interface BuildApproveXdrParams extends BuildApproveQueryXdrParams {
  /** Ledger sequence after which the allowance lapses; must be a positive u32. */
  expirationLedger: number;
}

function buildTokenCallXdr(
  params: BuildApproveQueryXdrParams,
  fn: string,
  extraArgs: xdr.ScVal[]
): string {
  if (!params.sourceAccount || !StrKeyValid(params.sourceAccount)) {
    throw new InvalidAddressError(params.sourceAccount, 'sourceAccount must be a valid G... StrKey');
  }
  if (!params.sourceSequence || !/^\d+$/.test(params.sourceSequence)) {
    throw new InvalidConfigError('sourceSequence must be a numeric string');
  }
  if (!params.networkPassphrase) {
    throw new InvalidConfigError('networkPassphrase is required');
  }
  const op = new Contract(params.plan.burnToken).call(
    fn,
    Address.fromString(params.sourceAccount).toScVal(),
    Address.fromString(params.plan.tokenMessengerMinterV2).toScVal(),
    ...extraArgs
  );
  return new TransactionBuilder(new Account(params.sourceAccount, params.sourceSequence), {
    fee: INCLUSION_FEE_BID,
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(TX_VALIDITY_SECONDS)
    .build()
    .toXDR();
}

/** Pure builder for USDC SAC `allowance(from, spender)` against the TokenMessengerMinter. Simulate only. */
export function buildAllowanceQueryXdr(params: BuildApproveQueryXdrParams): string {
  return buildTokenCallXdr(params, 'allowance', []);
}

/**
 * Pure builder for USDC SAC `approve(from, spender, amount, expiration_ledger)`. The amount is
 * exactly the local 7-dp burn amount (cctpAmount * 10); the TokenMessengerMinter pulls it with transfer_from.
 */
export function buildApproveXdr(params: BuildApproveXdrParams): string {
  if (
    !Number.isInteger(params.expirationLedger) ||
    params.expirationLedger <= 0 ||
    params.expirationLedger > 0xffffffff
  ) {
    throw new InvalidConfigError('expirationLedger must be a positive u32');
  }
  return buildTokenCallXdr(params, 'approve', [
    nativeToScVal(params.plan.cctpAmount * LOCAL_PER_CCTP, { type: 'i128' }),
    nativeToScVal(params.expirationLedger, { type: 'u32' }),
  ]);
}

function StrKeyValid(addr: string): boolean {
  try {
    Address.fromString(addr);
    return addr.startsWith('G');
  } catch {
    return false;
  }
}
