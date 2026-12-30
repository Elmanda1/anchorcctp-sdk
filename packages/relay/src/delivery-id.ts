import { createHash } from 'node:crypto';

/** Delivery id = sha256(`transferId:routeId`) in hex, so restarts and duplicate sources never make a second logical delivery. */
export function deliveryIdFor(transferId: string, routeId: string): string {
  return createHash('sha256').update(`${transferId}:${routeId}`).digest('hex');
}
