import type { AnchorCCTPEventEmitter, DecodedHookData, Logger, ReceiveResult, SendResult, SettledPayload } from '@anchor-cctp/core-sdk';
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
 * `onSettled` carries the burn tx hash and the decoded hook, so each settlement maps to its own burn and an
 * anchorTransactionId reaches the router; the SEP binding check (get_transaction against the settled amount and
 * recipient) is what protects that path. An event missing the burn hash, source domain or destination is logged
 * (tx hash only) and dropped rather than guessed.
 * Returns a function that unsubscribes.
 */
export function watchCore(emitter: AnchorCCTPEventEmitter, relay: Ingestor, opts: { logger?: Logger } = {}): () => void {
  const onSettled = (p: SettledPayload): void => {
    if (p.burnTxHash === undefined || p.sourceDomain === undefined || p.destinationAddress === undefined) {
      opts.logger?.warn('core onSettled dropped: it does not identify the burn it settled', { txHash: p.txHash });
      return;
    }
    const burnTxHash = p.burnTxHash;
    const settledAt = p.timestamp !== undefined && !Number.isNaN(Date.parse(p.timestamp)) ? new Date(p.timestamp) : new Date();
    const transfer = toSettledTransfer({
      direction: 'inbound',
      sourceDomain: p.sourceDomain,
      burnTxHash,
      recipient: p.destinationAddress,
      result: { settled: true, txHash: p.txHash, amount: p.amount, hook: p.hook ?? decodeHookData('0x') },
      settledAt,
    });
    relay.ingest(transfer).catch((e: unknown) => {
      opts.logger?.warn('core onSettled could not be relayed', { burnTxHash, error: e instanceof Error ? e.name : 'unknown' });
    });
  };

  emitter.on('onSettled', onSettled);
  return () => {
    emitter.off('onSettled', onSettled);
  };
}
