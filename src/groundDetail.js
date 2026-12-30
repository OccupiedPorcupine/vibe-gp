// Shared ground detail (#357 / #355): small TSL functions of a world position and the noise
// textures' samples, used by the ground, run-off and road materials, so one look of "ripples",
// "stones" or "cracked earth" is written once. Procedural only: no maps, no licences.
// `p` is world xz; `n` a 0..1 noise (the caller samples its noise texture); `near` 0..1 fades
// the detail out with distance so it never shimmers.
import { float, vec2, sin, cos, abs, mix, smoothstep, fract, floor, dot, max, color, Fn, If, vec3 } from 'three/tsl';

/** Wind ripples in sand: crests ~0.45 m apart, wandering with the noise, running one way. Returns 0..1 (1 = crest). */
export const sandRipples = (p, n, near) => {
  // the direction and spacing drift with the noise (~50 m patches) and the crests fade in
  // and out along their length, so the field never reads as evenly ruled lines
  const a = n.mul(2.4), dir = vec2(cos(a), sin(a)), perp = vec2(dir.y.negate(), dir.x);
  const t = dot(p, dir).mul(n.mul(2.5).add(3.2)).add(n.mul(9.0));
  const breakup = sin(dot(p, perp).mul(0.55).add(n.mul(5.0))).mul(0.3).add(0.7);
  return sin(t).mul(0.5).mul(breakup).add(0.5).mul(near);
};

/** Scattered pebbles: a hash per ~0.35 m cell decides if it holds a stone; returns 0..1 (1 = stone centre). */
export const pebbles = (p, density, near) => {
  const g = p.mul(2.8), cell = floor(g), f = fract(g).sub(0.5);
  const h = fract(sin(dot(cell, vec2(127.1, 311.7))).mul(43758.5453));
  const h2 = fract(h.mul(91.7));
  const off = vec2(h, h2).sub(0.5).mul(0.5);
  const d = f.sub(off).length();
  const has = smoothstep(float(1).sub(density), float(1).sub(density).add(0.02), h2.mul(0.5).add(fract(h.mul(7.3)).mul(0.5)));
  return smoothstep(0.2, 0.08, d).mul(has).mul(near);
};

/** Cracked dry earth: polygon-ish cracks from a warped grid; 1 on a crack line. */
export const cracks = (p, n, near) => {
  const g = p.mul(0.9).add(vec2(n, n.mul(1.7)).mul(0.6)), f = fract(g).sub(0.5).abs();
  return smoothstep(0.455, 0.49, max(f.x, f.y)).mul(near);
};

/** Cobble / kerbstone joints on a grid of `size` m: 1 on a joint. */
export const stoneJoints = (p, size, width, near) => {
  const f = fract(p.div(size));
  const e = max(f.x.sub(0.5).abs(), f.y.sub(0.5).abs());
  return smoothstep(float(0.5).sub(width), float(0.5).sub(width).add(0.01), e).mul(near);
};

export { mix, abs, color };

/**
 * Alpine meadow flowers (#357 Batch B): sparse yellow (buttercup, dandelion), white (daisy,
 * yarrow) and violet (bellflower) specks, only on the rough meadow (not the mown run-off) and
 * only near the camera. Takes the ground colour `c` (a vec3), the meadow weight `rough`
 * (0..1) and the camera distance; returns the colour. The work is in a branch, so only
 * meadow pixels within ~60 m pay for it. `c` is read before the branch (a texture-derived
 * node first used inside it would be a sample in non-uniform flow, which WGSL rejects).
 */
export const alpineFlowers = (p, c, rough, dist) => {
  const w = smoothstep(60.0, 15.0, dist).mul(rough);
  return Fn(() => {
    const c0 = c.toVar(), w0 = w.toVar();
    const out = c0.toVar();
    If(w0.greaterThan(0.001), () => {
      const q = p.mul(0.6); // ~0.6 m cells, flowers ~12 cm across
      const yellow = pebbles(q, 0.22, w0), white = pebbles(q.add(vec2(17.3, 5.9)), 0.16, w0), violet = pebbles(q.add(vec2(41.1, 23.7)), 0.07, w0);
      let f = mix(c0, color(0xe6cf3c), yellow.mul(0.85));
      f = mix(f, color(0xefece0), white.mul(0.85));
      f = mix(f, color(0x8b6fc0), violet.mul(0.8));
      out.assign(f);
    });
    return out;
  })();
};
