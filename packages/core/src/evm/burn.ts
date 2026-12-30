import { buildCctpForwarderHookData, contractStrkeyToBytes32 } from './hook.js';
import { MAX_CCTP_AMOUNT } from '../decimals/index.js';
import { CCTP_DOMAINS } from '../domains/index.js';
import { FastTransferUnavailableError } from '../errors/index.js';
import { TESTNET_FORWARDER, MAINNET_FORWARDER } from '../forwarder/index.js';
// Circular with chains.ts, which reads this module's allowlists: both sides use the other only inside function bodies.
import { evmDomainForChainId } from './chains.js';

export const EVM_TESTNET_MESSENGER = '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA' as `0x${string}`;
export const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as `0x${string}`;
/**
 * Mainnet TokenMessengerV2 — single CREATE2 address on every V2 EVM chain.
 * Source: `circlefin/cctp-go` `chains.go` (mirrors Circle docs contract table).
 */
export const EVM_MAINNET_MESSENGER = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d' as `0x${string}`;
/** Native USDC per mainnet chainId. Unichain omitted: upstream lists a testnet chainId for it — add when confirmed. */
export const MAINNET_USDC_BY_CHAIN_ID: Readonly<Record<number, `0x${string}`>> = {
  1: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  43114: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
  10: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
  42161: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  8453: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  137: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
  59144: '0x176211869cA2b568f2A7D4EE941E073a821EE1ff',
  146: '0x29219dd400f2Bf60E5a23d13Be72B486D4038894',
  480: '0x79A02482A880bCE3F13e09Da970dC34db4CD24d1',
  1329: '0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392',
  50: '0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1',
  57073: '0x2D270e6886d130D724215A266106e6832161EAEd',
};
/** Native USDC per testnet chainId, one per TESTNET_CHAIN_IDS entry. */
const TESTNET_USDC_BY_CHAIN_ID: Readonly<Record<number, `0x${string}`>> = {
  84532: BASE_SEPOLIA_USDC,
  421614: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
  11155111: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  43113: '0x5425890298aed601595a70AB815c96711a31Bc65',
};
/** F1-mainnet: mirror of TESTNET_CHAIN_IDS — testnet ids never admitted here. */
export const MAINNET_CHAIN_IDS = new Set(Object.keys(MAINNET_USDC_BY_CHAIN_ID).map(Number));

/**
 * Table lookup typed honestly: `Record<number, T>` claims every key exists, but
 * callers pass arbitrary chain ids / domains, so a miss yields `undefined`.
 */
function lookup<T>(table: Readonly<Record<number, T>>, key: number): T | undefined {
  return table[key];
}

/** Native mainnet USDC for a chainId, or typed throw naming the chain. */
export function usdcForChain(chainId: number): `0x${string}` {
  const usdc = lookup(MAINNET_USDC_BY_CHAIN_ID, chainId);
  if (!usdc) throw new BurnError('INVALID_BURN_AMOUNT', `no known mainnet USDC for chainId=${String(chainId)} — pass burnToken explicitly.`);
  return usdc;
}

function testnetUsdcForChain(chainId: number): `0x${string}` {
  const usdc = lookup(TESTNET_USDC_BY_CHAIN_ID, chainId);
  if (!usdc) throw new BurnError('INVALID_BURN_AMOUNT', `no known testnet USDC for chainId=${String(chainId)} — pass burnToken explicitly.`);
  return usdc;
}

/** Messenger by network: mainnet V2 singleton (allowlisted), testnet legacy singleton. */
export function messengerForChain(chainId: number, network: 'testnet' | 'mainnet'): `0x${string}` {
  if (network === 'mainnet') {
    if (!MAINNET_CHAIN_IDS.has(chainId)) {
      throw new BurnError('EVM_CHAIN_PIN', `chainId=${String(chainId)} refused (not in mainnet allowlist).`);
    }
    return EVM_MAINNET_MESSENGER;
  }
  return EVM_TESTNET_MESSENGER;
}
export const STELLAR_DOMAIN = 27;
/** F1: testnet allowlist — every other chainId is refused before any write. */
export const TESTNET_CHAIN_IDS = new Set([84532, 421614, 11155111, 43113]);
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export const ERC20_ABI = [
  {
    name: 'approve',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { type: 'address', name: 'spender' },
      { type: 'uint256', name: 'amount' },
    ],
    outputs: [
      { type: 'bool' },
    ],
  },
  {
    name: 'allowance',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { type: 'address', name: 'owner' },
      { type: 'address', name: 'spender' },
    ],
    outputs: [
      { type: 'uint256' },
    ],
  },
  {
    name: 'balanceOf',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { type: 'address', name: 'account' },
    ],
    outputs: [
      { type: 'uint256' },
    ],
  },
] as const;

