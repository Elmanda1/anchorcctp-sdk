import { decodeCctpMessage } from '../cctp-message.js';
import { DestinationMintError, InvalidConfigError } from '../errors/index.js';
import type { DestinationMinter } from '../send/index.js';
import {
  EVM_MAINNET_MESSAGE_TRANSMITTER_V2,
  EVM_TESTNET_MESSAGE_TRANSMITTER_V2,
} from '../send/addresses.js';
import { evmDomainForChainId } from './chains.js';

const MESSAGE_TRANSMITTER_ABI = [
  {
    name: 'receiveMessage',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { type: 'bytes', name: 'message' },
      { type: 'bytes', name: 'attestation' },
    ],
    outputs: [
      { type: 'bool', name: 'success' },
    ],
  },
] as const;
const HEX_RE = /^0x(?:[0-9a-fA-F]{2})+$/;
const USED_NONCE = 'Nonce already used';
/** Domain reported in errors raised before the message could be decoded. */
const UNKNOWN_DOMAIN = -1;
const RECEIPT_TIMEOUT_MS = 120_000;

/** Caller-supplied viem-like clients and the destination chain for the EVM minter. */
export interface EvmMinterOptions {
  walletClient: {
    writeContract(a: unknown): Promise<`0x${string}`>;
  };
  publicClient: {
    simulateContract(a: unknown): Promise<{ request: unknown }>;
    waitForTransactionReceipt(a: { hash: `0x${string}`; timeout: number }): Promise<{ status: string }>;
  };
  chainId: number;
}

/** Result of an EVM mint; `alreadyMinted` is set when the nonce was already used (no tx sent). */
export interface EvmMintResult {
  txHash: string;
  alreadyMinted?: boolean;
}

function mintError(domain: number, reason: string, cause?: unknown): DestinationMintError {
  const err = new DestinationMintError(domain, reason);
  if (cause !== undefined) (err as { cause?: unknown }).cause = cause;
  return err;
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Creates a DestinationMinter that calls MessageTransmitterV2.receiveMessage on the pinned EVM transmitter.
 * Errors carry the message's destination domain; domain -1 means unknown (message undecodable or invalid input).
 */
export function createEvmMinter(
  opts: EvmMinterOptions
): DestinationMinter & { mint(message: string, attestation: string): Promise<EvmMintResult> } {
  const { walletClient, publicClient, chainId } = opts;
  const chain = evmDomainForChainId(chainId);
  if (chain === undefined) {
    throw new InvalidConfigError(`chainId=${String(chainId)} is not a known EVM chain for minting`);
  }
  const transmitter = chain.network === 'mainnet' ? EVM_MAINNET_MESSAGE_TRANSMITTER_V2 : EVM_TESTNET_MESSAGE_TRANSMITTER_V2;

  return {
    async mint(message: string, attestation: string): Promise<EvmMintResult> {
      if (!HEX_RE.test(message)) throw mintError(UNKNOWN_DOMAIN, 'message must be non-empty even-length 0x hex');
      if (!HEX_RE.test(attestation)) throw mintError(UNKNOWN_DOMAIN, 'attestation must be non-empty even-length 0x hex');
      let domain: number;
      try {
        domain = decodeCctpMessage(message).destinationDomain;
      } catch (e) {
        throw mintError(UNKNOWN_DOMAIN, 'message is not a CCTP v2 message', e);
      }
      if (domain !== chain.domain) {
        throw mintError(
          domain,
          `message is for domain ${String(domain)} but chainId=${String(chainId)} is domain ${String(chain.domain)}`
        );
      }
      let request: unknown;
      try {
        ({ request } = await publicClient.simulateContract({
          address: transmitter,
          abi: MESSAGE_TRANSMITTER_ABI,
          functionName: 'receiveMessage',
          args: [message, attestation],
        }));
      } catch (e) {
        if (reasonOf(e).includes(USED_NONCE)) return { txHash: '', alreadyMinted: true };
        throw mintError(domain, 'receiveMessage simulation failed', e);
      }
      let hash: `0x${string}`;
      try {
        hash = await walletClient.writeContract(request);
      } catch (e) {
        throw mintError(domain, 'receiveMessage submission failed', e);
      }
      let status: string;
      try {
        ({ status } = await publicClient.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS }));
      } catch (e) {
        throw mintError(domain, `receipt not confirmed for ${hash}`, e);
      }
      if (status !== 'success') throw mintError(domain, `receiveMessage reverted in ${hash}`);
      return { txHash: hash };
    },
  };
}
