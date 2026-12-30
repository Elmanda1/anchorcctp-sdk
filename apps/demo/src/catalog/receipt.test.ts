import { describe, it, expect } from 'vitest';
import { formatReceiptAmount } from './receipt';

describe('formatReceiptAmount', () => {
  it('formats a settled receipt from 7-decimal base units', () => {
    expect(formatReceiptAmount('99990000')).toBe('9.999 USDC');
    expect(formatReceiptAmount('1000000000')).toBe('100 USDC');
    expect(formatReceiptAmount('1')).toBe('0.0000001 USDC');
    // Legacy simulated receipts already hold a decimal string.
    expect(formatReceiptAmount('100.0000000')).toBe('100.0000000 USDC');
    expect(formatReceiptAmount('')).toBe('amount unavailable');
    expect(formatReceiptAmount(undefined)).toBe('amount unavailable');
  });
});
