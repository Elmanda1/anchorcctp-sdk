import { formatUnits } from './outboundMachine';

/**
 * Receipt amount for display. The server sends 7-decimal base units; legacy simulated receipts
 * hold a decimal string; the server omits it when it does not know the amount.
 */
export function formatReceiptAmount(stellarAmount: string | undefined): string {
  if (!stellarAmount) return 'amount unavailable';
  return `${/^\d+$/.test(stellarAmount) ? formatUnits(stellarAmount, 7) : stellarAmount} USDC`;
}
