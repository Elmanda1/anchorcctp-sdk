import { describe, it, expect, vi } from 'vitest';
import { watchNavVisibility } from './navVisibility';

describe('watchNavVisibility', () => {
  it('shows the nav again when the page changes under it without a scroll', () => {
    let footerTop = 2000;
    let layoutChanged = () => {};
    const stop = vi.fn();
    const seen: boolean[] = [];
    const scroll = new EventTarget();
    const dispose = watchNavVisibility({
      footerTop: () => footerTop,
      viewportHeight: () => 1000,
      scrollTarget: scroll,
      onLayout: (cb) => { layoutChanged = cb; return stop; },
      onChange: (hidden) => seen.push(hidden),
    });
    footerTop = 500;
    scroll.dispatchEvent(new Event('scroll'));
    footerTop = 800; // inside the hysteresis band: stays hidden
    scroll.dispatchEvent(new Event('scroll'));
    footerTop = 2000; // Support, then home: only the layout changes
    layoutChanged();
    expect(seen).toEqual([true, false]);
    dispose();
    expect(stop).toHaveBeenCalled();
  });
});
