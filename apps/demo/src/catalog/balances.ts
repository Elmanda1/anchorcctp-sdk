export interface HorizonBalance {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
}

/** XLM and USDC balances. Anyone can issue a "USDC", so the issuer must match too. */
export function pickBalances(
  balances: readonly HorizonBalance[],
  usdcIssuer: string,
): { xlm: string | null; usdc: string | null } {
  const xlm = balances.find((b) => b.asset_type === 'native');
  const usdc = balances.find((b) => b.asset_code === 'USDC' && b.asset_issuer === usdcIssuer);
  return { xlm: xlm?.balance ?? null, usdc: usdc?.balance ?? null };
}
