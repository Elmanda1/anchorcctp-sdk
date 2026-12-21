import type { SepRoute, SettledTransfer, WebhookRoute } from './types.js';

export type DispatchTarget = { kind: 'webhook'; route: WebhookRoute } | { kind: 'sep'; route: SepRoute };

/**
 * Pure routing. An inbound transfer that carries an anchorTransactionId goes to the configured SEP route;
 * everything else (no anchorTransactionId, any outbound transfer, no SEP route) goes to the webhook routes.
 * Outbound transfers never reach Anchor Platform: `notify_onchain_funds_sent` settles deposits only.
 */
export function route(transfer: SettledTransfer, rules: { routes: readonly WebhookRoute[]; sep?: SepRoute }): DispatchTarget[] {
  if (rules.sep && transfer.direction === 'inbound' && transfer.hook.metadata?.anchorTransactionId !== undefined) {
    return [{ kind: 'sep', route: rules.sep }];
  }
  return rules.routes.map((r) => ({ kind: 'webhook', route: r }));
}
