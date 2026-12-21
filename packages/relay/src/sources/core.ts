import type { AnchorCCTPEventEmitter, DecodedHookData, Logger, ReceiveResult, SendResult } from '@anchor-cctp/core-sdk';
import { decodeHookData } from '@anchor-cctp/core-sdk';
import { toSettledTransfer } from '../normalize.js';
import type { Relay } from '../relay.js';

type Ingestor = Pick<Relay, 'ingest'>;

/** Ingests a settled `receive()` result (inbound). This is the exact path: the result carries the hook, so an anchorTransactionId reaches the SEP trigger. */
export function ingestReceiveResult(
  relay: Ingestor,
  args: { sourceDomain: number; burnTxHash: string; recipient: string; result: ReceiveResult; settledAt?: Date },
): Promise<void> {
  return relay.ingest(toSettledTransfer({ direction: 'inbound', sourceDomain: args.sourceDomain, burnTxHash: args.burnTxHash, recipient: args.recipient, result: args.result, settledAt: args.settledAt ?? new Date() }));
}

/**
 * Ingests a completed `send()` result with `status: 'minted'` (outbound). Core emits no minted event, so the caller hands the result over.
 * Rejects with `NormalizeError` for a result that is not minted yet.
 */
export function ingestSendResult(relay: Ingestor, args: { result: SendResult; recipient: string; hook?: DecodedHookData; settledAt?: Date }): Promise<void> {
  try {
    return relay.ingest(toSettledTransfer({ direction: 'outbound', recipient: args.recipient, result: args.result, settledAt: args.settledAt ?? new Date(), ...(args.hook && { hook: args.hook }) }));
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error('invalid send result'));
  }
}

/**
 * Subscribes to a core emitter's `onSettled` and relays each settled receive as an inbound transfer.
 * `onSettled` carries neither the burn tx hash nor the hook, so the burn is taken from the matching `onReceiving` and only when
 * exactly one receive for that source domain is in flight; otherwise the event is logged and dropped rather than guessed.
 * Transfers relayed this way have an empty hook, so they never trigger SEP; use `ingestReceiveResult` for that.
 * Returns a function that unsubscribes.
 */
export function watchCore(emitter: AnchorCCTPEventEmitter, relay: Ingestor, opts: { logger?: Logger } = {}): () => void {
  const inFlight = new Map<number, Set<string>>();
  const forget = (burnTxHash: string): void => {
    for (const set of inFlight.values()) set.delete(burnTxHash);
  };

  const onReceiving = (p: { burnTxHash: string; sourceDomain?: number }): void => {
    if (p.sourceDomain === undefined) return;
    const set = inFlight.get(p.sourceDomain) ?? new Set<string>();
    set.add(p.burnTxHash);
    inFlight.set(p.sourceDomain, set);
  };
  const onError = (p: { burnTxHash?: string }): void => {
    if (p.burnTxHash !== undefined) forget(p.burnTxHash);
  };
  const onSettled = (p: { amount: bigint; txHash: string; sourceDomain?: number; destinationAddress?: string; timestamp?: string }): void => {
    const pending = p.sourceDomain === undefined ? undefined : inFlight.get(p.sourceDomain);
    const [burnTxHash] = pending ?? [];
    if (p.sourceDomain === undefined || p.destinationAddress === undefined || pending?.size !== 1 || burnTxHash === undefined) {
      opts.logger?.warn('core onSettled dropped: cannot tell which burn it settled', { txHash: p.txHash, inFlightForDomain: pending?.size ?? 0 });
      return;
    }
    forget(burnTxHash);
    const settledAt = p.timestamp !== undefined && !Number.isNaN(Date.parse(p.timestamp)) ? new Date(p.timestamp) : new Date();
    const transfer = toSettledTransfer({
      direction: 'inbound',
      sourceDomain: p.sourceDomain,
      burnTxHash,
      recipient: p.destinationAddress,
      result: { settled: true, txHash: p.txHash, amount: p.amount, hook: decodeHookData('0x') },
      settledAt,
    });
    relay.ingest(transfer).catch((e: unknown) => {
      opts.logger?.warn('core onSettled could not be relayed', { burnTxHash, error: e instanceof Error ? e.name : 'unknown' });
    });
  };

  emitter.on('onReceiving', onReceiving);
  emitter.on('onError', onError);
  emitter.on('onSettled', onSettled);
  return () => {
    emitter.off('onReceiving', onReceiving);
    emitter.off('onError', onError);
    emitter.off('onSettled', onSettled);
  };
}
