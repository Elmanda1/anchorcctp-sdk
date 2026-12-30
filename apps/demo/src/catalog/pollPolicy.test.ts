import { describe, it, expect } from 'vitest';
import { shouldRetrySettle, shouldRetryStatus } from './pollPolicy';
import { initialDeposit, isAwaitingOutcome, reduceDeposit } from './depositMachine';

describe('transient failures', () => {
  it('keeps polling after a transient status or settle failure', () => {
    for (const status of [429, 500, 502, 503, 'network'] as const) expect(shouldRetryStatus(status, 1)).toBe(true);
    expect(shouldRetryStatus(503, 4)).toBe(true);
    expect(shouldRetryStatus(503, 5)).toBe(false);
    expect(shouldRetryStatus(400, 1)).toBe(false);
    expect(shouldRetryStatus(404, 1)).toBe(false);

    expect(shouldRetrySettle(409, 'NOT_READY')).toBe(true);
    expect(shouldRetrySettle(429, 'RATE_LIMITED')).toBe(true);
    expect(shouldRetrySettle(409, 'OTHER')).toBe(false);
    expect(shouldRetrySettle(503, 'REPLAY_STORE_UNAVAILABLE')).toBe(false);
    expect(shouldRetrySettle(502, undefined)).toBe(false);
    expect(shouldRetrySettle(400, undefined)).toBe(false);

    // The machine goes back to the wait it was in, and keeps the poller alive while settling.
    for (const mode of ['fast', 'standard'] as const) {
      const waiting = reduceDeposit(initialDeposit, { type: 'burn-submitted', burnTxHash: 'aa', mode });
      const settling = reduceDeposit(waiting, { type: 'settle-ready' });
      expect(isAwaitingOutcome(settling.step)).toBe(true);
      expect(reduceDeposit(settling, { type: 'settle-deferred' }).step).toBe(waiting.step);
    }
    const degraded = reduceDeposit(
      reduceDeposit(initialDeposit, { type: 'burn-submitted', burnTxHash: 'aa', mode: 'fast' }),
      { type: 'fast-window-expired' },
    );
    const settling = reduceDeposit(degraded, { type: 'settle-ready' });
    expect(reduceDeposit(settling, { type: 'settle-deferred' }).step).toBe('degraded-standard');
    const cancelled = reduceDeposit(settling, { type: 'cancel' });
    expect(reduceDeposit(cancelled, { type: 'settle-deferred' }).step).toBe('cancelled');
    expect(isAwaitingOutcome('cancelled')).toBe(false);
  });
});
