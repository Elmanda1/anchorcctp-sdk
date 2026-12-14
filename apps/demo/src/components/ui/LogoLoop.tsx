import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './LogoLoop.css';

export interface LogoItem {
  src?: string;
  srcSet?: string;
  sizes?: string;
  width?: number;
  height?: number;
  alt?: string;
  title?: string;
  href?: string;
  ariaLabel?: string;
  hoverColor?: string;
  node?: React.ReactNode;
}

export interface LogoLoopProps {
  logos: LogoItem[];
  speed?: number;
  direction?: 'left' | 'right' | 'up' | 'down';
  width?: number | string;
  logoHeight?: number;
  gap?: number;
  pauseOnHover?: boolean;
  hoverSpeed?: number;
  fadeOut?: boolean;
  fadeOutWidth?: number;
  scaleOnHover?: boolean;
  layout?: 'line' | 'wave' | 'arc' | 'orbit';
  bend?: number;
  focus?: number;
  magnify?: number;
  tiltX?: number;
  tiltY?: number;
  step?: boolean;
  muted?: number;
  labels?: 'none' | 'inline' | 'below' | 'hover';
  draggable?: boolean;
  scrollBoost?: number;
  intro?: boolean;
  renderItem?: (item: LogoItem, key: React.Key) => React.ReactNode;
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
}

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const SMOOTH_TAU = 0.25;
const GLIDE_TAU = 0.8;
const DRAG_THRESHOLD = 6;
const MAX_FLING = 4000;
const INTRO_TIME = 0.7;
const INTRO_STAGGER = 0.45;
const HALF_SQRT_PI = Math.sqrt(Math.PI) / 2;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const toCssLength = (value?: number | string) => (typeof value === 'number' ? `${String(value)}px` : value);

const erf = (x: number) => {
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return x < 0 ? -y : y;
};

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const smootherstep = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

const fadeMask = (size: number, vertical: boolean) => {
  const span = clamp(size, 0, 0.5) * 100;
  if (span <= 0) return undefined;
  const stops: string[] = [];
  for (let i = 0; i <= 12; i++) {
    stops.push(`rgba(0,0,0,${smootherstep(i / 12).toFixed(4)}) ${((span * i) / 12).toFixed(3)}%`);
  }
  for (let i = 12; i >= 0; i--) {
    stops.push(`rgba(0,0,0,${smootherstep(i / 12).toFixed(4)}) ${(100 - (span * i) / 12).toFixed(3)}%`);
  }
  return `linear-gradient(${vertical ? 'to bottom' : 'to right'}, ${stops.join(', ')})`;
};

