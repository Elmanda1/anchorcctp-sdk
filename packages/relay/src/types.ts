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
  /** Positive integer as a decimal string. Base units: 7-decimal Stellar units for inbound (minted amount), 6-decimal CCTP units for outbound (burn amount). */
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

/** How the relay authenticates to the Anchor Platform Platform API: `X-Api-Key` or `Authorization: Bearer`. */
export interface SepAuth {
  type: 'api_key' | 'jwt';
  /** The resolved key or JWT, never the env var name. */
  secret: string;
}

/** The anchor's SEP-6/24 target: Anchor Platform's JSON-RPC, or the anchor's own signed callback URL. */
export type SepRoute =
  | { id: string; adapter: 'anchor-platform'; url: string; auth: SepAuth; /** Stellar G... issuer of the USDC the anchor pays out; a deposit must be denominated in `stellar:USDC:<issuer>`. */ usdcIssuer: string }
  | { id: string; adapter: 'callback'; url: string; secret: string };

/** Validated relay configuration with secrets already resolved. */
export interface RelayConfig {
  routes: WebhookRoute[];
  /** Optional SEP-6/24 target for inbound transfers that carry an anchorTransactionId. */
  sep?: SepRoute;
  logger?: Logger;
  /** Injection point for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Delivery history; defaults to an in-memory log. */
  log?: DeliveryLog;
  /** Schedules retries; defaults to unref'd `setTimeout`. Returns a cancel function. */
  scheduler?: Scheduler;
  /** Clock in epoch milliseconds; defaults to `Date.now`. */
  now?: () => number;
  /** Jitter source in [0, 1); defaults to `Math.random`. */
  random?: () => number;
}

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): () => void;
}

/** pending -> delivered | retrying (nextAttemptAt) -> dead. */
export type DeliveryStatus = 'pending' | 'delivered' | 'retrying' | 'dead';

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
  /** ISO time of the next scheduled attempt, while `retrying`. */
  nextAttemptAt?: string;
  at: string;
}

/** Delivery history plus the transfer payloads needed to resume retries. */
export interface DeliveryLog {
  get(id: string): DeliveryEntry | undefined;
  list(): DeliveryEntry[];
  record(entry: DeliveryEntry): void;
  /** Keeps the payload so a retry can resume after a restart. It holds no secrets. */
  saveTransfer(id: string, transfer: SettledTransfer): void;
  getTransfer(id: string): SettledTransfer | undefined;
  /**
   * Records that `transferId` is the one transfer allowed to settle Anchor Platform transaction `anchorTransactionId`.
   * Returns true for the first claim and for a repeat by the same transfer; false when another transfer holds it.
   * The claim must outlive a restart.
   */
  claimAnchorTransaction(anchorTransactionId: string, transferId: string): boolean;
}