export const MESSENGER_ABI = [
  {
    name: 'depositForBurnWithHook',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { type: 'uint256', name: 'amount' },
      { type: 'uint32', name: 'destinationDomain' },
      { type: 'bytes32', name: 'mintRecipient' },
      { type: 'address', name: 'burnToken' },
      { type: 'bytes32', name: 'destinationCaller' },
      { type: 'uint256', name: 'maxFee' },
      { type: 'uint32', name: 'minFinalityThreshold' },
      { type: 'bytes', name: 'hookData' },
    ],
    outputs: [],
  },
] as const;

export interface BurnPlan {
  amount: bigint;
  destinationDomain: number;
  mintRecipient: `0x${string}`;
  destinationCaller: `0x${string}`;
  burnToken: `0x${string}`;
  messenger: `0x${string}`;
  maxFee: bigint;
  minFinalityThreshold: number;
  hookData: `0x${string}`;
}

/** Circle CCTP finality tiers: Fast settles at threshold 1000, Standard at 2000. */
export const FINALITY_THRESHOLD_FAST = 1000;
export const FINALITY_THRESHOLD_STANDARD = 2000;

export interface PlanBurnParams {
  amount: bigint;
  stellarDestination: string;
  forwarderContractId: string;
  burnToken?: `0x${string}`;
  messenger?: `0x${string}`;
  /**
   * REQUIRED — no default. Fee values must come from Circle's fee API
   * (`GET /v2/burn/USDC/fees/{source}/{dest}`) via `resolveMaxFee`, never guessed.
   */
  maxFee?: bigint;
  /**
   * Finality tier to request. When omitted, derives from `sourceChainDomain`
   * finality metadata (instant-finality sources default to Standard).
   */
  transferMode?: 'fast' | 'standard';
  /**
   * Circle CCTP domain of the source chain (e.g. 6 for Base). Defaults to the
   * domain of `chainId` when known, else 6. Must agree with a known `chainId`.
   * Used to choose the default transfer tier and to refuse a zero-fee Fast burn.
   */
  sourceChainDomain?: number;
  /** Burn network. Defaults `'testnet'` — mainnet needs explicit `chainId`. */
  network?: 'testnet' | 'mainnet';
  /**
   * EVM chainId for address/messenger resolution. Optional on testnet
   * (Base Sepolia USDC when omitted); required on mainnet so the right native
   * USDC is selected and no testnet address leaks across networks.
   */
  chainId?: number;
  /** Remaining Fast allowance (6-decimal base units); when set and mode is fast, the burn is refused above it. */
  fastAllowance?: bigint;
}

