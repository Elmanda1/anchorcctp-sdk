import { normalizeSourceTxHash, InvalidDomainError, InvalidSourceTxHashError } from '../src/index';

// Real hashes Iris resolved on 2026-12-16; see test/fixtures/iris/*.json `_recorded.request`.
const SOL = '3SX8qWb1m1cGZ1RsmfxbaugYSSx8ixxjkKZJgDnakYBd8qy7DqenRYRVnHejDkixdS1WBDWFWFEmJFkP6L5iKkbg';
const SUI44 = '7v6JCAvc3RKYedUpe3TKcjqK16V2SMJyTeS8Z2S44yL2';
const SUI43 = 'W7E8aodcNAsBFVEAnnxFz19Tk8XVEu1UUxbJ2qFG3SB';
const HEX64 = 'ABCDEF0123456789'.repeat(4);

describe('normalizeSourceTxHash', () => {
  it('normalizes base58 Solana signatures and Sui digests', () => {
    expect(normalizeSourceTxHash(5, SOL)).toBe(SOL);
    expect(normalizeSourceTxHash(8, SUI44)).toBe(SUI44);
    expect(normalizeSourceTxHash(8, SUI43)).toBe(SUI43);
  });

  it('validates Solana signatures', () => {
    expect(() => normalizeSourceTxHash(5, SUI44)).toThrow(InvalidSourceTxHashError);
    expect(() => normalizeSourceTxHash(5, SOL.replace('S', '0'))).toThrow(InvalidSourceTxHashError);
    expect(() => normalizeSourceTxHash(5, SOL.replace('S', 'l'))).toThrow(InvalidSourceTxHashError);
    expect(normalizeSourceTxHash(5, `  ${SOL}\n`)).toBe(SOL);
  });

  it('rejects a Solana signature as a Sui digest', () => {
    expect(() => normalizeSourceTxHash(8, SOL)).toThrow(InvalidSourceTxHashError);
  });

  it('lowercases EVM hashes and rejects malformed ones', () => {
    for (const d of [0, 6]) {
      expect(normalizeSourceTxHash(d, `0x${HEX64}`)).toBe(`0x${HEX64.toLowerCase()}`);
      expect(() => normalizeSourceTxHash(d, `0x${HEX64.slice(1)}`)).toThrow(InvalidSourceTxHashError);
      expect(() => normalizeSourceTxHash(d, HEX64)).toThrow(InvalidSourceTxHashError);
      expect(() => normalizeSourceTxHash(d, `0x${'g'.repeat(64)}`)).toThrow(InvalidSourceTxHashError);
    }
  });

  it('left-pads Aptos hashes to 64 hex digits', () => {
    expect(normalizeSourceTxHash(9, '0x1')).toBe(`0x${'0'.repeat(63)}1`);
    expect(normalizeSourceTxHash(9, '0xABC')).toBe(`0x${'0'.repeat(61)}abc`);
    expect(() => normalizeSourceTxHash(9, `0x${'1'.repeat(65)}`)).toThrow(InvalidSourceTxHashError);
    expect(() => normalizeSourceTxHash(9, '1')).toThrow(InvalidSourceTxHashError);
  });

  it('left-pads Starknet hashes to 64 hex digits', () => {
    expect(normalizeSourceTxHash(25, '0x49d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7')).toBe(
      '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7',
    );
  });

  it('returns bare lowercase hex for Stellar', () => {
    expect(normalizeSourceTxHash(27, HEX64)).toBe(HEX64.toLowerCase());
    expect(normalizeSourceTxHash(27, `0x${HEX64}`)).toBe(HEX64.toLowerCase());
    expect(() => normalizeSourceTxHash(27, HEX64.slice(1))).toThrow(InvalidSourceTxHashError);
  });

  it('rejects unknown domains and non-string hashes', () => {
    expect(() => normalizeSourceTxHash(4, SOL)).toThrow(InvalidDomainError);
    expect(() => normalizeSourceTxHash(999, SOL)).toThrow(InvalidDomainError);
    expect(() => normalizeSourceTxHash(5, 42 as unknown as string)).toThrow(InvalidSourceTxHashError);
  });
});
