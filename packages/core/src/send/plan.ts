import { StrKey } from '@stellar/stellar-sdk';
import { convert7to6, MAX_CCTP_AMOUNT } from '../decimals/index.js';
import { decodeBase58 } from '../internal/base58.js';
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

function stripHexPrefix(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
}

/** Hex of exactly `digits` digits (optional 0x), no padding. */
function decodeHexRecipient(raw: string, digits: 40 | 64): Buffer | undefined {
  const hex = stripHexPrefix(raw);
  if (hex.length !== digits || !/^[0-9a-fA-F]+$/.test(hex)) return undefined;
  return Buffer.from(hex, 'hex');
}

/** EVM: 20-byte address (left-padded) or a 32-byte value whose top 12 bytes are zero. */
function decodeEvmRecipient(raw: string): Buffer | undefined {
  const short = decodeHexRecipient(raw, 40);
  if (short) return Buffer.concat([Buffer.alloc(12, 0), short]);
  const full = decodeHexRecipient(raw, 64);
  return full?.subarray(0, 12).every((b) => b === 0) ? full : undefined;
}

const CAIRO_ADDRESS_LIMIT = 2n ** 251n;

/** A 32-byte key is 32–44 base58 chars; checking first keeps the quadratic decoder off long input. */
const BASE58_KEY_MIN_LEN = 32;
const BASE58_KEY_MAX_LEN = 44;

function decodeBase58Recipient(raw: string): Buffer | undefined {
  const trimmed = raw.trim();
  if (trimmed.length < BASE58_KEY_MIN_LEN || trimmed.length > BASE58_KEY_MAX_LEN) return undefined;
  try {
    const bytes = decodeBase58(trimmed);
    return bytes.length === 32 ? Buffer.from(bytes) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Each destination accepts only its own native recipient format; the networkType decides, so a
 * recipient meant for one network is never padded or reinterpreted for another.
 * - EVM: hex, 40 digits (left-padded) or 64 digits whose top 12 bytes are zero (the mint uses only the low 20).
 * - SVM: base58 32-byte key.
 * - Move (Sui, Aptos): hex, exactly 64 digits. A 20-byte EVM address is rejected, never padded.
 * - Cairo (Starknet): hex, exactly 64 digits and below 2^251 (ContractAddress range).
 * - Any other networkType fails closed with DestinationNotSupportedError.
 */
function encodeRecipientBytes32(
  raw: string,
  fieldName: string,
  networkType: string,
  destinationDomain: number
): Buffer {
  let expected: string;
  let buf: Buffer | undefined;
  switch (networkType) {
    case 'EVM':
      expected = 'a 20-byte hex address (40 hex digits) or a 32-byte hex value with 12 zero high bytes';
      buf = decodeEvmRecipient(raw);
      break;
    case 'SVM':
      expected = 'a base58-encoded 32-byte public key';
      buf = decodeBase58Recipient(raw);
      break;
    case 'Move':
    case 'Cairo': {
      expected = 'a 32-byte hex address (64 hex digits)';
      buf = decodeHexRecipient(raw, 64);
      if (buf && networkType === 'Cairo' && BigInt('0x' + buf.toString('hex')) >= CAIRO_ADDRESS_LIMIT) {
        throw new InvalidAddressError(raw, `${fieldName} must be below 2^251 for a Cairo destination`);
      }
      if (!buf && /^[0-9a-fA-F]{40}$/.test(stripHexPrefix(raw))) {
        throw new InvalidAddressError(
          raw,
          `${fieldName} must be ${expected} for a ${networkType} destination; a 20-byte EVM address is not valid there`
        );
      }
      break;
    }
    default:
      throw new DestinationNotSupportedError(
        destinationDomain,
        `unsupported networkType ${networkType} for recipient encoding`
      );
  }
  if (!buf) {
    throw new InvalidAddressError(raw, `${fieldName} must be ${expected} for a ${networkType} destination`);
  }
  if (buf.every((b) => b === 0)) {
    throw new InvalidAddressError(raw, `${fieldName} cannot be zero`);
  }
  return buf;
}

/**
 * Pure outbound burn planner: validates domain, mode, BigInt amount/dust, recipient, and fee.
 */
export function planSend(input: PlanSendInput): SendPlan {
  const { networkType } = assertSupportedDomain(input.destinationDomain);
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

  const mintRecipient = encodeRecipientBytes32(input.mintRecipient, 'mintRecipient', networkType, input.destinationDomain);
  const destinationCaller = input.destinationCaller
    ? encodeRecipientBytes32(input.destinationCaller, 'destinationCaller', networkType, input.destinationDomain)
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
