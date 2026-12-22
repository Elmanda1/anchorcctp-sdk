import type { DeliveryEntry, DeliveryLog, SettledTransfer } from '../types.js';

/** In-memory delivery log, keyed by delivery id (a later record replaces an earlier one). */
export class InMemoryDeliveryLog implements DeliveryLog {
  private readonly entries = new Map<string, DeliveryEntry>();

  private readonly transfers = new Map<string, SettledTransfer>();

  private readonly claims = new Map<string, string>();

  get(id: string): DeliveryEntry | undefined {
    return this.entries.get(id);
  }

  list(): DeliveryEntry[] {
    return [...this.entries.values()];
  }

  record(entry: DeliveryEntry): void {
    this.entries.set(entry.id, { ...entry });
  }

  saveTransfer(id: string, transfer: SettledTransfer): void {
    this.transfers.set(id, transfer);
  }

  getTransfer(id: string): SettledTransfer | undefined {
    return this.transfers.get(id);
  }

  claimAnchorTransaction(anchorTransactionId: string, transferId: string): boolean {
    const holder = this.claims.get(anchorTransactionId);
    if (holder === undefined) this.claims.set(anchorTransactionId, transferId);
    return holder === undefined || holder === transferId;
  }
}
