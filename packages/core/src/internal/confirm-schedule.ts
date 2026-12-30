const FAST_DELAY_MS = 1000;
const FAST_DELAYS = 10;

/**
 * Delays between confirmation polls: 1s for the first ten, so a transaction in the next ledger
 * is seen quickly, then `slowMs`, until at least `minTotalMs` has been spent waiting.
 */
export function* confirmDelays(slowMs: number, minTotalMs: number): Generator<number, void> {
  for (let n = 0, spent = 0; spent < minTotalMs; n++) {
    const delay = n < FAST_DELAYS ? FAST_DELAY_MS : slowMs;
    spent += delay;
    yield delay;
  }
}
