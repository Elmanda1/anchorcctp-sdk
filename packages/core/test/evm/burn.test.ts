import { parseAbi } from 'viem';
import { StrKey } from '@stellar/stellar-sdk';
import {
  planBurn,
  resolveMaxFee,
  assertWithinFastAllowance,
  resolveTransferMode,
  executeBurn,
  ERC20_ABI,
  MESSENGER_ABI,
  EVM_TESTNET_MESSENGER,
  BASE_SEPOLIA_USDC,
  STELLAR_DOMAIN,
  BurnError,
  EVM_MAINNET_MESSENGER,
  usdcForChain,
} from '../../src/evm/burn.js';
import { FastTransferUnavailableError } from '../../src/errors/index.js';
import { buildCctpForwarderHookData, contractStrkeyToBytes32 } from '../../src/evm/hook.js';

const FWD = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
const DEST = 'GCX2EQXSPCHMBSEGYZRVTZWOIDRXWRWYEFRTCNVOZPYXE4QEFPKNUF3V';
const MAINNET_FWD = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';

describe('planBurn', () => {
  test('pure args: domain 27, explicit maxFee, recipient===caller, hookData, finality 1000', () => {
    // maxFee is required (no silent default); transferMode defaults to 'fast' → 1000.
    const plan = planBurn({ amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, maxFee: 5000n });
    expect(plan.amount).toBe(1_000_000n);
    expect(plan.destinationDomain).toBe(STELLAR_DOMAIN);
    expect(plan.destinationDomain).toBe(27);
    expect(plan.mintRecipient).toBe(contractStrkeyToBytes32(FWD));
    expect(plan.destinationCaller).toBe(plan.mintRecipient);
    expect(plan.burnToken).toBe(BASE_SEPOLIA_USDC);
    expect(plan.messenger).toBe(EVM_TESTNET_MESSENGER);
    expect(plan.maxFee).toBe(5000n);
    expect(plan.minFinalityThreshold).toBe(1000);
    expect(plan.hookData).toBe(buildCctpForwarderHookData(DEST));
  });

  const base = { amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, maxFee: 5000n };

  test('maps transferMode fast->1000, standard->2000', () => {
    expect(planBurn({ ...base, transferMode: 'fast' }).minFinalityThreshold).toBe(1000);
    expect(planBurn({ ...base, transferMode: 'standard' }).minFinalityThreshold).toBe(2000);
  });

  test('rejects an unknown transferMode with a typed BurnError', () => {
    expect(() => planBurn({ ...base, transferMode: 'turbo' as never }))
      .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('throws loudly when maxFee unset — names the fee endpoint, refuses to guess', () => {
    const { maxFee, ...noFee } = base;
    expect(() => planBurn(noFee as never)).toThrow(/maxFee.*required/i);
    expect(() => planBurn(noFee as never)).toThrow(/\/v2\/burn\/USDC\/fees\/\{source\}\/\{dest\}/);
    expect(() => planBurn(noFee as never)).toThrow(/resolveMaxFee\(amount, minimumFeeBps\)/);
    expect(() => planBurn(noFee as never))
      .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('maxFee > amount throws typed INVALID_BURN_AMOUNT', () => {
    expect(() => planBurn({ ...base, amount: 100n, maxFee: 200n }))
      .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('rejects maxFee equal to amount', () => {
    expect(() => planBurn({ ...base, amount: 1000n, maxFee: 1000n }))
      .toThrow(/maxFee must be below amount/);
  });

  test('resolveMaxFee converts bps to subunits with ceiling', () => {
    // 100000 * (1.3 + 1 buffer) bp = 23 subunits, ceiling.
    expect(resolveMaxFee(100000n, 1.3)).toBe(23n);
    expect(() => resolveMaxFee(10n, 20000)).toThrow(/must be below amount/i);
  });

  test('resolveMaxFee adds the upstream +1 bp buffer', () => {
    // 1,000,000 * (1.3 + 1) / 10,000 = 230, ceiling.
    expect(resolveMaxFee(1_000_000n, 1.3)).toBe(230n);
  });

  test('resolveMaxFee floors a positive quote at one unit and keeps zero at zero', () => {
    expect(resolveMaxFee(1n, 0)).toBe(0n);
    expect(resolveMaxFee(1000n, 0.0001)).toBe(1n);
  });

  test('resolveMaxFee rejects a fee that consumes the amount', () => {
    expect(() => resolveMaxFee(1000n, 10_000)).toThrow(BurnError);
    // Boundary: the contract requires _maxFee < _amount, so equal must reject.
    expect(() => resolveMaxFee(1000n, 9_999)).toThrow(/must be below amount/);
  });

  test('resolveMaxFee ceilings sub-unit remainders', () => {
    // 1000 * (1.3 + 1) bp = 0.23 subunits → 1n, not 0n.
    expect(resolveMaxFee(1000n, 1.3)).toBe(1n);
    expect(resolveMaxFee(1_000_000n, 1.3)).toBe(230n);
    expect(resolveMaxFee(1_000_000n, 0)).toBe(0n);
  });

  test('resolveMaxFee rejects non-finite / negative bps with typed BurnError', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(() => resolveMaxFee(1_000_000n, bad))
        .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
    }
    expect(() => resolveMaxFee(1n, 0, { bufferBps: -1 }))
      .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('resolveMaxFee result > amount throws typed INVALID_BURN_AMOUNT', () => {
    expect(() => resolveMaxFee(10n, 20000))
      .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('overrides honored', () => {
    const customToken = '0x0000000000000000000000000000000000000001' as `0x${string}`;
    const plan = planBurn({
      amount: 2_000_000n,
      stellarDestination: DEST,
      forwarderContractId: FWD,
      burnToken: customToken,
      maxFee: 999n,
    });
    expect(plan.amount).toBe(2_000_000n);
    expect(plan.burnToken).toBe(customToken);
    expect(plan.maxFee).toBe(999n);
  });

  test('F2: maxFee > amount throws', () => {
    expect(() =>
      planBurn({ amount: 100n, stellarDestination: DEST, forwarderContractId: FWD, maxFee: 200n }),
    ).toThrow('maxFee must be below amount');
  });

  test('the messenger ABI has no outputs, matching TokenMessengerV2', () => {
    const entry = MESSENGER_ABI.find((i: { type: string; name?: string }) => i.type === 'function' && i.name === 'depositForBurnWithHook');
    expect(entry && 'outputs' in entry ? entry.outputs : []).toEqual([]);
  });

  test('an instant-finality source defaults to standard, others to fast', () => {
    expect(resolveTransferMode(1, undefined)).toBe('standard');   // Avalanche: instant finality
    expect(resolveTransferMode(6, undefined)).toBe('fast');       // Base
    expect(resolveTransferMode(6, 'standard')).toBe('standard');
    expect(resolveTransferMode(0, undefined)).toBe('fast');
  });

  // Source: https://developers.circle.com/cctp/concepts/supported-chains-and-domains
  // ("Source (Fast transfer)" column), read 2026-12-16.
  test('defaults to standard for sources without Circle Fast Transfer', () => {
    for (const id of [9, 15, 17, 29, 31, 32, 33, 1, 7, 8, 13, 16, 18, 19, 26]) {
      expect(resolveTransferMode(id, undefined)).toBe('standard');
    }
    for (const id of [0, 2, 3, 5, 6, 10, 11, 12, 14, 21, 22, 25, 28, 30, 37]) {
      expect(resolveTransferMode(id, undefined)).toBe('fast');
    }
    expect(resolveTransferMode(15, 'fast')).toBe('fast');
  });

  test('planBurn derives the default tier from sourceChainDomain', () => {
    expect(planBurn({ ...base, sourceChainDomain: 1 }).minFinalityThreshold).toBe(2000);
    expect(planBurn({ ...base, sourceChainDomain: 6 }).minFinalityThreshold).toBe(1000);
    expect(planBurn({ ...base, sourceChainDomain: 1, transferMode: 'fast' }).minFinalityThreshold).toBe(1000);
  });

  // Source: https://developers.circle.com/stablecoins/usdc-contract-addresses
  test("planBurn uses the testnet chain's own USDC", () => {
    expect(planBurn({ ...base, chainId: 84532 }).burnToken).toBe('0x036CbD53842c5426634e7929541eC2318f3dCF7e');
    expect(planBurn({ ...base, chainId: 421614 }).burnToken).toBe('0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d');
    expect(planBurn({ ...base, chainId: 11155111 }).burnToken).toBe('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238');
    expect(planBurn({ ...base, chainId: 43113 }).burnToken).toBe('0x5425890298aed601595a70AB815c96711a31Bc65');
  });

  test('planBurn refuses an unknown testnet chain without an explicit burnToken', () => {
    expect(() => planBurn({ ...base, chainId: 999999 }))
      .toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
    expect(() => planBurn({ ...base, chainId: 999999 })).toThrow(/pass burnToken explicitly/);
    const burnToken: `0x${string}` = '0x0000000000000000000000000000000000000001';
    expect(planBurn({ ...base, chainId: 999999, burnToken }).burnToken).toBe(burnToken);
  });

  const invalid = expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' });

  test('planBurn derives the default tier from chainId when no domain is given', () => {
    expect(planBurn({ ...base, forwarderContractId: MAINNET_FWD, network: 'mainnet', chainId: 43114 }).minFinalityThreshold).toBe(2000);
    expect(planBurn({ ...base, forwarderContractId: MAINNET_FWD, network: 'mainnet', chainId: 8453 }).minFinalityThreshold).toBe(1000);
    expect(planBurn({ ...base, chainId: 43113 }).minFinalityThreshold).toBe(2000);
  });

  test("planBurn refuses a sourceChainDomain that is not the chain's domain", () => {
    const params = { ...base, forwarderContractId: MAINNET_FWD, network: 'mainnet' as const, chainId: 8453, sourceChainDomain: 1 };
    expect(() => planBurn(params)).toThrow(invalid);
    expect(() => planBurn(params)).toThrow(/sourceChainDomain=1 .*domain 6/);
    expect(() => planBurn({ ...params, sourceChainDomain: 6 })).not.toThrow();
  });

  test('planBurn refuses a chainId from the other network', () => {
    const explicit = {
      ...base,
      burnToken: '0x0000000000000000000000000000000000000001' as `0x${string}`,
      messenger: '0x0000000000000000000000000000000000000002' as `0x${string}`,
    };
    expect(() => planBurn({ ...explicit, chainId: 8453 })).toThrow(invalid);
    expect(() => planBurn({ ...explicit, chainId: 8453 })).toThrow(/mainnet.*testnet/);
    expect(() => planBurn({ ...explicit, forwarderContractId: MAINNET_FWD, chainId: 84532, network: 'mainnet' })).toThrow(invalid);
    expect(() => planBurn({ ...explicit, forwarderContractId: MAINNET_FWD, chainId: 84532, network: 'mainnet' })).toThrow(/testnet.*mainnet/);
  });

  test('planBurn refuses a Fast burn with a zero maxFee', () => {
    expect(() => planBurn({ ...base, maxFee: 0n })).toThrow(invalid);
    expect(() => planBurn({ ...base, maxFee: 0n })).toThrow(/downgrade.*Standard.*resolveMaxFee\(quote\).*1n/);
    expect(() => planBurn({ ...base, maxFee: 0n, transferMode: 'fast' })).toThrow(invalid);
    expect(planBurn({ ...base, maxFee: 1n }).minFinalityThreshold).toBe(1000);
  });

  test('planBurn refuses a negative maxFee', () => {
    for (const transferMode of ['fast', 'standard'] as const) {
      expect(() => planBurn({ ...base, maxFee: -1n, transferMode })).toThrow(invalid);
    }
    expect(() => planBurn({ ...base, maxFee: -1n, sourceChainDomain: 1, transferMode: 'fast' })).toThrow(invalid);
  });

  test('planBurn allows a zero maxFee for Standard and for sources where Circle charges nothing', () => {
    expect(planBurn({ ...base, maxFee: 0n, transferMode: 'standard' }).minFinalityThreshold).toBe(2000);
    expect(planBurn({ ...base, maxFee: 0n, sourceChainDomain: 1 }).minFinalityThreshold).toBe(2000);
    expect(planBurn({ ...base, maxFee: 0n, sourceChainDomain: 1, transferMode: 'fast' }).minFinalityThreshold).toBe(1000);
  });

  test('planBurn refuses the testnet forwarder on mainnet', () => {
    const params = { ...base, network: 'mainnet' as const, chainId: 8453 };
    expect(() => planBurn(params)).toThrow(invalid);
    expect(() => planBurn(params)).toThrow(/testnet forwarder.*permanently stuck.*CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T/);
  });

  test('planBurn refuses the mainnet forwarder on testnet', () => {
    for (const network of [{ network: 'testnet' as const }, {}]) {
      const params = { ...base, ...network, forwarderContractId: MAINNET_FWD };
      expect(() => planBurn(params)).toThrow(invalid);
      expect(() => planBurn(params)).toThrow(/mainnet forwarder.*permanently stuck.*CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ/);
    }
  });

  test("planBurn suggests setting network when the forwarder is the other network's", () => {
    expect(() => planBurn({ ...base, forwarderContractId: MAINNET_FWD })).toThrow(
      /set network: 'mainnet'.*otherwise pass CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ/,
    );
    expect(() => planBurn({ ...base, network: 'mainnet', chainId: 8453 })).toThrow(
      /set network: 'testnet'.*otherwise pass CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T/,
    );
  });

  test('planBurn accepts a custom forwarder contract on either network', () => {
    const forwarderContractId = StrKey.encodeContract(Buffer.alloc(32, 7));
    const expected = `0x${'07'.repeat(32)}`;
    expect(planBurn({ ...base, forwarderContractId }).mintRecipient).toBe(expected);
    expect(planBurn({ ...base, forwarderContractId, network: 'mainnet', chainId: 8453 }).mintRecipient).toBe(expected);
  });

  test('F3: invalid burnToken throws', () => {
    expect(() =>
      planBurn({ amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, burnToken: '0x123' }),
    ).toThrow('Invalid burnToken');
  });

  test('F3: invalid messenger throws', () => {
    expect(() =>
      planBurn({ amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, messenger: 'USDC' as `0x${string}` }),
    ).toThrow('Invalid messenger');
  });

  test('M10: zero amount throws INVALID_BURN_AMOUNT', () => {
    expect(() =>
      planBurn({ amount: 0n, stellarDestination: DEST, forwarderContractId: FWD }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('M10: negative amount throws INVALID_BURN_AMOUNT', () => {
    expect(() =>
      planBurn({ amount: -1n, stellarDestination: DEST, forwarderContractId: FWD }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('M10: amount above MAX_CCTP_AMOUNT throws INVALID_BURN_AMOUNT', () => {
    expect(() =>
      planBurn({ amount: 2n ** 64n, stellarDestination: DEST, forwarderContractId: FWD }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('rejects zero burnToken address with BurnError INVALID_BURN_AMOUNT', () => {
    expect(() =>
      planBurn({ amount: 1000n, stellarDestination: DEST, forwarderContractId: FWD, burnToken: ('0x' + '00'.repeat(20)) as `0x${string}` }),
    ).toThrow(BurnError);
    expect(() =>
      planBurn({ amount: 1000n, stellarDestination: DEST, forwarderContractId: FWD, burnToken: ('0x' + '00'.repeat(20)) as `0x${string}` }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });

  test('rejects zero messenger address with BurnError INVALID_BURN_AMOUNT', () => {
    expect(() =>
      planBurn({ amount: 1000n, stellarDestination: DEST, forwarderContractId: FWD, messenger: ('0x' + '00'.repeat(20)) as `0x${string}` }),
    ).toThrow(BurnError);
    expect(() =>
      planBurn({ amount: 1000n, stellarDestination: DEST, forwarderContractId: FWD, messenger: ('0x' + '00'.repeat(20)) as `0x${string}` }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_BURN_AMOUNT' }));
  });
});

function fakes(overrides?: {
  chainId?: number;
  balance?: bigint;
  allowance?: bigint;
  usdcBalance?: bigint;
  receipt?: { status: string };
}) {
  const writes: string[] = [];
  const publicClient = {
    getChainId: jest.fn(async () => overrides?.chainId ?? 84532),
    getBalance: jest.fn(async () => overrides?.balance ?? 10n ** 16n),
    readContract: jest.fn(async (args: { functionName: string }) => {
      if (args.functionName === 'balanceOf') return overrides?.usdcBalance ?? 5_000_000n;
      if (args.functionName === 'allowance') return overrides?.allowance ?? 0n;
      return 0n;
    }),
    waitForTransactionReceipt: jest.fn(async () => overrides?.receipt ?? { status: 'success' }),
  };
  const walletClient = {
    writeContract: jest.fn(async (args: { functionName: string }) => {
      writes.push(args.functionName);
      const txHash: `0x${string}` = '0xdeadbeef';
      return txHash;
    }),
  };
  return { publicClient, walletClient, writes };
}

describe('executeBurn', () => {
  const account = '0x0000000000000000000000000000000000000001' as `0x${string}`;
  const plan = planBurn({ amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, maxFee: 5000n });

  test('approve-then-burn order', async () => {
    const { publicClient, walletClient, writes } = fakes();
    const result = await executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 });
    expect(writes).toEqual(['approve', 'depositForBurnWithHook']);
    expect(result.burnTxHash).toBe('0xdeadbeef');
  });

  test('skip-approve when allowance sufficient', async () => {
    const { publicClient, walletClient, writes } = fakes({ allowance: 9_999_999n });
    await executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 });
    expect(writes).toEqual(['depositForBurnWithHook']);
  });

  test('chainId mismatch → EVM_CHAIN_PIN', async () => {
    const { publicClient, walletClient, writes } = fakes({ chainId: 1 });
    await expect(
      executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 1 }),
    ).rejects.toThrow(BurnError);
    expect(writes).toEqual([]);
  });

  test('expected 421614 vs actual 84532 → EVM_CHAIN_PIN', async () => {
    const { publicClient, walletClient } = fakes({ chainId: 84532 });
    await expect(
      executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 421614 }),
    ).rejects.toThrow(BurnError);
  });

  test('chainId 99999 + expected 99999 → EVM_CHAIN_PIN (F1 allowlist)', async () => {
    const { publicClient, walletClient, writes } = fakes({ chainId: 99999 });
    await expect(
      executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 99999 }),
    ).rejects.toThrow(BurnError);
    expect(writes).toEqual([]);
  });

  test('getBalance 0n → INSUFFICIENT_GAS', async () => {
    const { publicClient, walletClient } = fakes({ balance: 0n });
    await expect(
      executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 }),
    ).rejects.toThrow(BurnError);
  });

  test('balanceOf 100n → INSUFFICIENT_USDC', async () => {
    const { publicClient, walletClient } = fakes({ usdcBalance: 100n });
    await expect(
      executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 }),
    ).rejects.toThrow(BurnError);
  });

  test("executeBurn refuses a plan addressed to the other network's forwarder", async () => {
    // Explicit mainnet addresses with `network` omitted: planBurn treats it as testnet.
    const testnetAddressed = planBurn({
      amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, maxFee: 5000n,
      burnToken: usdcForChain(8453), messenger: EVM_MAINNET_MESSENGER,
    });
    const mainnetAddressed = planBurn({
      amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: MAINNET_FWD, maxFee: 5000n,
      network: 'mainnet', chainId: 8453,
    });
    const upper = (hex: `0x${string}`): `0x${string}` => `0x${hex.slice(2).toUpperCase()}`;
    const cases = [
      { plan: testnetAddressed, chainId: 8453, network: 'mainnet' as const, message: /testnet forwarder.*on mainnet.*network: 'mainnet'/ },
      { plan: mainnetAddressed, chainId: 84532, network: 'testnet' as const, message: /mainnet forwarder.*on testnet.*network: 'testnet'/ },
      // Either field alone is enough, in any hex case.
      { plan: { ...plan, mintRecipient: upper(mainnetAddressed.mintRecipient) }, chainId: 84532, network: 'testnet' as const, message: /mainnet forwarder/ },
      { plan: { ...plan, destinationCaller: mainnetAddressed.destinationCaller }, chainId: 84532, network: 'testnet' as const, message: /mainnet forwarder/ },
    ];
    for (const c of cases) {
      const { publicClient, walletClient } = fakes({ chainId: c.chainId });
      const run = executeBurn({ publicClient, walletClient, account, plan: c.plan, expectedChainId: c.chainId, network: c.network });
      await expect(run).rejects.toMatchObject({ code: 'INVALID_BURN_AMOUNT', message: expect.stringMatching(c.message) });
      expect(walletClient.writeContract).not.toHaveBeenCalled();
    }
  });

  test('executeBurn reports the burn hash when the receipt times out', async () => {
    for (const cause of ['Timed out while waiting for transaction', 'fetch failed']) {
      const { publicClient, walletClient } = fakes({ allowance: 9_999_999n });
      publicClient.waitForTransactionReceipt.mockRejectedValue(new Error(cause));
      await expect(
        executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 }),
      ).rejects.toMatchObject({
        code: 'BURN_FAILED',
        burnTxHash: '0xdeadbeef',
        message: expect.stringMatching(/0xdeadbeef.*broadcast but not confirmed.*[Dd]o not burn again.*receipt=timeout/),
      });
    }
  });

  test('executeBurn leaves burnTxHash unset when the burn reverted', async () => {
    const { publicClient, walletClient } = fakes({ allowance: 9_999_999n, receipt: { status: 'reverted' } });
    const err = await executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 })
      .then(() => undefined, (e: unknown) => e as BurnError);
    expect(err?.message).toMatch(/0xdeadbeef reverted.*receipt=reverted/);
    expect(err?.burnTxHash).toBeUndefined();
  });

  test('allowance high + receipt reverted → BURN_FAILED', async () => {
    const { publicClient, walletClient } = fakes({ allowance: 9_999_999n, receipt: { status: 'reverted' } });
    await expect(
      executeBurn({ publicClient, walletClient, account, plan, expectedChainId: 84532 }),
    ).rejects.toThrow(BurnError);
  });
});

describe('fast fee sizing and allowance', () => {
  test('resolveMaxFee rounds fractional bps up without floats', () => {
    expect(resolveMaxFee(1_000_000n, 1.34, { bufferBps: 0 })).toBe(134n);
    expect(resolveMaxFee(1_000_000n, 1.35, { bufferBps: 0 })).toBe(135n);
    expect(resolveMaxFee(10_000_000n, 0.123, { bufferBps: 0 })).toBe(123n);
    expect(resolveMaxFee(1_000_001n, 1, { bufferBps: 0 })).toBe(101n);
    expect(resolveMaxFee(1_000_000n, 1.3, { bufferBps: 0 })).toBe(130n);
  });

  test('resolveMaxFee rejects exponent-form bps', () => {
    expect(() => resolveMaxFee(1_000_000n, 1e-7, { bufferBps: 0 })).toThrow(BurnError);
    expect(() => resolveMaxFee(1_000_000n, 1.3, { bufferBps: 1e-7 })).toThrow(BurnError);
  });

  test('refuses a fast burn above the remaining allowance', () => {
    expect(() => { assertWithinFastAllowance(1_000_001n, 1_000_000n); }).toThrow(FastTransferUnavailableError);
    expect(() => { assertWithinFastAllowance(1_000_000n, 1_000_000n); }).not.toThrow();
  });

  test('planBurn enforces fastAllowance only in fast mode', () => {
    const base = { amount: 1_000_000n, stellarDestination: DEST, forwarderContractId: FWD, maxFee: 5000n, fastAllowance: 999_999n };
    expect(() => planBurn({ ...base, transferMode: 'fast' })).toThrow(FastTransferUnavailableError);
    expect(() => planBurn({ ...base, transferMode: 'standard' })).not.toThrow();
  });
});

test('the exported ABIs equal parseAbi of the contract signatures', () => {
  expect(ERC20_ABI).toEqual(
    parseAbi([
      'function approve(address spender, uint256 amount) returns (bool)',
      'function allowance(address owner, address spender) view returns (uint256)',
      'function balanceOf(address account) view returns (uint256)',
    ])
  );
  expect(MESSENGER_ABI).toEqual(
    parseAbi([
      'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
    ])
  );
});
