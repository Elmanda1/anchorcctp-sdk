import { describe, it, expect } from 'vitest';
import { isValidEd25519PublicKey, isValidContract } from './strkey';

const ACCOUNT = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const CONTRACT = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';

describe('strkey', () => {
  it('accepts a valid account key', () => {
    expect(isValidEd25519PublicKey(ACCOUNT)).toBe(true);
  });

  it('accepts a valid contract id', () => {
    expect(isValidContract(CONTRACT)).toBe(true);
  });

  it('rejects an account key used as a contract id', () => {
    expect(isValidContract(ACCOUNT)).toBe(false);
  });

  it('rejects a tampered checksum', () => {
    expect(isValidEd25519PublicKey(`${ACCOUNT.slice(0, -1)}X`)).toBe(false);
  });

  it('rejects non-strkey strings', () => {
    expect(isValidEd25519PublicKey('NOPE')).toBe(false);
    expect(isValidContract('NOT_AN_ADDRESS')).toBe(false);
  });
});
