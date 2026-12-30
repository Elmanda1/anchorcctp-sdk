interface NavVisibilitySource {
  footerTop: () => number;
  viewportHeight: () => number;
  scrollTarget: EventTarget;
  /** Calls back after the rendered height changes; returns the unsubscribe. */
  onLayout: (callback: () => void) => () => void;
  onChange: (hidden: boolean) => void;
}

/** Hides the nav as the footer curtain approaches, on scroll and on layout changes (page switches). */
export function watchNavVisibility(source: NavVisibilitySource): () => void {
  let hidden = false;
  const update = () => {
    // Two thresholds, so the nav does not flicker at the boundary.
    const next = source.footerTop() < source.viewportHeight() * (hidden ? 0.9 : 0.72);
    if (next === hidden) return;
    hidden = next;
    source.onChange(next);
  };
  source.scrollTarget.addEventListener('scroll', update, { passive: true });
  const stopLayout = source.onLayout(update);
  update();
  return () => {
    source.scrollTarget.removeEventListener('scroll', update);
    stopLayout();
  };
}
