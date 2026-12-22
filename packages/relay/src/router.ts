import type { SepRoute, SettledTransfer, WebhookRoute } from './types.js';

export type DispatchTarget = { kind: 'webhook'; route: WebhookRoute } | { kind: 'sep'; route: SepRoute };

/**
 * Pure routing. Every transfer goes to all webhook routes. An inbound transfer that carries an anchorTransactionId
 * additionally gets the configured SEP route, listed first: the SEP trigger is an extra action, not a replacement,
 * so webhook subscribers see every settled transfer. Outbound transfers never reach Anchor Platform:
 * `notify_onchain_funds_sent` settles deposits only.
 */
export function route(transfer: SettledTransfer, rules: { routes: readonly WebhookRoute[]; sep?: SepRoute }): DispatchTarget[] {
  const webhooks: DispatchTarget[] = rules.routes.map((r) => ({ kind: 'webhook', route: r }));
  if (rules.sep && transfer.direction === 'inbound' && transfer.hook.metadata?.anchorTransactionId !== undefined) {
    return [{ kind: 'sep', route: rules.sep }, ...webhooks];
  }
  return webhooks;
}
