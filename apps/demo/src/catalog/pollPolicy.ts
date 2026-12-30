/** Consecutive status failures after which the poller gives up. */
export const MAX_STATUS_FAILURES = 5;

/** `failures` counts consecutive failed status reads, this one included. */
export function shouldRetryStatus(status: number | 'network', failures: number): boolean {
  const transient = status === 'network' || status === 429 || status >= 500;
  return transient && failures < MAX_STATUS_FAILURES;
}

/** Settle answers that mean "not yet": nothing was minted and asking again later is safe. */
export function shouldRetrySettle(status: number, code: string | undefined): boolean {
  return status === 429 || (status === 409 && code === 'NOT_READY');
}
