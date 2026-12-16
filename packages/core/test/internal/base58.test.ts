import { decodeBase58 } from '../../src/internal/base58';

describe('decodeBase58', () => {
  it('maps leading 1s to leading zero bytes', () => {
    expect(Array.from(decodeBase58('1'))).toEqual([0x00]);
    expect(Array.from(decodeBase58('11'))).toEqual([0x00, 0x00]);
  });

  it('decodes known vectors', () => {
    expect(Array.from(decodeBase58('2g'))).toEqual([0x61]);
    expect(Buffer.from(decodeBase58('StV1DL6CwTryKyV')).toString('utf8')).toBe('hello world');
  });

  it('rejects empty input and characters outside the alphabet', () => {
    for (const bad of ['0abc', 'Oops', 'Il', '']) {
      expect(() => decodeBase58(bad)).toThrow('invalid base58');
    }
  });
});
