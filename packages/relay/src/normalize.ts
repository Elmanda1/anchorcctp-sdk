import type { DecodedHookData, ReceiveResult, SendResult } from '@anchor-cctp/core-sdk';
import type { SettledTransfer, WireHookMetadata } from './types.js';

/** CCTP domain id of Stellar. */
const STELLAR_DOMAIN = 27;

export class NormalizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NormalizeError';
  }
}

export type NormalizeInput =
  | {
      direction: 'inbound';
      sourceDomain: number;
      burnTxHash: string;
      recipient: string;
      /** Only the settled flag, mint tx, amount and hook are read, so a core `onSettled` payload can stand in for a full result. */
      result: Pick<ReceiveResult, 'settled' | 'txHash' | 'amount' | 'hook'>;
      settledAt: Date;
    }
  | {
      direction: 'outbound';
      recipient: string;
      result: SendResult;
      settledAt: Date;
      /** Defaults to an empty hook (`0x`). */
      hook?: DecodedHookData;
    };

const hex = (b: Uint8Array): string => `0x${Buffer.from(b).toString('hex')}`;

function wireMetadata(m: NonNullable<DecodedHookData['metadata']>): WireHookMetadata {
  const out: WireHookMetadata = {};
  if (m.memo) {
    switch (m.memo.type) {
      case 'text':
        out.memo = { type: 'text', value: m.memo.value };
        break;
      case 'id':
        out.memo = { type: 'id', value: m.memo.value.toString() };
        break;
      case 'hash':
        out.memo = { type: 'hash', value: hex(m.memo.value) };
        break;
      default: {
        const _exhaustive: never = m.memo;
        return _exhaustive;
      }
    }
  }
  if (m.anchorTransactionId !== undefined) out.anchorTransactionId = m.anchorTransactionId;
  if (m.routeId !== undefined) out.routeId = m.routeId;
  if (m.opaque) out.opaque = hex(m.opaque);
  return out;
}

function wireHook(hook: DecodedHookData | undefined): SettledTransfer['hook'] {
  if (!hook) return { raw: '0x' };
  return hook.metadata ? { raw: hook.raw, metadata: wireMetadata(hook.metadata) } : { raw: hook.raw };
}

/** Maps a settled core receive() or send() result to the relay's `SettledTransfer`. Pure; amounts are decimal strings. */
export function toSettledTransfer(input: NormalizeInput): SettledTransfer {
  const settledAt = input.settledAt.toISOString();
  if (input.direction === 'inbound') {
    if (!input.result.settled) {
      throw new NormalizeError(`Inbound transfer ${input.burnTxHash} is not settled; only settled receives can be relayed.`);
    }
    return {
      transferId: input.burnTxHash,
      direction: 'inbound',
      sourceDomain: input.sourceDomain,
      destinationDomain: STELLAR_DOMAIN,
      sourceTxHash: input.burnTxHash,
      settlementTxHash: input.result.txHash,
      amount: input.result.amount.toString(),
      recipient: input.recipient,
      hook: wireHook(input.result.hook),
      settledAt,
    };
  }
  const { result } = input;
  if (result.status !== 'minted' || result.mintTxHash === undefined) {
    throw new NormalizeError(`Outbound transfer ${result.burnTxHash} is not minted yet (status ${result.status}); relay it once the mint lands.`);
  }
  return {
    transferId: result.burnTxHash,
    direction: 'outbound',
    sourceDomain: STELLAR_DOMAIN,
    destinationDomain: result.destinationDomain,
    sourceTxHash: result.burnTxHash,
    settlementTxHash: result.mintTxHash,
    amount: result.cctpAmount.toString(),
    recipient: input.recipient,
    hook: wireHook(input.hook),
    settledAt,
  };
}