/** Pure: every EVM arg for a Stellar-bound burn. No network, no keys. */
export function planBurn(params: PlanBurnParams): BurnPlan {
  if (typeof params.amount !== 'bigint' || params.amount <= 0n) {
    throw new BurnError('INVALID_BURN_AMOUNT', `Amount must be > 0n, received ${String(params.amount)}.`);
  }
  if (params.amount > MAX_CCTP_AMOUNT) {
    throw new BurnError('INVALID_BURN_AMOUNT', `Amount ${String(params.amount)} exceeds MAX_CCTP_AMOUNT (${String(MAX_CCTP_AMOUNT)}).`);
  }
  const network = params.network ?? 'testnet';
  if (network === 'mainnet' && params.chainId === undefined
    && (params.burnToken === undefined || params.messenger === undefined)) {
    throw new BurnError('INVALID_BURN_AMOUNT', 'chainId is required on mainnet unless both burnToken and messenger are explicit.');
  }
  const chain = params.chainId === undefined ? undefined : evmDomainForChainId(params.chainId);
  if (chain && chain.network !== network) {
    throw new BurnError('INVALID_BURN_AMOUNT', `chainId=${String(params.chainId)} is a ${chain.network} chain but network is ${network}.`);
  }
  if (chain && params.sourceChainDomain !== undefined && params.sourceChainDomain !== chain.domain) {
    throw new BurnError('INVALID_BURN_AMOUNT', `sourceChainDomain=${String(params.sourceChainDomain)} does not match chainId=${String(params.chainId)}, which is domain ${String(chain.domain)}.`);
  }
  const otherNetwork = network === 'mainnet' ? 'testnet' : 'mainnet';
  if (params.forwarderContractId === (network === 'mainnet' ? TESTNET_FORWARDER : MAINNET_FORWARDER)) {
    throw new BurnError(
      'INVALID_BURN_AMOUNT',
      `forwarderContractId is Circle's ${otherNetwork} forwarder but network is ${network} — the USDC would be permanently stuck. If ${otherNetwork} is the intended network, set network: '${otherNetwork}'; otherwise pass ${network === 'mainnet' ? MAINNET_FORWARDER : TESTNET_FORWARDER} (resolveForwarder('${network}')).`
    );
  }
  // Unreachable on mainnet: the guard above guarantees chainId whenever burnToken/messenger is omitted.
  const requireChainId = (): number => {
    throw new BurnError('INVALID_BURN_AMOUNT', 'chainId is required on mainnet unless both burnToken and messenger are explicit.');
  };
  const burnToken = params.burnToken
    ?? (network === 'mainnet'
      ? usdcForChain(params.chainId ?? requireChainId())
      : params.chainId === undefined ? BASE_SEPOLIA_USDC : testnetUsdcForChain(params.chainId));
  const messenger = params.messenger
    ?? (network === 'mainnet'
      ? messengerForChain(params.chainId ?? requireChainId(), 'mainnet')
      : EVM_TESTNET_MESSENGER);
  if (!ADDRESS_RE.test(burnToken) || /^0x0+$/.test(burnToken)) throw new BurnError('INVALID_BURN_AMOUNT', `Invalid burnToken: ${burnToken}`);
  if (!ADDRESS_RE.test(messenger) || /^0x0+$/.test(messenger)) throw new BurnError('INVALID_BURN_AMOUNT', `Invalid messenger: ${messenger}`);
  if (params.maxFee === undefined) {
    throw new BurnError(
      'INVALID_BURN_AMOUNT',
      'maxFee is required — fetch it from GET /v2/burn/USDC/fees/{source}/{dest} and pass resolveMaxFee(amount, minimumFeeBps). Refusing to guess.'
    );
  }
  const maxFee = params.maxFee;
  if (maxFee < 0n) {
    throw new BurnError('INVALID_BURN_AMOUNT', `maxFee must not be negative, received ${String(maxFee)}.`);
  }
  if (maxFee >= params.amount) {
    throw new BurnError('INVALID_BURN_AMOUNT', `maxFee must be below amount: ${String(maxFee)} >= ${String(params.amount)}`);
  }
  // Typed as string: transferMode is caller input and JS callers can pass anything.
  const sourceDomain = params.sourceChainDomain ?? chain?.domain ?? 6;
  const mode: string = resolveTransferMode(sourceDomain, params.transferMode);
  if (mode !== 'fast' && mode !== 'standard') {
    throw new BurnError('INVALID_BURN_AMOUNT', `transferMode must be 'fast'|'standard', got ${mode}`);
  }
  if (mode === 'fast' && maxFee === 0n && lookup(CCTP_DOMAINS, sourceDomain)?.fastSource) {
    throw new BurnError(
      'INVALID_BURN_AMOUNT',
      'a Fast burn with maxFee 0 would be downgraded to Standard by Circle — pass resolveMaxFee(quote), or 1n if Circle currently quotes 0.'
    );
  }
  if (mode === 'fast' && params.fastAllowance !== undefined) {
    assertWithinFastAllowance(params.amount, params.fastAllowance);
  }
  const fwd = contractStrkeyToBytes32(params.forwarderContractId);
  return {
    amount: params.amount,
    destinationDomain: STELLAR_DOMAIN,
    mintRecipient: fwd,
    destinationCaller: fwd,
    burnToken,
    messenger,
    maxFee,
    minFinalityThreshold: mode === 'fast' ? FINALITY_THRESHOLD_FAST : FINALITY_THRESHOLD_STANDARD,
    hookData: buildCctpForwarderHookData(params.stellarDestination),
  };
}

