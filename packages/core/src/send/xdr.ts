import { Account, Address, Contract, TransactionBuilder, nativeToScVal } from '@stellar/stellar-sdk';
import { InvalidAddressError, InvalidConfigError } from '../errors/index.js';
import type { SendPlan } from './plan.js';

const INCLUSION_FEE_BID = '100000';
const TX_VALIDITY_SECONDS = 180;

export interface BuildDepositForBurnXdrParams {
  plan: SendPlan;
  sourceAccount: string;
  sourceSequence: string;
  networkPassphrase: string;
}

/**
 * Pure XDR builder invoking Circle's Stellar TokenMessengerMinterV2.deposit_for_burn
 * in exact Circle argument order:
 * (caller, amount, destination_domain, mint_recipient, burn_token, destination_caller, max_fee, min_finality_threshold, hook_data).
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

  const op = contract.call(
    'deposit_for_burn',
    Address.fromString(params.sourceAccount).toScVal(),
    nativeToScVal(params.plan.cctpAmount, { type: 'u64' }),
    nativeToScVal(params.plan.destinationDomain, { type: 'u32' }),
    nativeToScVal(params.plan.mintRecipient, { type: 'bytes' }),
    Address.fromString(params.plan.burnToken).toScVal(),
    nativeToScVal(params.plan.destinationCaller, { type: 'bytes' }),
    nativeToScVal(params.plan.maxFee, { type: 'u64' }),
    nativeToScVal(params.plan.minFinalityThreshold, { type: 'u32' }),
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

function StrKeyValid(addr: string): boolean {
  try {
    Address.fromString(addr);
    return addr.startsWith('G');
  } catch {
    return false;
  }
}
