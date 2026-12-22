import type { WireHookMetadata } from '@anchor-cctp/relay';
import { baseExplorerTxUrl } from '../wallet/evm';
import type { DemoNetwork } from '../wallet/evm';
import { formatUnits } from './outboundMachine';
import type { RelayDelivery } from '../../server/kv';

const STELLAR_DOMAIN = 27;
const BASE_DOMAIN = 6;
const FEED_CAP = 50;

/**
 * Inbound amounts are the minted Stellar amount (7 decimals); outbound amounts are the CCTP burn
 * amount (6 decimals).
 */
export function formatRelayAmount(amount: string, direction: 'inbound' | 'outbound'): string {
  return formatUnits(amount, direction === 'inbound' ? 7 : 6);
}

export interface DetailRow {
  label: string;
  value: string;
}

/** The decoded hookData metadata as label/value rows: memo first, then the anchor id and the rest. */
export function hookDetails(metadata: WireHookMetadata | undefined): DetailRow[] {
  if (!metadata) return [];
  const rows: DetailRow[] = [];
  if (metadata.memo) {
    rows.push({ label: metadata.memo.type === 'text' ? 'Memo' : `Memo (${metadata.memo.type})`, value: metadata.memo.value });
  }
  if (metadata.anchorTransactionId !== undefined) rows.push({ label: 'Anchor transaction', value: metadata.anchorTransactionId });
  if (metadata.routeId !== undefined) rows.push({ label: 'Route', value: metadata.routeId });
  if (metadata.opaque !== undefined) rows.push({ label: 'Opaque data', value: metadata.opaque });
  return rows;
}

/** Explorer URL for a transaction on `domain`, or null where the demo has no explorer for that chain. */
export function txLink(domain: number, hash: string, network: DemoNetwork | null): string | null {
  if (network === null) return null;
  if (domain === STELLAR_DOMAIN) {
    return `https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : 'testnet'}/tx/${hash}`;
  }
  if (domain === BASE_DOMAIN) return baseExplorerTxUrl(network, hash);
  return null;
}

export function shortHash(h: string): string {
  return h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

/** A snapshot is the whole truth: it replaces what the feed held. */
export function mergeSnapshot(snapshot: RelayDelivery[]): RelayDelivery[] {
  return snapshot.slice(0, FEED_CAP);
}

/** Adds a streamed delivery at the top unless that webhook-id is already shown. */
export function applyDelivery(list: RelayDelivery[], next: RelayDelivery): RelayDelivery[] {
  if (list.some((d) => d.webhookId === next.webhookId)) return list;
  return [next, ...list].slice(0, FEED_CAP);
}
