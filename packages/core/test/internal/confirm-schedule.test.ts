import { confirmDelays } from '../../src/internal/confirm-schedule.js';

describe('confirmDelays', () => {
  it('yields ten 1s delays then the slow delay until the minimum total is spent', () => {
    expect([...confirmDelays(3000, 15_000)]).toEqual([...Array<number>(10).fill(1000), 3000, 3000]);
  });
});
