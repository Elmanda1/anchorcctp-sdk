/** Total delivery attempts before a delivery is dead-lettered. */
export const MAX_ATTEMPTS = 8;
export const BASE_DELAY_MS = 1000;
export const MAX_DELAY_MS = 300_000;

export type RetryDecision = { kind: 'retry'; delayMs: number } | { kind: 'dead' };

/** 5xx, 408, 429 and network errors (no status) are worth retrying; any other 4xx and every 3xx is final. */
export function isRetryable(statusCode: number | undefined): boolean {
  if (statusCode === undefined) return true;
  return statusCode >= 500 || statusCode === 408 || statusCode === 429;
}

/** Parses a `Retry-After` header (delay-seconds or HTTP-date) into milliseconds from now; undefined when absent or invalid. */
export function parseRetryAfter(value: string | undefined, nowMs: number): number | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - nowMs);
}

/** Decides what follows a failed attempt. `attempts` counts the attempts made so far. Pure: the clock and randomness are arguments. */
export function decideRetry(args: {
  attempts: number;
  statusCode?: number;
  retryAfter?: string;
  nowMs: number;
  random: () => number;
}): RetryDecision {
  if (args.attempts >= MAX_ATTEMPTS || !isRetryable(args.statusCode)) return { kind: 'dead' };
  const requested = parseRetryAfter(args.retryAfter, args.nowMs);
  if (requested !== undefined) return { kind: 'retry', delayMs: Math.min(requested, MAX_DELAY_MS) };
  const ceiling = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (args.attempts - 1));
  const delayMs = Math.floor(ceiling / 2 + (args.random() * ceiling) / 2);
  return { kind: 'retry', delayMs };
}
