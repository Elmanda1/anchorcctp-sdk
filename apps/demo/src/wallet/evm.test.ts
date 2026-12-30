import { beforeAll, describe, it, expect } from 'vitest';
import {
  evmChainFor,
  connectEvmWallet,
  mintOnBase,
  baseExplorerTxUrl,
  type Eip1193Provider,
} from './evm.js';

const ACCOUNT = '0x' + 'a1'.repeat(20);
const TX = '0x' + '22'.repeat(32);

/** Hand-written EIP-1193 provider: records requests, answers from a method table. */
function fakeProvider(
  chainHex: string,
  handlers: Record<string, (params: unknown) => unknown> = {},
): Eip1193Provider & { calls: { method: string; params?: unknown }[]; chain: () => string } {
  let chain = chainHex;
  const calls: { method: string; params?: unknown }[] = [];
  const table: Record<string, (params: unknown) => unknown> = {
    eth_requestAccounts: () => [ACCOUNT],
    eth_accounts: () => [ACCOUNT],
    eth_chainId: () => chain,
    wallet_switchEthereumChain: (p) => {
      chain = (p as { chainId: string }[])[0]?.chainId ?? chain;
      return null;
    },
    ...handlers,
  };
  return {
    calls,
    chain: () => chain,
    async request(args) {
      calls.push(args);
      const h = table[args.method];
      if (!h) throw new Error(`unexpected ${args.method}`);
      return h(args.params);
    },
  };
}

// Minimal CCTP v2 frame (376 bytes) whose destinationDomain (offset 8) is Base (6).
function messageFor(domain: number): string {
  const buf = new Uint8Array(376);
  new DataView(buf.buffer).setUint32(0, 1);
  new DataView(buf.buffer).setUint32(4, 27);
  new DataView(buf.buffer).setUint32(8, domain);
  return '0x' + Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}
const ATT = '0x' + 'dd'.repeat(65);

describe('evmChainFor', () => {
  it('maps the demo network to its Base chain', () => {
    expect(evmChainFor('testnet')).toMatchObject({ chainId: 84532, hexChainId: '0x14a34' });
    expect(evmChainFor('mainnet')).toMatchObject({ chainId: 8453, hexChainId: '0x2105' });
  });
  it('builds explorer links per network', () => {
    expect(baseExplorerTxUrl('testnet', TX)).toBe(`https://sepolia.basescan.org/tx/${TX}`);
    expect(baseExplorerTxUrl('mainnet', TX)).toBe(`https://basescan.org/tx/${TX}`);
  });
});

describe('connectEvmWallet', () => {
  it('requests accounts and returns the first one when already on the right chain', async () => {
    const p = fakeProvider('0x14a34');
    await expect(connectEvmWallet(p, 'testnet')).resolves.toEqual({ address: ACCOUNT, chainId: 84532 });
    expect(p.calls.map((c) => c.method)).toEqual(['eth_requestAccounts', 'eth_chainId']);
  });

  it('switches to Base Sepolia when the wallet is on another chain', async () => {
    const p = fakeProvider('0x1');
    const r = await connectEvmWallet(p, 'testnet');
    expect(r.chainId).toBe(84532);
    expect(p.calls).toContainEqual({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
  });

  it('refuses with an actionable message when the user rejects the switch', async () => {
    const p = fakeProvider('0x1', {
      wallet_switchEthereumChain: () => {
        throw Object.assign(new Error('User rejected'), { code: 4001 });
      },
    });
    await expect(connectEvmWallet(p, 'mainnet')).rejects.toThrow(/Base.*8453.*switch/i);
  });

  it('refuses when the wallet still reports the wrong chain after the switch', async () => {
    const p = fakeProvider('0x1', { wallet_switchEthereumChain: () => null });
    await expect(connectEvmWallet(p, 'testnet')).rejects.toThrow(/Base Sepolia/);
  });

  it('refuses when no account is shared and when no wallet is installed', async () => {
    await expect(connectEvmWallet(fakeProvider('0x14a34', { eth_requestAccounts: () => [] }), 'testnet')).rejects.toThrow(
      /account/i,
    );
    await expect(connectEvmWallet(undefined, 'testnet')).rejects.toThrow(/MetaMask|EVM wallet/i);
  });
});

describe('mintOnBase', () => {
  // mintOnBase loads viem and core's minter on demand; loading them here keeps that out of the first test's time limit.
  beforeAll(() => Promise.all([import('./evmMint.js'), import('@anchor-cctp/core-sdk/evm')]), 60_000);

  it('refuses to mint a message that is not for Base, before any signature', async () => {
    const p = fakeProvider('0x14a34');
    await expect(mintOnBase(p, 'testnet', messageFor(3), ATT)).rejects.toThrow(/domain/i);
    expect(p.calls.some((c) => c.method === 'eth_sendTransaction')).toBe(false);
  });

  it('simulates then sends receiveMessage from the user wallet and returns the hash', async () => {
    const p = fakeProvider('0x14a34', {
      eth_call: () => '0x' + '00'.repeat(31) + '01',
      eth_sendTransaction: () => TX,
      eth_getTransactionReceipt: () => ({
        transactionHash: TX,
        blockHash: '0x' + '33'.repeat(32),
        blockNumber: '0x10',
        transactionIndex: '0x0',
        from: ACCOUNT,
        to: '0x' + '44'.repeat(20),
        cumulativeGasUsed: '0x5208',
        gasUsed: '0x5208',
        effectiveGasPrice: '0x1',
        contractAddress: null,
        logs: [],
        logsBloom: '0x' + '00'.repeat(256),
        status: '0x1',
        type: '0x2',
      }),
      eth_blockNumber: () => '0x10',
    });
    const r = await mintOnBase(p, 'testnet', messageFor(6), ATT);
    expect(r).toEqual({ txHash: TX });
    const sent = p.calls.find((c) => c.method === 'eth_sendTransaction');
    expect((sent?.params as { from: string }[])[0]?.from.toLowerCase()).toBe(ACCOUNT);
  });

  it('reports an already-used nonce as alreadyMinted without sending a transaction', async () => {
    const p = fakeProvider('0x14a34', {
      eth_call: () => {
        throw new Error('execution reverted: Nonce already used');
      },
    });
    const r = await mintOnBase(p, 'testnet', messageFor(6), ATT);
    expect(r.alreadyMinted).toBe(true);
    expect(p.calls.some((c) => c.method === 'eth_sendTransaction')).toBe(false);
  });
});
