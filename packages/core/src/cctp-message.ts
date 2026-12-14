import { AttestationVerificationError } from './errors/index.js';

const MESSAGE_HEADER_BYTES = 148; // MessageV2 header
const BURN_BODY_BYTES = 228; // BurnMessageV2 through HOOK_DATA_INDEX
export const MIN_MESSAGE_BYTES = MESSAGE_HEADER_BYTES + BURN_BODY_BYTES;
export const HOOK_DATA_ABS = 376;
const UINT256_BYTES = 32;
const HEX_RE = /^[0-9a-fA-F]+$/;

export interface DecodedCctpMessage {
  version: number;
  sourceDomain: number;
  destinationDomain: number;
  nonce: string;
  sender: string;
  recipient: string;
  destinationCaller: string;
  minFinalityThreshold: number;
  finalityThresholdExecuted: number;
  burnVersion: number;
  burnToken: string;
  mintRecipient: string;
  amount: bigint;
  messageSender: string;
  maxFee: bigint;
  feeExecuted: bigint;
  expirationBlock: bigint;
  hookData: string;
  hookRecipient?: string;
}

/**
 * Decodes a raw CCTP v2 Message + BurnMessage frame from hex.
 *
 * Fail-closed: rejects empty, odd-length, non-hex, or < 376-byte payloads
 * with {@link AttestationVerificationError}.
 */
export function decodeCctpMessage(messageHex: string): DecodedCctpMessage {
  const hex = messageHex.startsWith('0x') ? messageHex.slice(2) : messageHex;
  const tag = messageHex.slice(0, 18);

  if (hex.length === 0 || hex.length % 2 !== 0 || !HEX_RE.test(hex)) {
    throw new AttestationVerificationError(
      tag,
      'invalid CCTP message hex: must be non-empty, even-length hexadecimal',
    );
  }

  const bytes = Buffer.from(hex, 'hex');
  if (bytes.length < MIN_MESSAGE_BYTES) {
    throw new AttestationVerificationError(
      tag,
      `message too short for canonical CCTP v2 frame (need >= ${String(MIN_MESSAGE_BYTES)} bytes, got ${String(bytes.length)})`,
    );
  }

  const u32 = (abs: number): number => bytes.readUInt32BE(abs);
  const h32 = (abs: number): string => '0x' + bytes.subarray(abs, abs + 32).toString('hex');
  const u256 = (abs: number): bigint =>
    BigInt('0x' + bytes.subarray(abs, abs + UINT256_BYTES).toString('hex'));

  const hookSlice = bytes.subarray(HOOK_DATA_ABS);
  const hookData = hookSlice.length > 0 ? '0x' + hookSlice.toString('hex') : '0x';

  let hookRecipient: string | undefined;
  if (bytes.length >= HOOK_DATA_ABS + 32 && u32(HOOK_DATA_ABS + 24) === 0) {
    const strLen = u32(HOOK_DATA_ABS + 28);
    const strStart = HOOK_DATA_ABS + 32;
    if (strLen > 0 && strStart + strLen <= bytes.length) {
      hookRecipient = bytes.subarray(strStart, strStart + strLen).toString('utf8');
    }
  }

  return {
    version: u32(0),
    sourceDomain: u32(4),
    destinationDomain: u32(8),
    nonce: h32(12),
    sender: h32(44),
    recipient: h32(76),
    destinationCaller: h32(108),
    minFinalityThreshold: u32(140),
    finalityThresholdExecuted: u32(144),
    burnVersion: u32(148),
    burnToken: h32(152),
    mintRecipient: h32(184),
    amount: u256(216),
    messageSender: h32(248),
    maxFee: u256(280),
    feeExecuted: u256(312),
    expirationBlock: u256(344),
    hookData,
    hookRecipient,
  };
}

/** @deprecated Prefer {@link decodeCctpMessage}. */
export function parseTransferAmounts(messageHex: string): {
  amount: bigint;
  feeExecuted: bigint;
} {
  const { amount, feeExecuted } = decodeCctpMessage(messageHex);
  return { amount, feeExecuted };
}
