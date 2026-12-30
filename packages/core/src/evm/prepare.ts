import { BurnError, resolveMaxFee, planBurn, resolveTransferMode, STELLAR_DOMAIN, type BurnPlan, type PlanBurnParams } from './burn.js';
import { CCTP_DOMAINS } from '../domains/index.js';
import { evmDomainForChainId } from './chains.js';
import { fetchTransferFee, fetchFastBurnAllowance } from '../attestation/fees.js';
import { IRIS_MAINNET, IRIS_SANDBOX } from '../attestation/index.js';

export interface PrepareBurnParams extends Omit<PlanBurnParams, 'chainId' | 'fastAllowance'> {
  /** EVM chainId of the source chain; the CCTP source domain comes from it. */
  chainId: number;
  /** Passed to `resolveMaxFee` when `maxFee` is omitted. */
  feeBufferBps?: number;
  /** Defaults to Circle's Iris host for `network` (testnet unless set). */
  irisBaseUrl?: string;
  fetch?: typeof fetch;
}

/**
 * `planBurn` with Circle's live fee quote and Fast allowance; refuses before any wallet transaction when the burn cannot run as requested.
 * @example const plan = await prepareBurn({ amount: 1_000_000n, chainId: 84532, stellarDestination, forwarderContractId });
 */
export async function prepareBurn(params: PrepareBurnParams): Promise<BurnPlan> {
  const domain = evmDomainForChainId(params.chainId)?.domain ?? params.sourceChainDomain;
  if (domain === undefined) {
    throw new BurnError('INVALID_BURN_AMOUNT', `unknown chainId=${String(params.chainId)} — pass sourceChainDomain.`);
  }
  // Dry run: everything planBurn refuses on its own must fail before any request.
  planBurn({ ...params, maxFee: params.maxFee ?? (params.amount > 1n ? 1n : 0n) });
  const networkBaseUrl = params.network === 'mainnet' ? IRIS_MAINNET : IRIS_SANDBOX;
  // Empty string counts as unset: fetchTransferFee would otherwise fall back to mainnet.
  const baseUrl = params.irisBaseUrl === undefined || params.irisBaseUrl === '' ? networkBaseUrl : params.irisBaseUrl;
  const mode = resolveTransferMode(domain, params.transferMode);
  const fetchOption = params.fetch ? { fetch: params.fetch } : {};
  const [quote, fast] = await Promise.all([
    fetchTransferFee(domain, STELLAR_DOMAIN, { mode, baseUrl, ...fetchOption }),
    mode === 'fast' && CCTP_DOMAINS[domain]?.fastSource
      ? fetchFastBurnAllowance({ baseUrl, ...fetchOption })
      : undefined,
  ]);
  let maxFee = params.maxFee;
  if (maxFee === undefined) {
    maxFee = resolveMaxFee(
      params.amount,
      quote.minimumFeeBps,
      params.feeBufferBps === undefined ? {} : { bufferBps: params.feeBufferBps }
    );
    // Circle quoting 0 on a Fast source: planBurn needs a non-zero maxFee to stay Fast.
    if (maxFee === 0n && mode === 'fast' && CCTP_DOMAINS[domain]?.fastSource) maxFee = 1n;
  } else {
    const minimum = resolveMaxFee(params.amount, quote.minimumFeeBps, { bufferBps: 0 });
    if (maxFee < minimum) {
      const effect = mode === 'fast' ? 'Circle would downgrade the burn to Standard' : "it is below Circle's Standard fee";
      throw new BurnError(
        'INVALID_BURN_AMOUNT',
        `maxFee ${String(maxFee)} is too low: ${effect}. Pass at least ${String(minimum)}, or omit maxFee to use the quote.`
      );
    }
  }
  return planBurn({
    ...params,
    maxFee,
    ...(fast ? { fastAllowance: fast.allowance } : {}),
  });
}
