import { createPublicClient, createWalletClient, custom } from 'viem';
import { base, baseSepolia } from 'viem/chains';
import type { BaseMintResult, DemoNetwork, Eip1193Provider } from './evm';

/** The viem half of `mintOnBase`, for a wallet already connected to the right Base chain. */
export async function mintWithViem({
  provider,
  network,
  address,
  chainId,
  message,
  attestation,
}: {
  provider: Eip1193Provider;
  network: DemoNetwork;
  address: `0x${string}`;
  chainId: number;
  message: string;
  attestation: string;
}): Promise<BaseMintResult> {
  // Core's CCTP message codec uses the Node global `Buffer`; browsers have none.
  if (typeof (globalThis as { Buffer?: unknown }).Buffer === 'undefined') {
    const { Buffer } = await import('buffer');
    (globalThis as { Buffer?: unknown }).Buffer = Buffer;
  }
  const { createEvmMinter } = await import('@anchor-cctp/core-sdk/evm');
  const chain = network === 'mainnet' ? base : baseSepolia;
  const transport = custom(provider);
  const walletClient = createWalletClient({ account: address, chain, transport });
  const publicClient = createPublicClient({ chain, transport });
  const minter = createEvmMinter({
    walletClient: walletClient,
    publicClient: publicClient,
    chainId,
  });
  // `DestinationMinter.mint` is declared narrower than the EVM minter's real result.
  const result = (await minter.mint(message, attestation)) as { txHash: string; alreadyMinted?: boolean };
  return result.alreadyMinted ? { alreadyMinted: true } : { txHash: result.txHash };
}
