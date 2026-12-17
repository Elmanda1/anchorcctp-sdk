import { StrKey } from '@stellar/stellar-sdk';
import { convert7to6, MAX_CCTP_AMOUNT } from '../decimals/index.js';
import { assertSupportedDomain } from '../domains/index.js';
import {
  DestinationNotSupportedError,
  FastTransferUnsupportedError,
  InvalidAddressError,
  InvalidAmountError,
} from '../errors/index.js';
import { resolveOutboundContracts } from './addresses.js';

const STELLAR_DOMAIN_ID = 27;
const STANDARD_FINALITY_THRESHOLD = 2000;

export interface PlanSendInput {
  amountStroops: bigint;
  destinationDomain: number;
  mintRecipient: string;
  destinationCaller?: string;
  mode?: 'standard' | 'fast';
  maxFee: bigint;
  hookData?: Buffer;
  sourceAccount: string;
  network: 'testnet' | 'mainnet';
}

export interface SendPlan {
  cctpAmount: bigint;
  dustStroops: bigint;
  destinationDomain: number;
  mintRecipient: Buffer;
  destinationCaller: Buffer;
  maxFee: bigint;
  minFinalityThreshold: number;
  hookData: Buffer;
  tokenMessengerMinterV2: string;
  burnToken: string;
}

function encodeRecipientBytes32(raw: string, fieldName: string): Buffer {
  const trimmed = raw.trim();
  const cleanHex = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  let hex = cleanHex;
  if (hex.length === 40) {
    hex = hex.padStart(64, '0');
  }
  if (hex.length !== 64 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new InvalidAddressError(raw, `${fieldName} must be a 20-byte or 32-byte hex address`);
  }
  const buf = Buffer.from(hex, 'hex');
  if (buf.every((b) => b === 0)) {
    throw new InvalidAddressError(raw, `${fieldName} cannot be zero`);
  }
  return buf;
}

/**
 * Pure outbound burn planner: validates domain, mode, BigInt amount/dust, recipient, and fee.
 */
export function planSend(input: PlanSendInput): SendPlan {
  assertSupportedDomain(input.destinationDomain);
  if (input.destinationDomain === STELLAR_DOMAIN_ID) {
    throw new DestinationNotSupportedError(input.destinationDomain, 'cannot send to Stellar (domain 27)');
  }
  if (!StrKey.isValidEd25519PublicKey(input.sourceAccount)) {
    throw new InvalidAddressError(input.sourceAccount, 'sourceAccount must be a valid G... StrKey');
  }
  if (input.mode === 'fast') {
    throw new FastTransferUnsupportedError(STELLAR_DOMAIN_ID);
  }
  if (
    typeof input.amountStroops !== 'bigint' ||
    input.amountStroops <= 0n ||
    input.amountStroops > MAX_CCTP_AMOUNT * 10n
  ) {
    throw new InvalidAmountError('amountStroops must be > 0n and <= MAX_CCTP_AMOUNT * 10n.');
  }
  const { cctpAmount, dust: dustStroops } = convert7to6(input.amountStroops);
  if (cctpAmount <= 0n) {
    throw new InvalidAmountError('amountStroops must be at least 10n stroops (1 micro-USDC).');
  }
  if (typeof input.maxFee !== 'bigint' || input.maxFee < 0n || input.maxFee >= cctpAmount) {
    throw new InvalidAmountError(
      `maxFee must be >= 0n and < cctpAmount (${String(cctpAmount)}n), received ${String(input.maxFee)}n.`
    );
  }

  const mintRecipient = encodeRecipientBytes32(input.mintRecipient, 'mintRecipient');
  const destinationCaller = input.destinationCaller
    ? encodeRecipientBytes32(input.destinationCaller, 'destinationCaller')
    : Buffer.alloc(32, 0);

  const contracts = resolveOutboundContracts(input.network);
  return {
    cctpAmount,
    dustStroops,
    destinationDomain: input.destinationDomain,
    mintRecipient,
    destinationCaller,
    maxFee: input.maxFee,
    minFinalityThreshold: STANDARD_FINALITY_THRESHOLD,
    hookData: input.hookData ?? Buffer.alloc(0),
    tokenMessengerMinterV2: contracts.tokenMessengerMinterV2,
    burnToken: contracts.usdcSac,
  };
}