/**
 * Default transfer tier for a source domain. The default follows Circle's
 * Fast Transfer source support (`DomainMeta.fastSource`): sources without it
 * default to Standard, every other source (and unknown domains) to Fast. A
 * caller-supplied tier always wins.
 */
export function resolveTransferMode(
  sourceDomain: number,
  requested?: 'fast' | 'standard'
): 'fast' | 'standard' {
  if (requested) return requested;
  const meta = lookup(CCTP_DOMAINS, sourceDomain);
  return meta && !meta.fastSource ? 'standard' : 'fast';
}

/** Exact decimal of a non-negative finite bps ratio via its shortest string; exponent forms are refused. */
function parseBps(x: number, name: string): { num: bigint; digits: number } {
  const str = String(x);
  if (!Number.isFinite(x) || x < 0 || !/^\d+(?:\.\d+)?$/.test(str)) {
    throw new BurnError('INVALID_BURN_AMOUNT', `${name} must be a non-negative plain decimal number, got ${str}`);
  }
  const [int = '0', frac = ''] = str.split('.');
  return { num: BigInt(int + frac), digits: frac.length };
}

/** Throws FastTransferUnavailableError when a Fast burn amount (6-decimal base units) exceeds Circle's remaining Fast allowance. */
export function assertWithinFastAllowance(amount: bigint, allowance: bigint): void {
  if (amount > allowance) {
    throw new FastTransferUnavailableError(`amount ${String(amount)} exceeds remaining Fast allowance ${String(allowance)}`);
  }
}

/**
 * Converts a fee-API `minimumFee` in basis points (a **ratio**, e.g. `1.3`) to
 * base-6 subunits with **ceiling**, using exact integer arithmetic only so no
 * amount ever passes through a float. Includes Circle's recommended +1 bp
 * buffer (`feeWithBuffer := feeBps + 1`, cctp-go) and must satisfy
 * `_maxFee < _amount` for a real burn. A zero quote stays zero.
 */
export function resolveMaxFee(
  amount: bigint,
  minimumFeeBps: number,
  opts: { bufferBps?: number } = {}
): bigint {
  const bufferBps = opts.bufferBps ?? 1; // cctp-go: feeWithBuffer := feeBps + 1
  const fee = parseBps(minimumFeeBps, 'minimumFeeBps');
  const buffer = parseBps(bufferBps, 'bufferBps');
  if (minimumFeeBps === 0) return 0n;
  // Exact rational sum over a common power of ten, then ceil(amount * bps / 10000).
  const d = Math.max(fee.digits, buffer.digits);
  const num = fee.num * 10n ** BigInt(d - fee.digits) + buffer.num * 10n ** BigInt(d - buffer.digits);
  if (num === 0n) return 0n;
  const den = 10_000n * 10n ** BigInt(d);
  const result = (amount * num + den - 1n) / den;
  if (result >= amount) throw new BurnError('INVALID_BURN_AMOUNT', `maxFee must be below amount: ${String(result)} >= ${String(amount)}`);
  return result === 0n ? 1n : result;
}

export interface BurnClients {
  publicClient: {
    getChainId(): Promise<number>;
    getBalance(a: { address: `0x${string}` }): Promise<bigint>;
    readContract(a: unknown): Promise<unknown>;
    waitForTransactionReceipt(a: { hash: `0x${string}`; timeout: number }): Promise<{ status: string }>;
  };
  walletClient: {
    writeContract(a: unknown): Promise<`0x${string}`>;
  };
  account: `0x${string}` | { address: `0x${string}` };
}

export interface ExecuteBurnParams extends BurnClients {
  plan: BurnPlan;
  expectedChainId: number;
  /** Must match the plan's network. Defaults `'testnet'` — mainnet pins MAINNET_CHAIN_IDS. */
  network?: 'testnet' | 'mainnet';
}

export class BurnError extends Error {
  /** Set when the burn was broadcast but its outcome is unknown; check that transaction before burning again. */
  readonly burnTxHash?: `0x${string}`;

