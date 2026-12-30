import { describe, it, expect } from 'vitest';
import { pickBalances } from './balances';

const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const OTHER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

describe('pickBalances', () => {
  it('reads the USDC balance of the configured issuer', () => {
    const usdc = { asset_type: 'credit_alphanum4', asset_code: 'USDC' };
    const impostor = { ...usdc, asset_issuer: OTHER, balance: '999.0000000' };
    const balances = [
      impostor,
      { ...usdc, asset_issuer: ISSUER, balance: '55.5000000' },
      { asset_type: 'native', balance: '123.4000000' },
    ];
    expect(pickBalances(balances, ISSUER)).toEqual({ xlm: '123.4000000', usdc: '55.5000000' });
    expect(pickBalances([impostor], ISSUER)).toEqual({ xlm: null, usdc: null });
  });
});
