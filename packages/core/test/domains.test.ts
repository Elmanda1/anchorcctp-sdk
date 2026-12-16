import {
  CCTP_DOMAINS,
  getDomainMeta,
  isSupportedDomain,
  assertSupportedDomain,
  InvalidDomainError,
} from '../src/index';

describe('CCTP Domain ID Registry', () => {
  it('registry contains all 31 CCTP V2 domains incl. Sui and Stellar=27', () => {
    expect(Object.keys(CCTP_DOMAINS).length).toBe(31);
    expect(CCTP_DOMAINS[27]?.chain).toBe('stellar');
    expect(CCTP_DOMAINS[0]?.name).toBe('Ethereum');
    expect(CCTP_DOMAINS[8]).toMatchObject({ chain: 'sui', name: 'Sui' });
    expect(CCTP_DOMAINS[37]?.name).toBe('X Layer');
    expect(CCTP_DOMAINS[9]?.name).toBe('Aptos');
    expect(CCTP_DOMAINS[15]?.name).toBe('Monad');
    expect(CCTP_DOMAINS[17]?.name).toBe('BNB Smart Chain');
    expect(CCTP_DOMAINS[26]?.name).toBe('Arc');
    expect(CCTP_DOMAINS[33]?.name).toBe('Plasma');
    expect((CCTP_DOMAINS as any)[4]).toBeUndefined();
    expect(isSupportedDomain(8)).toBe(true);
  });

  it('marks Stellar as not a fast source', () => {
    expect(CCTP_DOMAINS[27]?.fastSource).toBe(false);
    expect(getDomainMeta(27).fastSource).toBe(false);
  });

  it("fastSource matches Circle's Fast Transfer source list", () => {
    // Source: https://developers.circle.com/cctp/concepts/supported-chains-and-domains
    // "Source (Fast transfer)" column, read 2026-12-16.
    const expected = [0, 2, 3, 5, 6, 10, 11, 12, 14, 21, 22, 25, 28, 30, 37];
    const actual: number[] = [];
    for (const key of Object.keys(CCTP_DOMAINS)) {
      const meta = CCTP_DOMAINS[Number(key)];
      expect(typeof meta?.fastSource).toBe('boolean');
      if (meta?.fastSource === true) actual.push(Number(key));
    }
    expect(actual.sort((a, b) => a - b)).toEqual(expected);
  });

  it('Starknet is not classified as EVM', () => {
    expect(CCTP_DOMAINS[25]).toBeDefined();
    expect(CCTP_DOMAINS[25]?.networkType).not.toBe('EVM');
  });

  it('finality metadata marks instant-finality sources', () => {
    for (const id of [1, 7, 13, 16, 18, 19]) expect(CCTP_DOMAINS[id]?.instantFinality).toBe(true);
    expect(CCTP_DOMAINS[0]?.instantFinality).toBe(false);
    expect(CCTP_DOMAINS[27]?.instantFinality).toBe(false);
  });

  it('Arc is testnet-only', () => {
    expect(CCTP_DOMAINS[26]?.testnetOnly).toBe(true);
  });

  it('rejects prototype-chain properties bypassing `in` check', () => {
    const protoProps = ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty'];
    for (const prop of protoProps) {
      // `in` operator finds inherited props → proto bypass. Number() cast avoids type error.
      const num = Number(prop);
      expect(isSupportedDomain(num)).toBe(false);
      expect(() => assertSupportedDomain(num)).toThrow(InvalidDomainError);
    }
    // Direct string-as-number trick: objects coerce these to string keys on `in`
    expect(isSupportedDomain('constructor' as unknown as number)).toBe(false);
    expect(isSupportedDomain('__proto__' as unknown as number)).toBe(false);
    expect(isSupportedDomain('toString' as unknown as number)).toBe(false);
  });

  it('rejects non-integer domain IDs (6.5, NaN, "0")', () => {
    expect(isSupportedDomain(6.5)).toBe(false);
    expect(isSupportedDomain(NaN)).toBe(false);
    expect(isSupportedDomain('0' as unknown as number)).toBe(false);
    expect(() => assertSupportedDomain(6.5)).toThrow(InvalidDomainError);
    expect(() => assertSupportedDomain(NaN)).toThrow(InvalidDomainError);
    expect(() => assertSupportedDomain('0' as unknown as number)).toThrow(InvalidDomainError);
  });

  it('accepts valid boundary domain IDs 0 and 27', () => {
    expect(isSupportedDomain(0)).toBe(true);
    expect(isSupportedDomain(27)).toBe(true);
    expect(assertSupportedDomain(0).chain).toBe('ethereum');
    expect(assertSupportedDomain(27).chain).toBe('stellar');
  });

  it('getDomainMeta returns meta; unknown throws InvalidDomainError', () => {
    expect(getDomainMeta(6).name).toBe('Base');
    expect(getDomainMeta(27).name).toBe('Stellar');
    expect(getDomainMeta(9).chain).toBe('aptos');
    expect(isSupportedDomain(999)).toBe(false);
    expect(() => assertSupportedDomain(999)).toThrow(InvalidDomainError);
    expect(() => getDomainMeta(999)).toThrow(InvalidDomainError);
  });
});