  constructor(
    readonly code: 'EVM_CHAIN_PIN' | 'INSUFFICIENT_GAS' | 'INSUFFICIENT_USDC' | 'APPROVE_FAILED' | 'BURN_FAILED' | 'INVALID_BURN_AMOUNT',
    message: string,
    burnTxHash?: `0x${string}`
  ) {
    super(`${code}: ${message}`);
    if (burnTxHash !== undefined) this.burnTxHash = burnTxHash;
  }
}

/** Executes approve-if-needed + depositForBurnWithHook. Throws BurnError with actionable code. */
export async function executeBurn(params: ExecuteBurnParams): Promise<{ burnTxHash: `0x${string}` }> {
  const { publicClient, walletClient, account: rawAccount, plan, expectedChainId, network = 'testnet' } = params;
  const account = typeof rawAccount === 'string' ? rawAccount : rawAccount.address;
  // planBurn only sees the plan's own `network`, which may differ from the one the burn is sent on.
  const otherNetwork = network === 'mainnet' ? 'testnet' : 'mainnet';
  const otherForwarder = contractStrkeyToBytes32(network === 'mainnet' ? TESTNET_FORWARDER : MAINNET_FORWARDER).toLowerCase();
  if ([plan.mintRecipient, plan.destinationCaller].some((field) => field.toLowerCase() === otherForwarder)) {
    throw new BurnError(
      'INVALID_BURN_AMOUNT',
      `plan is addressed to Circle's ${otherNetwork} forwarder but the burn is on ${network} — the USDC would be permanently stuck. Re-plan with network: '${network}' and resolveForwarder('${network}').`
    );
  }
  const chainId = await publicClient.getChainId();
  const allowlist = network === 'mainnet' ? MAINNET_CHAIN_IDS : TESTNET_CHAIN_IDS;
  if (chainId !== expectedChainId || !allowlist.has(chainId)) {
    throw new BurnError('EVM_CHAIN_PIN', `chainId=${String(chainId)} refused (expected ${String(expectedChainId)}, ${network} allowlist only).`);
  }
  if ((await publicClient.getBalance({ address: account })) === 0n) {
    throw new BurnError('INSUFFICIENT_GAS', 'EVM account has zero native balance.');
  }
  const balance = (await publicClient.readContract({
    address: plan.burnToken, abi: ERC20_ABI, functionName: 'balanceOf', args: [account],
  })) as bigint;
  if (balance < plan.amount) {
    throw new BurnError('INSUFFICIENT_USDC', `balance=${String(balance)} < amount=${String(plan.amount)}.`);
  }
  const allowance = (await publicClient.readContract({
    address: plan.burnToken, abi: ERC20_ABI, functionName: 'allowance', args: [account, plan.messenger],
  })) as bigint;
  if (allowance < plan.amount) {
    const approveHash = await walletClient.writeContract({
      address: plan.burnToken, abi: ERC20_ABI, functionName: 'approve',
      args: [plan.messenger, plan.amount], ...(typeof rawAccount === 'object' ? { account: rawAccount } : { account }),
    });
    const approveRcpt = await publicClient
      .waitForTransactionReceipt({ hash: approveHash, timeout: 120_000 })
      .catch(() => ({ status: 'timeout' }));
    if (approveRcpt.status !== 'success') throw new BurnError('APPROVE_FAILED', `receipt=${approveRcpt.status}.`);
  }
  const burnTxHash = await walletClient.writeContract({
    address: plan.messenger, abi: MESSENGER_ABI, functionName: 'depositForBurnWithHook',
    args: [plan.amount, plan.destinationDomain, plan.mintRecipient, plan.burnToken,
      plan.destinationCaller, plan.maxFee, plan.minFinalityThreshold, plan.hookData],
    ...(typeof rawAccount === 'object' ? { account: rawAccount } : { account }),
  });
  const burnRcpt = await publicClient
    .waitForTransactionReceipt({ hash: burnTxHash, timeout: 120_000 })
    .catch(() => ({ status: 'timeout' }));
  if (burnRcpt.status === 'reverted') {
    throw new BurnError('BURN_FAILED', `burn transaction ${burnTxHash} reverted, receipt=${burnRcpt.status}.`);
  }
  if (burnRcpt.status !== 'success') {
    throw new BurnError(
      'BURN_FAILED',
      `burn transaction ${burnTxHash} was broadcast but not confirmed. Do not burn again until you have checked it; receipt=${burnRcpt.status}.`,
      burnTxHash
    );
  }
  return { burnTxHash };
}
