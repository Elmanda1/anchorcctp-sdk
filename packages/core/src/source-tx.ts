import { assertSupportedDomain } from './domains/index.js';
import { InvalidSourceTxHashError } from './errors/index.js';
import { decodeBase58 } from './internal/base58.js';

function decodeLength(sourceDomain: number, hash: string, bytes: number): void {
  let decoded: Uint8Array;
  try {
    decoded = decodeBase58(hash);
  } catch {
    throw new InvalidSourceTxHashError(sourceDomain, hash, 'not valid base58');
  }
  if (decoded.length !== bytes) {
    throw new InvalidSourceTxHashError(sourceDomain, hash, `expected ${String(bytes)} decoded bytes, got ${String(decoded.length)}`);
  }
}

function paddedHex(sourceDomain: number, hash: string): string {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(hash)) {
    throw new InvalidSourceTxHashError(sourceDomain, hash, 'expected 0x followed by 1-64 hex digits');
  }
  return `0x${hash.slice(2).toLowerCase().padStart(64, '0')}`;
}

/** Canonicalises a burn tx hash for its source domain's network type. Throws InvalidSourceTxHashError or InvalidDomainError. */
export function normalizeSourceTxHash(sourceDomain: number, hash: string): string {
  const meta = assertSupportedDomain(sourceDomain);
  if (typeof hash !== 'string') {
    throw new InvalidSourceTxHashError(sourceDomain, String(hash), 'hash must be a string');
  }
  const h = hash.trim();
  switch (meta.networkType) {
    case 'EVM':
      if (!/^0x[0-9a-fA-F]{64}$/.test(h)) {
        throw new InvalidSourceTxHashError(sourceDomain, h, 'expected 0x followed by 64 hex digits');
      }
      return h.toLowerCase();
    case 'SVM':
      decodeLength(sourceDomain, h, 64);
      return h;
    case 'Move':
      if (sourceDomain === 8) {
        decodeLength(sourceDomain, h, 32);
        return h;
      }
      return paddedHex(sourceDomain, h);
    case 'Cairo':
      return paddedHex(sourceDomain, h);
    case 'Stellar':
      if (!/^(0x)?[0-9a-fA-F]{64}$/.test(h)) {
        throw new InvalidSourceTxHashError(sourceDomain, h, 'expected 64 hex digits');
      }
      return h.replace(/^0x/, '').toLowerCase();
    default:
      throw new InvalidSourceTxHashError(sourceDomain, h, `unsupported network type ${meta.networkType}`);
  }
}
