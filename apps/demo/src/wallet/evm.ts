/** The slice of EIP-1193 this demo uses (MetaMask and friends inject it as `window.ethereum`). */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
}

export type DemoNetwork = 'testnet' | 'mainnet';

export interface EvmChain {
  chainId: number;
  hexChainId: string;
  name: string;
  explorer: string;
}

const CHAINS: Record<DemoNetwork, EvmChain> = {
  testnet: { chainId: 84532, hexChainId: '0x14a34', name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org' },
  mainnet: { chainId: 8453, hexChainId: '0x2105', name: 'Base', explorer: 'https://basescan.org' },
};

/** The Base chain the destination mint must run on for this demo network. */
export function evmChainFor(network: DemoNetwork): EvmChain {
  return CHAINS[network];
}

/** Block-explorer link for a Base transaction hash. */
export function baseExplorerTxUrl(network: DemoNetwork, txHash: string): string {
  return `${CHAINS[network].explorer}/tx/${txHash}`;
}

/** The injected wallet, when one exists. */
export function injectedEvmProvider(): Eip1193Provider | undefined {
  return (globalThis as { ethereum?: Eip1193Provider }).ethereum;
}

function wrongChain(chain: EvmChain): Error {
  return new Error(
    `${chain.name} (chain ${String(chain.chainId)}) is required: switch your wallet to ${chain.name} and try again.`,
  );
}

async function currentChainId(provider: Eip1193Provider): Promise<number> {
  const raw = await provider.request({ method: 'eth_chainId' });
  return typeof raw === 'string' ? Number.parseInt(raw, 16) : Number.NaN;
}

/**
 * Asks the wallet for an account and makes sure it is on the demo network's Base chain,
 * requesting a chain switch when it is not. Refuses with an actionable message otherwise.
 */
export async function connectEvmWallet(
  provider: Eip1193Provider | undefined,
  network: DemoNetwork,
): Promise<{ address: `0x${string}`; chainId: number }> {
  if (!provider) {
    throw new Error('No EVM wallet found: install MetaMask (or another EIP-1193 wallet) and reload the page.');
  }
  const chain = CHAINS[network];
  const accounts = await provider.request({ method: 'eth_requestAccounts' });
  const address = Array.isArray(accounts) && typeof accounts[0] === 'string' ? accounts[0] : '';
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error('Your EVM wallet shared no account: unlock it, approve this site, and try again.');
  }
  if ((await currentChainId(provider)) !== chain.chainId) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.hexChainId }] });
    } catch {
      throw wrongChain(chain);
    }
    if ((await currentChainId(provider)) !== chain.chainId) throw wrongChain(chain);
  }
  return { address: address as `0x${string}`, chainId: chain.chainId };
}

export interface BaseMintResult {
  txHash?: string;
  alreadyMinted?: boolean;
}

/** The mint code never arrived, so nothing was signed or sent. */
export class MintCodeUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Could not load the mint code: check your connection and try again. Nothing was sent.', { cause });
    this.name = 'MintCodeUnavailableError';
  }
}

// viem is loaded on demand so that importing the small helpers above does not download it.
async function loadMint() {
  try {
    const mint = await import('./evmMint');
    await mint.loadMinter();
    return mint;
  } catch (cause) {
    throw new MintCodeUnavailableError(cause);
  }
}

/** Starts downloading the mint code ahead of the click; a later `mintOnBase` reports any failure. */
export function preloadMint(): void {
  void loadMint().catch(() => undefined);
}

/**
 * Mints the attested transfer on Base from the user's own EVM wallet through core's
 * `createEvmMinter` (pinned MessageTransmitterV2, chain allow-list, "Nonce already used"
 * reported as `alreadyMinted`). The server never sees this transaction.
 */
export async function mintOnBase(
  provider: Eip1193Provider | undefined,
  network: DemoNetwork,
  message: string,
  attestation: string,
): Promise<BaseMintResult> {
  const { address, chainId } = await connectEvmWallet(provider, network);
  if (!provider) throw new Error('No EVM wallet found.');
  const { mintWithViem } = await loadMint();
  return mintWithViem({ provider, network, address, chainId, message, attestation });
}
