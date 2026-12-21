import type { Logger } from '@anchor-cctp/core-sdk';

/** JSON-safe form of core's `Memo`: ids are decimal strings, hashes are 0x-hex. */
export type WireMemo =
  | { type: 'text'; value: string }
  | { type: 'id'; value: string }
  | { type: 'hash'; value: string };

/** JSON-safe form of core's `HookMetadata` (bigint and bytes become strings). */
export interface WireHookMetadata {
  memo?: WireMemo;
  anchorTransactionId?: string;
  routeId?: string;
  /** 0x-hex of the opaque bytes. */
  opaque?: string;
}

/** A transfer that has settled on its destination chain; the payload of a `cctp.transfer.settled` webhook. */
export interface SettledTransfer {
  /** Stable id of the logical transfer (the burn tx hash), shared by every source that reports it. */
  transferId: string;
  direction: 'inbound' | 'outbound';
  sourceDomain: number;
  destinationDomain: number;
  sourceTxHash: string;
  settlementTxHash: string;
  /** Positive integer in the smallest unit, as a decimal string. */
  amount: string;
  recipient: string;
  hook: { metadata?: WireHookMetadata; raw: string };
  /** ISO-8601 UTC timestamp. */
  settledAt: string;
}

/** A webhook destination. `secret` is the resolved `whsec_` value, never the env var name. */
export interface WebhookRoute {
  id: string;
  url: string;
  secret: string;
}

/** Validated relay configuration with secrets already resolved. */
export interface RelayConfig {
  routes: WebhookRoute[];
  logger?: Logger;
  /** Injection point for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

export type DeliveryStatus = 'delivered' | 'failed';

/** One delivery attempt record. Holds no headers and no secrets. */
export interface DeliveryEntry {
  /** hash(transferId:routeId). */
  id: string;
  transferId: string;
  routeId: string;
  status: DeliveryStatus;
  attempts: number;
  statusCode?: number;
  error?: string;
  at: string;
}

/** Delivery history. In-memory today; a persistent implementation replaces it behind this interface. */
export interface DeliveryLog {
  get(id: string): DeliveryEntry | undefined;
  list(): DeliveryEntry[];
  record(entry: DeliveryEntry): void;
}
