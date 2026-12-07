---
name: webgl-background
description: "Use when building or reviewing an animated WebGL background for apps/demo (ribbons, light fields, ambient motion). Encodes the non-negotiables for readability, performance, motion quality and anti-slop, plus the acceptance checks a background must pass before it ships."
---

# WebGL Background

Animated backgrounds for `apps/demo` are part of the brand, not decoration. A
background that is beautiful but janky, unreadable, or generic is a failure.
This skill is the contract.

Components live in `apps/demo/src/components/` and use raw `three` (already a
dependency). The current implementation is `StudioBackground.tsx`.

## 1. Visual contract

The background is subordinate to the page. It carries mood, never the message.

- **Palette comes from `globals.css` only** — `#070C18` background, `#3E6BFF`,
  `#60A5FA`, `#7C3AED`, `#06B6D4`. Near sheets stay in the hero family
  (blue → sky → cyan); violet appears only on the far layer, as depth. No
  other hue. Cyan is an edge/rim, not a fill.
- **One coherent wind.** All ribbons must be displaced by a shared flow field
  sampled once, so they fold together like cloth in the same breeze. Three
  independent sine snakes read as screensaver, not studio.
- **Depth needs three cues at once**, not one: far layers are softer (blur),
  dimmer (weight), and slower (phase). A layer that differs only in color looks
  like a duplicate.
- **One tempo, harmonic ratios.** Every time-driven term shares a single beat
  (1×, ½×, ¼×, 2×, 3×). Independent speeds read as noise, not flow: the layers
  may differ in spatial phase, angle and lag, never in tempo. Break the loop
  with spatial offsets and a long period, not with incommensurate speeds.
- **One direction.** The whole field drifts along a single vector; no layer
  may appear to travel against another.
- **Structure, not glow.** A ribbon must have a fold/sheen and a width that
  changes along its length. If the brightest thing on screen is a radial blur,
  it is slop.
- **One continuous image.** The background must read as the light source for
  the page, not a layer behind it: put a broad pool of light behind the focal
  object, and let sections fade in from the background over ~200px instead of
  starting on a flat opaque edge. Never leave dead black between the ribbons —
  a low-frequency haze keeps the dark areas alive.
- **The chrome is part of the image.** The navbar is translucent brand
  gradient over a top scrim, never an opaque slab. It should look cut from the
  same glass as the background.
- **Sections change the light.** Section changes must move the background —
  phase, hue and the light pool ease toward a per-section mood over ~1s. The
  page must never look like a static wallpaper sliding underneath content.

## 2. Readability MUSTs

- Reserve a calm zone over the real headline box — measure it in `uv` space
  from the hero layout, do not eyeball a rectangle. Inside the zone the effect
  drops to roughly 10–15% of full intensity, with a smooth elliptical falloff.
- Body text over the background must stay ≥ 4.5:1. Check against the
  **brightest frame**, not the average frame.
- The background must never sit above content in z-order, never capture
  pointer events, and must be `aria-hidden`.

## 3. Performance MUSTs

- **One draw call, one oversized triangle, no postprocessing chain.** Bloom,
  DOF and chromatic split are shader terms, not extra passes.
- **DPR capped at 1.5.** Never `window.devicePixelRatio` uncapped. `uRes` must
  be in device pixels because `gl_FragCoord` is.
- **Stop the loop when it cannot be seen**: `visibilitychange` and an
  `IntersectionObserver` on the container. No `requestAnimationFrame` while
  hidden.
- **`prefers-reduced-motion`: render one static frame and never start the
  loop.** Re-render that frame on resize, because `setSize` clears the buffer.
- **Dispose everything on unmount** — geometry, material, renderer, timer,
  canvas. Must survive React 19 StrictMode's mount/unmount/mount.
- **No per-frame allocation.** Uniforms are numbers and preallocated vectors.
- **Budget**: ≤ 3 ribbon layers, ≤ 1 flow-field evaluation per pixel, no
  `pow()` with a possibly negative base, no texture fetches.

## 4. Color management

Raw `ShaderMaterial` output is written as-is. Pick one contract and stick to it:

- **Raw sRGB** (current): constants authored as sRGB, **no**
  `#include <colorspace_fragment>`. Gives exact control and keeps the palette
  in globals.css authoritative.
- **Managed**: colors as `THREE.Color` (linear) plus both
  `tonemapping_fragment` and `colorspace_fragment`.

Never mix the two — that double-encodes and washes the dark values out. There
is no `#include <output_fragment>`; the final chunk is `opaque_fragment`.

## 5. Anti-slop list

Reject these on sight:

- Two blurred radial blobs sold as an "aurora".
- Rainbow or multi-hue gradients.
- Everything breathing/pulsing in sync.
- Uniform linear motion with default easing and no variation.
- Grain above ~3% in sRGB (it reads as noise, not film).
- White-hot clipping where layers overlap. Use an exponential rolloff
  (`1 - exp(-x * k)`), not a clamp.
- Ribbons that mirror each other across the canvas center.
- A 1:1 scroll parallax on top of Lenis. Scroll may feed a slow, capped drift
  (phase + offset) that lags the page — it must never track the scroll exactly.

## 6. Acceptance before shipping

Run all of these, and state the result in the PR:

1. `npm run dev` in `apps/demo`; background renders in the hero with no console
   shader errors.
2. DevTools → Rendering → **Emulate prefers-reduced-motion**: one static frame,
   no rAF running.
3. Throttle CPU 4×: still ≥ 30fps at 1440p; no long frames on resize.
4. Resize the window through phone → desktop widths: no stretch, no blank
   canvas, aspect stays correct.
5. Tab away for 30s and back: no time jump, ribbons resume from the same phase.
6. Block WebGL: the CSS fallback gradient renders instead of a black hole.
7. Contrast-check the headline over the brightest frame.
8. `npx eslint` clean on the component.

## 7. Tuning knobs

Keep the knobs named and located at the top of the shader, and document any
change to them:

| Knob | Meaning | Default |
|---|---|---|
| layer angle | direction of each sheet | `0.18 + layer * 0.42` |
| `lag` | how much each layer lags the shared wind | `0.55 + layer * 0.1` |
| master beat | base tempo; everything else is a harmonic of it | `0.95` |
| `twist` | how fast a sheet turns edge-on | master beat, shared |
| `flowLight` | travelling pulse | `1.9` (2× beat) |
| `haze` / pool | broad atmosphere breathing | `0.2375` (¼×) / `0.475` (½×) |
| `halfWidth` | sheet width, in flow units | `0.16 + layer * 0.055` |
| `softness` | depth-of-field blur of the edge | `0.10 + layer * 0.20` |
| calm zone | ellipse center + radii in `uv`, and its intensity floor | `(0.29, 0.47)`, `(0.40, 0.33)`, `0.25` |
| logo pool | centre, falloff, strength | `0.74, 0.08`, `1.6`, `0.26` |
| scroll drift | offset + phase added per viewport scrolled | `0.30`, `1.8` |
| section mood | per-section target (hero 0 → faq 3) and easing | `0.045` per frame |
| grain | sRGB amplitude | `0.035` |

## See Also

- `threejs-shaders` — ShaderMaterial API, GLSL3 aliases, uniforms, includes.
- `threejs-performance` — frame cost and draw-call accounting.