export const LogoLoop = memo(function LogoLoop({
  logos,
  speed = 90,
  direction = 'left',
  width = '100%',
  logoHeight = 28,
  gap = 44,
  pauseOnHover,
  hoverSpeed,
  fadeOut = true,
  fadeOutWidth = 0.12,
  scaleOnHover = true,
  layout = 'line',
  bend = 0.5,
  focus = 0,
  magnify = 0,
  step = false,
  muted = 0.35,
  labels = 'inline',
  draggable = true,
  scrollBoost = 0,
  intro = true,
  renderItem,
  ariaLabel = 'Supported CCTP chains',
  className,
  style
}: LogoLoopProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [{ copies, primary }, setLayout] = useState({ copies: 3, primary: 1 });
  const [introPending] = useState(intro);
  const vertical = direction === 'up' || direction === 'down';

  const config = useRef({
    speed,
    dirSign: (vertical ? direction === 'up' : direction !== 'right') ? 1 : -1,
    hoverValue: hoverSpeed ?? (pauseOnHover === false ? undefined : 0),
    vertical,
    layout,
    bend,
    focus,
    magnify,
    step,
    draggable,
    scrollBoost,
    intro,
    scaleOnHover,
    labels,
    links: logos.some(item => item.href)
  });
  config.current = {
    speed,
    dirSign: (vertical ? direction === 'up' : direction !== 'right') ? 1 : -1,
    hoverValue: hoverSpeed ?? (pauseOnHover === false ? undefined : 0),
    vertical,
    layout,
    bend,
    focus,
    magnify,
    step,
    draggable,
    scrollBoost,
    intro,
    scaleOnHover,
    labels,
    links: logos.some(item => item.href)
  };

  useIsomorphicLayoutEffect(() => {
    const root = rootRef.current;
    const track = trackRef.current;
    if (!root || !track) return undefined;

    const query = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const st = {
      offset: 0,
      velocity: 0,
      period: 0,
      length: 0,
      box: [0, 0],
      items: [] as { el: HTMLElement; copy: number; center: number; size: number; cross: number }[],
      snaps: [] as number[],
      pitch: 0,
      crossMax: 0,
      sizeMax: 0,
      lead: 0,
      hovered: false,
      focused: false,
      pointer: null as [number, number] | null,
      pointerInside: false,
      mag: 0,
      magU: 0,
      magReady: false,
      drag: null as { id: number; x: number; y: number; active: boolean; samples: [number, number][]; anchor: number; offset: number } | null,
      glide: false,
      suppressUntil: 0,
      move: null as { from: number; delta: number; t: number; dur: number } | null,
      hold: 0,
      scrollVel: 0,
      scrollY: window.scrollY,
      scrollT: 0,
      visible: typeof IntersectionObserver === 'undefined',
      introStart: -1,
      introDone: !config.current.intro,
      raf: 0,
      last: 0,
      reduced: !!query?.matches,
      destroyed: false
    };

    const collect = () => {
      const items: typeof st.items = [];
      Array.from(track.children).forEach((list, copy) => {
        Array.from(list.children).forEach(el => {
          items.push({ el: el as HTMLElement, copy, center: 0, size: 0, cross: 0 });
        });
      });
      st.items = items;
    };

    const measure = () => {
      const cfg = config.current;
      const lists = track.children;
      const firstList = lists[0];
      if (!firstList || !st.items.length) {
        st.period = 0;
        return;
      }
      track.style.transform = 'none';
      const rootRect = root.getBoundingClientRect();
      const k = root.offsetWidth ? rootRect.width / root.offsetWidth || 1 : 1;
      const trackRect = track.getBoundingClientRect();
      const origin = cfg.vertical ? trackRect.top : trackRect.left;
      let crossMax = 0;
      let sizeMax = 0;
      for (const it of st.items) {
        const r = it.el.getBoundingClientRect();
        it.center = ((cfg.vertical ? r.top + r.height / 2 : r.left + r.width / 2) - origin) / k;
        it.size = (cfg.vertical ? r.height : r.width) / k;
        it.cross = (cfg.vertical ? r.width : r.height) / k;
        crossMax = Math.max(crossMax, it.cross);
        sizeMax = Math.max(sizeMax, it.size);
      }
      const a = firstList.getBoundingClientRect();
      const b = lists[1] ? lists[1].getBoundingClientRect() : null;
      st.period = (b ? (cfg.vertical ? b.top - a.top : b.left - a.left) : cfg.vertical ? a.height : a.width) / k;
      const cs = getComputedStyle(root);
      st.box = [root.offsetWidth, root.offsetHeight];
      st.length = cfg.vertical
        ? root.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
        : root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      st.crossMax = crossMax;
      st.sizeMax = sizeMax;
      const first = st.items.filter(it => it.copy === 0);
      st.pitch = first.length ? st.period / first.length : st.period;
      st.snaps = first.map(it => it.center);
      if (st.period <= 0) return;

      const copiesNeeded = Math.max(3, Math.ceil((st.length + st.sizeMax * 2) / st.period) + 2);
      const primaryIdx = Math.min(copiesNeeded - 1, 1);
      st.lead = st.period;
      setLayout(prev =>
        prev.copies === copiesNeeded && prev.primary === primaryIdx ? prev : { copies: copiesNeeded, primary: primaryIdx }
      );
    };

    const render = (now: number) => {
      const cfg = config.current;
      const L = st.length;
      const half = L / 2;
      const T = -st.offset - st.lead;
      track.style.transform = cfg.vertical
        ? `translate3d(0px, ${T.toFixed(2)}px, 0px)`
        : `translate3d(${T.toFixed(2)}px, 0px, 0px)`;
      const introRunning = st.introStart >= 0;
      const elapsed = introRunning ? (now - st.introStart) / 1000 : 0;
      if (introRunning) {
        for (const it of st.items) {
          const u = T + it.center - half;
          const pos = clamp((u + half) / Math.max(1, L), 0, 1);
          const e = easeOut(clamp((elapsed - pos * INTRO_STAGGER) / INTRO_TIME, 0, 1));
          it.el.style.opacity = e > 0.999 ? '' : e.toFixed(3);
          it.el.style.transform = `translate3d(0px, ${((1 - e) * 12).toFixed(2)}px, 0px)`;
        }
      }
      if (cfg.focus > 0 || st.mag > 0.001) {
        const focusSigma = Math.max(40, L * 0.18);
        const focusAmt = clamp(cfg.focus, 0, 1) * 0.9;
        for (const it of st.items) {
          const u = T + it.center - half;
          let w = u;
          if (focusAmt > 0) {
            const kf = w / focusSigma;
            w += focusAmt * focusSigma * HALF_SQRT_PI * erf(kf);
          }
          it.el.style.transform = `translate3d(${(w - u).toFixed(2)}px, 0px, 0px)`;
        }
      }
    };

    const isDestroyed = (): boolean => st.destroyed;
    const frame = (now: number) => {
      st.raf = 0;
      if (st.destroyed || st.period <= 0) return;
      const cfg = config.current;
      const dt = st.last ? clamp((now - st.last) / 1000, 0, 0.1) : 0;
      st.last = now;
      const P = st.period;
      let busy = false;
      if (st.introStart === -1 && !st.introDone && st.visible) {
        if (cfg.intro && !st.reduced) st.introStart = now;
        else st.introDone = true;
        root.removeAttribute('data-intro');
      }
      if (st.introStart >= 0) {
        if ((now - st.introStart) / 1000 >= INTRO_TIME + INTRO_STAGGER) {
          st.introStart = -2;
          st.introDone = true;
          for (const it of st.items) {
            it.el.style.opacity = '';
            it.el.style.transform = '';
          }
        } else {
          busy = true;
        }
      }
      const travel = Math.sign(cfg.speed) || 1;
      const paused = st.focused || (st.hovered && cfg.hoverValue !== undefined);
      const pausedSpeed = st.focused ? 0 : (cfg.hoverValue ?? 0);
      const target = st.reduced ? 0 : paused ? pausedSpeed * travel * cfg.dirSign : cfg.speed * cfg.dirSign;
      if (st.drag?.active) {
        busy = true;
      } else if (st.move) {
        st.move.t = Math.min(1, st.move.t + dt / st.move.dur);
        st.offset = st.move.from + st.move.delta * easeInOut(st.move.t);
        st.velocity = 0;
        busy = true;
        if (st.move.t >= 1) st.move = null;
      } else {
        const tau = st.glide ? GLIDE_TAU : SMOOTH_TAU;
        st.velocity += (target - st.velocity) * (1 - Math.exp(-dt / tau));
        if (st.glide && Math.abs(st.velocity - target) < 2) st.glide = false;
        if (Math.abs(st.velocity - target) < 0.01) st.velocity = target;
        st.offset += st.velocity * dt;
        if (st.velocity !== 0 || target !== 0) busy = true;
      }
      if (!st.focused && !st.drag?.active) {
        st.offset = ((st.offset % P) + P) % P;
      }
      render(now);
      if (busy && st.visible && !isDestroyed()) st.raf = requestAnimationFrame(frame);
    };

    const wake = () => {
      if (st.raf || st.destroyed || !st.visible) return;
      st.last = 0;
      st.raf = requestAnimationFrame(frame);
    };

    const local = (e: PointerEvent): [number, number] => {
      const r = root.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };

    const onEnter = (e: PointerEvent) => {
      st.hovered = true;
      if (e.pointerType !== 'touch') st.pointerInside = true;
      wake();
    };
    const onLeave = () => {
      st.hovered = false;
      st.pointerInside = false;
      wake();
    };
    const onDown = (e: PointerEvent) => {
      if (!config.current.draggable || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const [x, y] = local(e);
      st.drag = { id: e.pointerId, x, y, active: false, samples: [], anchor: 0, offset: 0 };
    };
    const onMove = (e: PointerEvent) => {
      const d = st.drag;
      if (d?.id !== e.pointerId) return;
      const [x, y] = local(e);
      const along = config.current.vertical ? y - d.y : x - d.x;
      if (!d.active) {
        if (Math.abs(along) < DRAG_THRESHOLD) { wake(); return; }
        d.active = true;
        d.anchor = along;
        d.offset = st.offset;
        st.glide = false;
        st.velocity = 0;
        root.setAttribute('data-dragging', '');
      }
      const next = d.offset - (along - d.anchor);
      const P = st.period || 1;
      st.offset = ((next % P) + P) % P;
      d.offset += st.offset - next;
      const now = performance.now();
      d.samples.push([now, along]);
      while (d.samples.length > 2 && now - (d.samples[0]?.[0] ?? now) > 100) d.samples.shift();
      wake();
    };
    const endDrag = (e: PointerEvent, cancelled: boolean) => {
      const d = st.drag;
      if (d?.id !== e.pointerId) return;
      st.drag = null;
      if (!d.active) return;
      root.removeAttribute('data-dragging');
      const now = performance.now();
      st.suppressUntil = now + 400;
      const s = d.samples;
      const first = s[0];
      const last = s[s.length - 1];
      if (!cancelled && s.length > 1 && first && last) {
        const [t0, a0] = first;
        const [t1, a1] = last;
        if (t1 > t0 && now - t1 < 80) {
          st.velocity = clamp((-(a1 - a0) / (t1 - t0)) * 1000, -MAX_FLING, MAX_FLING);
          st.glide = Math.abs(st.velocity) > 30;
        }
      }
      wake();
    };

    const onUp = (e: PointerEvent) => { endDrag(e, false); };
    const onCancel = (e: PointerEvent) => { endDrag(e, true); };
    const onClick = (e: MouseEvent) => {
      if (performance.now() < st.suppressUntil) {
        e.preventDefault();
        e.stopPropagation();
        st.suppressUntil = 0;
      }
    };

    root.addEventListener('pointerenter', onEnter);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onCancel);
    root.addEventListener('click', onClick, true);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { collect(); measure(); wake(); }) : null;
    ro?.observe(root);
    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(entries => {
          const latest = entries[entries.length - 1];
          if (!latest) return;
          st.visible = latest.isIntersecting;
          if (st.visible) wake();
        }, { threshold: 0.1 })
      : null;
    io?.observe(root);

    collect();
    measure();
    wake();

    return () => {
      st.destroyed = true;
      if (st.raf) cancelAnimationFrame(st.raf);
      root.removeEventListener('pointerenter', onEnter);
      root.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onCancel);
      root.removeEventListener('click', onClick, true);
      ro?.disconnect();
      io?.disconnect();
    };
  }, [copies, primary, logos]);

  const lists = useMemo(
    () =>
      Array.from({ length: copies }, (_, copyIndex) => {
        const isPrimary = copyIndex === primary;
        return (
          <ul className="logoloop__list" key={copyIndex} role="list" aria-hidden={isPrimary ? undefined : true}>
            {logos.map((item, itemIndex) => {
              const key = `${String(copyIndex)}-${String(itemIndex)}`;
              const isNode = 'node' in item && item.node !== undefined;
              const visual = renderItem ? (
                renderItem(item, key)
              ) : isNode ? (
                <span className="logoloop__node" aria-hidden={!!item.href && !item.ariaLabel}>
                  {item.node}
                </span>
              ) : (
                <img
                  src={item.src}
                  srcSet={item.srcSet}
                  sizes={item.sizes}
                  width={item.width ?? 24}
                  height={item.height ?? 24}
                  alt={item.alt ?? ''}
                  title={item.title}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                />
              );
              const text = (labels === 'inline' || labels === 'below') && item.title ? item.title : null;
              const inner = (
                <>
                  {visual}
                  {text && (
                    <span className="logoloop__label" aria-hidden={!isNode && !!item.alt}>
                      {text}
                    </span>
                  )}
                </>
              );
              return (
                <li
                  className="logoloop__item"
                  key={key}
                  role="listitem"
                  data-color={item.hoverColor ? '' : undefined}
                  style={item.hoverColor ? ({ '--logoloop-item-color': item.hoverColor } as React.CSSProperties) : undefined}
                >
                  {item.href ? (
                    <a
                      className="logoloop__content"
                      href={item.href}
                      aria-label={item.ariaLabel ?? item.alt ?? item.title ?? 'logo link'}
                      target="_blank"
                      rel="noreferrer noopener"
                      draggable={false}
                      tabIndex={isPrimary ? undefined : -1}
                    >
                      {inner}
                    </a>
                  ) : (
                    <div className="logoloop__content">{inner}</div>
                  )}
                  {labels === 'hover' && item.title && (
                    <span className="logoloop__tip" aria-hidden="true">
                      {item.title}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        );
      }),
    [copies, primary, logos, renderItem, labels]
  );

  const mask = fadeOut ? fadeMask(fadeOutWidth, vertical) : undefined;
  const amount = clamp(muted, 0, 1);

  const containerStyle: React.CSSProperties = {
    width: toCssLength(width) ?? '100%',
    ['--logoloop-gap' as string]: `${String(gap)}px`,
    ['--logoloop-logoHeight' as string]: `${String(logoHeight)}px`,
    ...(amount > 0 && {
      ['--logoloop-gray' as string]: Math.min(1, amount * 2).toFixed(3),
      ['--logoloop-dim' as string]: (1 - amount * 0.6).toFixed(3)
    }),
    ...(mask && { WebkitMaskImage: mask, maskImage: mask }),
    ...style
  };

  const rootClassName = [
    'logoloop',
    vertical ? 'logoloop--vertical' : 'logoloop--horizontal',
    scaleOnHover && 'logoloop--scale-hover',
    className
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={rootRef}
      className={rootClassName}
      style={containerStyle}
      role="region"
      aria-label={ariaLabel}
      data-intro={introPending ? '' : undefined}
      data-draggable={draggable ? '' : undefined}
      data-muted={amount > 0 ? '' : undefined}
      data-labels={labels !== 'none' ? labels : undefined}
    >
      <div className="logoloop__track" ref={trackRef}>
        {lists}
      </div>
    </div>
  );
});

export default LogoLoop;
