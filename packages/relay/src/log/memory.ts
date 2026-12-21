import type { DeliveryEntry, DeliveryLog } from '../types.js';

/** In-memory delivery log, keyed by delivery id (a later record replaces an earlier one). */
export class InMemoryDeliveryLog implements DeliveryLog {
  private readonly entries = new Map<string, DeliveryEntry>();

  get(id: string): DeliveryEntry | undefined {
    return this.entries.get(id);
  }

  list(): DeliveryEntry[] {
    return [...this.entries.values()];
  }

  record(entry: DeliveryEntry): void {
    this.entries.set(entry.id, { ...entry });
  }
}
