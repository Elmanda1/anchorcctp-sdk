import type { DecodedHookData } from '../hooks/index.js';

export interface ReceivingPayload {
  burnTxHash: string;
  status: string;
  attempt?: number;
  elapsedTimeMs?: number;
  sourceDomain?: number;
}

export interface SettledPayload {
  amount: bigint;
  dust: bigint;
  txHash: string;
  sourceDomain?: number;
  destinationAddress?: string;
  timestamp?: string;
  /** Source-chain burn transaction this settlement credits, so listeners can correlate without guessing. */
  burnTxHash?: string;
  /** hookData decoded from the attested frame; carries the optional AnchorCCTP metadata such as anchorTransactionId. */
  hook?: DecodedHookData;
}

export interface DustCollectedPayload {
  amount: bigint;
  collector: string;
  burnTxHash?: string;
}

export interface ErrorPayload {
  error: unknown;
  burnTxHash?: string;
}

/** Payload of `onDegraded`, the spec's `transfer.degraded` event. */
export interface DegradedPayload {
  burnTxHash: string;
  sourceDomain?: number;
  reason: string;
}

export interface SendBurnedPayload {
  idempotencyKey: string;
  burnTxHash: string;
  destinationDomain: number;
  cctpAmount: bigint;
  dustStroops: bigint;
}

export interface SendAttestedPayload {
  idempotencyKey: string;
  burnTxHash: string;
  destinationDomain: number;
  message: string;
}

export interface AnchorCCTPEvents {
  onReceiving: ReceivingPayload;
  onSettled: SettledPayload;
  onDustCollected: DustCollectedPayload;
  onError: ErrorPayload;
  /** The spec's `transfer.degraded` event: Iris reported `insufficient_fee`, `amount_above_max` or `insufficient_allowance_available`, so the Fast burn is delayed or downgraded to Standard. Fires at most once per receive(). */
  onDegraded: DegradedPayload;
  onSendBurned: SendBurnedPayload;
  onSendAttested: SendAttestedPayload;
}

export type EventKey = keyof AnchorCCTPEvents;
export type EventHandler<K extends EventKey> = (payload: AnchorCCTPEvents[K]) => void;

export interface AnchorCCTPEventEmitter {
  on<K extends EventKey>(event: K, handler: EventHandler<K>): this;
  once<K extends EventKey>(event: K, handler: EventHandler<K>): this;
  off<K extends EventKey>(event: K, handler: EventHandler<K>): this;
  emit<K extends EventKey>(event: K, payload: AnchorCCTPEvents[K]): boolean;
}

interface ListenerWrapper {
  fn: (payload: unknown) => void;
  once: boolean;
}

/**
 * Creates a strongly-typed lifecycle event emitter for AnchorCCTP.
 * Universal zero-dependency implementation compatible with Node, browsers, and Edge runtimes.
 */
export function createEventEmitter(onWarn?: (msg: string) => void): AnchorCCTPEventEmitter {
  const listeners = new Map<EventKey, ListenerWrapper[]>();

  const typedEmitter: AnchorCCTPEventEmitter = {
    on<K extends EventKey>(event: K, handler: EventHandler<K>) {
      const list = listeners.get(event) ?? [];
      if (list.length >= 10) {
        onWarn?.(`[AnchorCCTP] ${event} has ${String(list.length + 1)} listeners — possible leak`);
      }
      list.push({ fn: handler as (payload: unknown) => void, once: false });
      listeners.set(event, list);
      return typedEmitter;
    },
    once<K extends EventKey>(event: K, handler: EventHandler<K>) {
      const list = listeners.get(event) ?? [];
      if (list.length >= 10) {
        onWarn?.(`[AnchorCCTP] ${event} has ${String(list.length + 1)} listeners — possible leak`);
      }
      list.push({ fn: handler as (payload: unknown) => void, once: true });
      listeners.set(event, list);
      return typedEmitter;
    },
    off<K extends EventKey>(event: K, handler: EventHandler<K>) {
      const list = listeners.get(event);
      if (list) {
        listeners.set(
          event,
          list.filter((wrapper) => wrapper.fn !== (handler as (payload: unknown) => void))
        );
      }
      return typedEmitter;
    },
    emit<K extends EventKey>(event: K, payload: AnchorCCTPEvents[K]): boolean {
      const list = listeners.get(event);
      if (!list || list.length === 0) {
        return false;
      }
      const copy = [...list];
      listeners.set(
        event,
        list.filter((w) => !w.once)
      );
      for (const wrapper of copy) {
        try {
          wrapper.fn(payload);
        } catch {
          // N2: per-listener try/catch — one thrower never breaks others
        }
      }
      return true;
    },
  };

  return typedEmitter;
}
