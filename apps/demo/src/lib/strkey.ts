const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of input) {
    const index = BASE32.indexOf(char);
    if (index === -1) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function isValidStrKey(address: string, versionByte: number): boolean {
  if (typeof address !== 'string') return false;
  const decoded = base32Decode(address);
  if (decoded?.length !== 35) return false;
  if (decoded[0] !== versionByte) return false;
  const expected = (decoded[33] ?? 0) | ((decoded[34] ?? 0) << 8);
  return crc16Xmodem(decoded.subarray(0, 33)) === expected;
}

const ED25519_PUBLIC_KEY_VERSION = 6 << 3;
const CONTRACT_VERSION = 2 << 3;

/** Checksum-verified Stellar `G...` account key, without pulling in the Stellar SDK. */
export function isValidEd25519PublicKey(address: string): boolean {
  return isValidStrKey(address, ED25519_PUBLIC_KEY_VERSION);
}

/** Checksum-verified Stellar `C...` contract ID, without pulling in the Stellar SDK. */
export function isValidContract(address: string): boolean {
  return isValidStrKey(address, CONTRACT_VERSION);
}
