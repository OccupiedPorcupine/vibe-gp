// Node-based (TSL) materials. All surface detail is procedural — no textures.
import * as THREE from 'three/webgpu';
import {
  color, float, vec2, vec3, uv, mix, step, fract, floor, abs, smoothstep, sin,
  positionWorld, positionWorldDirection, mx_noise_float, mx_fractal_noise_float, length, max, min,
  positionLocal, normalLocal, texture, attribute, cameraPosition, fwidth, bumpMap,
  positionGeometry, normalGeometry, normalWorld, uniform, If, Fn, vec4, dFdx, dFdy, mx_worley_noise_float, time, select, fog, atan, exp,
  transformDirection, modelWorldMatrix,
} from 'three/tsl';
import { horizonTexture, horizonBase, horizonDist } from './horizon.js';
import { landSample, landShade, woodSample } from './land.js';
import { ANISOTROPY, MOBILE } from './quality.js';
import { sandRipples, pebbles, cracks, alpineFlowers } from './groundDetail.js';
const WEAR_WIDTH = 32; // = WIDTH_SCALE in trackWear.js (not imported: that pulls the physics into the materials)

/**
 * A colour (or number) as a uniform rather than a constant. A constant is written into the
 * shader code, so materials that differ only in colour each compile their own shader; with
 * uniforms, every car's wings, halo, mirrors etc. share one (11 cars on the grid).
 */
export const tint = (hex) => uniform(new THREE.Color(hex));
export const ufloat = (x) => uniform(x);

/**
 * Tileable noise in a texture (256 x 256, repeating): r and g = 3-octave fractal noise with
 * 4 base periods per tile, b = smooth noise with 16 periods, a = smooth noise with 32.
 * All in 0..1. Sampling it is far cheaper to compile and run than procedural noise (the
 * ground shader built from mx_ noise took seconds to compile), so big always-visible
 * surfaces use it.
 */
const NOISE_TEX = (() => {
  const N = 256, data = new Uint8Array(N * N * 4);
  const hash = (x, y, s) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  // value noise with `period` cells across the tile, wrapping
  const vn = (x, y, period, s) => {
    const fx = (x / N) * period, fy = (y / N) * period;
    const xi = Math.floor(fx), yi = Math.floor(fy), tx = fx - xi, ty = fy - yi;
    const u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
    const w = (a) => ((a % period) + period) % period;
    const a = hash(w(xi), w(yi), s), b = hash(w(xi + 1), w(yi), s), c = hash(w(xi), w(yi + 1), s), d = hash(w(xi + 1), w(yi + 1), s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y, s) => (vn(x, y, 4, s) * 0.57 + vn(x, y, 8, s + 1) * 0.29 + vn(x, y, 16, s + 2) * 0.14);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4;
      data[k] = Math.round(255 * fbm(x, y, 11));
      data[k + 1] = Math.round(255 * fbm(x, y, 37));
      data[k + 2] = Math.round(255 * vn(x, y, 16, 71));
      data[k + 3] = Math.round(255 * vn(x, y, 32, 93));
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = ANISOTROPY;
  t.needsUpdate = true;
  return t;
})();
/** Sample the noise texture at world xz `p` scaled by `s` (texture tiles per metre). */
export const tnoise = (p, s) => texture(NOISE_TEX, p.mul(s));

/**
 * Road aggregate, baked once (tileable): the chips of stone in the tar at about 1-2 cm. r = albedo
 * (the chips paler than the binder), g = height, b = a slow roughness mottle, a = the palest chips.
 * 512 px over 1.6 m (3 mm a texel); on Low 256. Sampled at two unrelated scales and angles (`aggregate`), so
 * the repeat never shows, and mipmapped, so down the road it settles to its average instead of shimmering.
 */
const AGG_TEX = (() => {
  const N = MOBILE ? 256 : 512, data = new Uint8Array(N * N * 4), K = N / 512;
  const hash = (x, y, s) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const vn = (x, y, period, s) => {
    const fx = (x / N) * period, fy = (y / N) * period;
    const xi = Math.floor(fx), yi = Math.floor(fy), tx = fx - xi, ty = fy - yi;
    const u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
    const w = (a) => ((a % period) + period) % period;
    const a = hash(w(xi), w(yi), s), b = hash(w(xi + 1), w(yi), s), c = hash(w(xi), w(yi + 1), s), d = hash(w(xi + 1), w(yi + 1), s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4;
      // chips: blobs ~1.5 cm (period 110 over 1.6 m) and finer grit (220), a coarser lump (48)
      const c1 = vn(x, y, 110, 5), c2 = vn(x, y, 220, 9), c3 = vn(x, y, 48, 13);
      const chip = ss(0.52, 0.78, c1) * 0.8 + ss(0.6, 0.85, c2) * 0.4;
      const bind = ss(0.5, 0.2, c1 * 0.6 + c2 * 0.4); // the dark binder between the stones
      data[k] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + chip * 0.28 - bind * 0.3 + (c3 - 0.5) * 0.18)));
      data[k + 1] = Math.round(255 * Math.min(1, Math.max(0, c1 * 0.5 + c2 * 0.3 + c3 * 0.2)));
      data[k + 2] = Math.round(255 * vn(x, y, 12, 21));
      data[k + 3] = Math.round(255 * ss(0.7, 0.92, c1 * 0.7 + c2 * 0.3));
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = ANISOTROPY;
  t.needsUpdate = true;
  return t;
})();
/** The road aggregate at world xz `p`: two scales (1.6 m and 2.7 m tiles, the second turned) averaged. rgba as AGG_TEX; about 0.5 on average. */
export const aggregate = (p) => {
  const q = vec2(p.x.mul(0.8).add(p.y.mul(0.6)), p.y.mul(0.8).sub(p.x.mul(0.6)));
  return texture(AGG_TEX, p.mul(0.625)).add(texture(AGG_TEX, q.mul(0.37))).mul(0.5);
};
/**
 * A contour of a 0..1 noise `n` at `level`, antialiased: 1 on the line, `width` wide in units of n, fading out as it gets
 * thinner than a pixel (so tar seams and cracks don't crawl far down the road).
 */
export const contour = (n, level, width) => {
  const fw = max(fwidth(n), 1e-5);
  return float(width).sub(abs(n.sub(level))).div(fw).add(0.5).clamp(0, 1).mul(float(width * 2).div(fw).clamp(0, 1));
};

/**
 * ~10 cm grain for tarmac and paving, in 0..1. Taken from the mipmapped noise texture
 * rather than computed (mx_noise), so far down the road it filters down to its average
 * instead of sparkling; two scales with unrelated periods hide the texture's tiling.
 */
export const fineGrain = (p) => tnoise(p, 9 / 16).b.mul(0.6).add(tnoise(p, 13 / 32).a.mul(0.4)).sub(0.5).mul(1.3).add(0.5);

/**
 * Stripes, box-filtered over the pixel: 0 where fract(x) < 0.5, 1 above, the same as
 * step(0.5, fract(x)) up close, but averaged over the pixel's footprint, so stripes too
 * fine for the screen (far kerbs, the run-off paint seen from the cockpit) fade to an
 * even 0.5 instead of crawling and breaking into moiré.
 */
export function squareWave(x) {
  const w = max(fwidth(x), 1e-4);
  const F = (t) => floor(t).mul(0.5).add(max(fract(t).sub(0.5), 0.0)); // integral of the wave
  return F(x.add(w.mul(0.5))).sub(F(x.sub(w.mul(0.5)))).div(w).clamp(0, 1);
}

/**
 * Rain (?rain=1, #139): ground surfaces go darker and glossier by the `wetness` uniform. Dry (no flag) the
 * helpers return their input untouched, so a dry shader is the one it always was (no terms, same output).
 */
const RAIN_MODE = new URLSearchParams(location.search).get('rain');
export const RAIN = RAIN_MODE === '1' || RAIN_MODE === 'auto'; // (?rain=1: heavy rain all race; ?rain=auto: it comes and goes, src/weather.js)
export const RAIN_AUTO = RAIN_MODE === 'auto';
export const wetness = uniform(RAIN && !RAIN_AUTO ? 1 : 0);
/** How hard it rains (0..1): thins the falling drops; the spray follows the ground's wetness instead. */
export const rainI = uniform(RAIN && !RAIN_AUTO ? 1 : 0);
export const wetSpec = uniform(0.35);
/** ?dry=0..1 (rain only, default 0.6): how much the racing line has dried by cars' passing (0 = wet all across). A guess. */
export const DRY_LINE = RAIN ? Math.min(1, Math.max(0, parseFloat(new URLSearchParams(location.search).get('dry') ?? '0.6') || 0)) : 0;
/** A colour node darkened when wet (`dark` = the factor at full wetness). */
export const wetColour = (c, dark) => (RAIN ? c.mul(mix(float(1), float(dark), wetness)) : c);
/** A roughness node lowered when wet: scaled by `gloss`, but not below `floor`. */
export const wetRough = (r, gloss, floor = 0.1) => (RAIN ? mix(r, max(r.mul(gloss), float(floor)), wetness) : r);
/** Darken and gloss a finished material's colour and roughness nodes (the surfaces that are wet all over). */
export function wetten(m, dark, gloss, floor) {
  if (RAIN) {
    m.colorNode = wetColour(m.colorNode, dark);
    m.roughnessNode = wetRough(m.roughnessNode, gloss, floor);
  }
  return m;
}

/**
 * Tarmac: an even, fine aggregate (no repairs or blotches: a circuit is resurfaced in one piece) in a mid grey, and the marks
 * of the cars on it: the rubbered-in racing line, darker in the two wheel paths, the ~3 m lanes worn along the road, thin dark
 * tyre marks that follow the line (most in the braking zones and where the line swings across the road), the rubber laid in
 * the braking zones, the lock-up marks and the marbles off line.
 */
export function asphaltMaterial({ street = false, wear = null, wearLength = 1 } = {}) {
  // (rain: Physical, to turn the reflectance down: a grey-sky mirror is ~2x brighter than the dry road near the car)
  const m = RAIN ? new THREE.MeshPhysicalNodeMaterial() : new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const grain = fineGrain(p);
  const dist = length(cameraPosition.sub(positionWorld));
  const agg = aggregate(p);
  const nearA = smoothstep(90.0, 4.0, dist); // the stone-scale detail is in the mips beyond this anyway: this keeps it off the far road's average
  // the only slow variation: a very faint ~60 m drift of tone, and the lanes worn along the road (the polished wheel paths and
  // the dustier strip between them, ~3 m bands across it, wandering a little)
  const drift = tnoise(p, 0.004).r.sub(0.5);
  const lanes = sin(uv().y.mul(26.0).add(tnoise(p, 0.031).g.sub(0.5).mul(4.8))).mul(0.5).add(0.5);
  const base0 = mix(color(0x4f4f4f), color(0x5b5a59), grain); // a mid grey: the stone's colour, the binder worn back
  const base = base0.mul(agg.r.sub(0.5).mul(2.2).mul(nearA).add(1.0)).mul(drift.mul(0.08).add(1.0)).mul(lanes.sub(0.5).mul(0.07).add(1.0));
  // uv.y spans inner (0) -> outer (1) edge of the track; racing line sits near the middle
  const across = uv().y;
  // wear (src/trackWear.js): the racing line's place across the road, rubber in the braking zones, lock-up marks;
  // one texel per path sample along uv.x. dm: metres across from the racing line.
  const w = wear ? texture(wear, vec2(fract(uv().x.div(wearLength)), 0.5)) : null;
  const dm = w ? across.sub(w.g).mul(w.a.mul(WEAR_WIDTH * 2)) : null;
  const ad0 = w ? abs(dm) : abs(across.sub(0.5)).mul(12.0);
  // the rubbered line: a ~4 m band, darkest in the two wheel paths (~0.8 m either side of the line's middle)
  const line = smoothstep(2.4, 0.4, ad0);
  const paths = smoothstep(0.45, 0.0, abs(ad0.sub(0.8))).mul(line);
  // rain: the racing line is drier (cars wipe it), and puddles stand off the line in the low blobs of a slow noise (a guess:
  // there is no drainage model). `wet` is the local wetness 0..1, `puddle` the standing-water share.
  const wet = RAIN ? wetness.mul(float(1).sub(line.mul(DRY_LINE))) : null;
  const puddle = RAIN
    ? smoothstep(0.58, 0.72, mx_fractal_noise_float(p.mul(0.33), 2).mul(0.5).add(0.5)).mul(float(1).sub(line.mul(0.9)))
      .mul(smoothstep(0.7, 1.0, wetness)).mul(smoothstep(0.1, 0.16, uv().y)).mul(smoothstep(0.9, 0.84, uv().y)).mul(smoothstep(90.0, 40.0, dist))
    : null;
  if (RAIN) m.specularIntensityNode = mix(float(1), mix(wetSpec, wetSpec.mul(0.5385).add(0.4615), puddle), wetness); // (wetSpec: 0.35 by day, 1 at night, set from main.js; standing water is a mirror: up to 0.65 by day, 1 at night)
  let lined0 = mix(base, base.mul(0.58), line.mul(0.75).add(paths.mul(0.25)));
  let wearRough = float(0);
  if (w) {
    const ad = ad0;
    // how much the cars mark the road here: the braking zones (the rubber channel, which runs on through the corner), and
    // where the line swings across the road (the corners' entries and exits): its sideways slope, from two more texels 12 m apart
    const wa = texture(wear, vec2(fract(uv().x.sub(6.0).div(wearLength)), 0.5)), wb = texture(wear, vec2(fract(uv().x.add(6.0).div(wearLength)), 0.5));
    const swing = smoothstep(0.03, 0.2, abs(wb.g.sub(wa.g)).mul(w.a.mul(WEAR_WIDTH * 2)).div(12.0));
    const busy = max(w.r, swing).clamp(0, 1);
    // rubber laid in the braking zones: darker and a little glossy, a wider band than the line
    const rub = w.r.mul(smoothstep(3.2, 0.6, ad));
    lined0 = mix(lined0, lined0.mul(0.55), rub.mul(0.7));
    wearRough = rub.mul(-0.12);
    // tyre marks: thin (~6-8 cm) dark lines along the road, the contours of a noise stretched ~30-45 m along and ~0.6-1 m across, in
    // metres from the racing line, so they follow it through the corners, drifting across it a little; a few faint ones
    // everywhere near the line, many more and darker where the cars brake and turn. Antialiased (contour), so far off they fade
    const tm = (sx, sy, n, lvl, wd) => contour(n(texture(NOISE_TEX, vec2(uv().x.mul(sx), dm.mul(sy)))), lvl, wd);
    const marks = max(tm(1 / 900, 1 / 19, (t) => t.a, 0.5, 0.06).mul(busy.mul(0.6).add(0.4)), tm(1 / 700, 1 / 16, (t) => t.b, 0.45, 0.05).mul(busy))
      .mul(smoothstep(4.5, 1.0, ad)).mul(smoothstep(0.35, 0.6, tnoise(vec2(uv().x.mul(0.01), dm.mul(0.15)), 1).r.add(busy.mul(0.3))));
    lined0 = mix(lined0, lined0.mul(0.35), marks.mul(0.8));
    // lock-up marks into the heaviest stops: two tyre-wide streaks, broken up a little, drawn pixel-accurate
    // (the coverage of the streak in the pixel, so far off they fade instead of breaking up)
    const aaw = max(fwidth(dm), 1e-4), hwid = 0.14;
    const streak = (c) => float(hwid).sub(abs(dm.sub(c))).div(aaw).add(0.5).clamp(0, 1).mul(float(hwid * 1.2).div(aaw).clamp(0, 1));
    const broken = smoothstep(0.2, 0.5, mx_noise_float(vec2(uv().x.mul(0.45), float(0.3))).mul(0.5).add(0.5));
    const skid = max(streak(0.85), streak(-0.85)).mul(w.b).mul(mix(float(0.7), float(1), broken));
    lined0 = mix(lined0, color(0x050506), skid.mul(0.9));
    if (!MOBILE) {
      // marbles: bits of rubber thrown off the tyres, swept off the line, so they lie on the dusty off-line asphalt
      // (in patches), outside the line and towards the edges; the off-line surface is paler, unrubbered
      const off = smoothstep(1.6, 2.2, ad).mul(smoothstep(4.0, 3.2, ad)); // the 1.6-4 m beside the line
      const patchy = smoothstep(0.45, 0.62, mx_fractal_noise_float(p.mul(0.09), 2).mul(0.5).add(0.5));
      const marble = pebbles(p.mul(2.4), 0.4, smoothstep(30.0, 8.0, dist)).mul(off).mul(patchy);
      lined0 = mix(lined0.mul(float(1).add(smoothstep(1.8, 5.0, ad).mul(0.12))), color(0x0a0a0b), marble.mul(0.75));
    }
  }
  // the pale chips, evenly over the road, fewer on the rubbered line (the rubber seals them dark)
  lined0 = mix(lined0, color(0x8e8d8b), agg.a.mul(0.4).mul(nearA).mul(float(1).sub(line.mul(0.7))));
  const lined = RAIN ? lined0.mul(mix(float(1), float(0.3), wet)).mul(mix(float(1), float(0.7), puddle)) : lined0;
  // painted white edge lines, their inner edges antialiased: the coverage of the line in
  // the pixel, so far down the road a line thinner than a pixel fades instead of breaking up
  const aa = max(fwidth(across), 1e-5);
  const edge = across.sub(0.965).div(aa).add(0.5).clamp(0, 1).add(float(0.035).sub(across).div(aa).add(0.5).clamp(0, 1)).clamp(0, 1);
  let col = mix(lined, wetColour(color(0xe8e8e8), 0.85), edge); // (wet paint is still bright)
  // rougher where the stone shows, smoother on the rubbered line and the polished wheel paths
  const roughDry = mix(float(0.92), float(0.7), line).sub(grain.mul(0.06)).add(agg.b.sub(0.5).mul(0.1)).add(lanes.sub(0.5).mul(-0.08)).add(wearRough);
  const roughness = RAIN ? mix(mix(roughDry, max(roughDry.mul(0.3), float(0.2)), wet), float(0.03), puddle) : roughDry;
  // aggregate: a fine stony bump, near the camera only
  const aggDry = smoothstep(40.0, 6.0, dist).mul(MOBILE ? 0 : 1);
  const aggNear = RAIN ? aggDry.mul(float(1).sub(wetness.mul(0.6))).mul(float(1).sub(puddle)) : aggDry; // (water fills the grain)
  let bumpH = grain.mul(aggNear).mul(0.5).add(agg.g.mul(smoothstep(45.0, 5.0, dist)).mul(MOBILE ? 0 : 1.6).mul(float(1).sub(line.mul(0.5))));
  if (street) {
    // public-road asphalt: resurfaced patches (a slightly different shade, sharp edges), transverse
    // cut seams, and manhole covers on a loose grid
    const nz = mx_fractal_noise_float(p.mul(0.07), 2).mul(0.5).add(0.5);
    const patch = smoothstep(0.5, 0.52, nz);
    col = mix(col, col.mul(mix(float(0.9), float(1.12), step(0.5, mx_noise_float(floor(p.mul(0.07)).mul(3.1)).mul(0.5).add(0.5)))), patch.mul(float(1).sub(edge)));
    const along = uv().x.add(mx_noise_float(floor(uv().x.div(24.0)).mul(1.7)).mul(9.0));
    const seam = smoothstep(1.0, 0.25, abs(fract(along.div(24.0)).sub(0.5).abs().sub(0.5)).mul(24.0)).mul(smoothstep(60.0, 15.0, dist));
    col = col.mul(float(1).sub(seam.mul(0.65).mul(float(1).sub(edge))));
    const cell = floor(p.div(14.0)), f = fract(p.div(14.0)).sub(0.5).mul(14.0);
    const h = fract(sin(cell.x.mul(127.1).add(cell.y.mul(311.7))).mul(43758.5453));
    const mc = vec2(h.sub(0.5).mul(8.0), fract(h.mul(91.7)).sub(0.5).mul(8.0));
    const d = length(f.sub(mc));
    // dark cast-iron discs, flush with the road, sparse, only on the carriageway (not on kerbs or run-off)
    const onRoad = smoothstep(0.12, 0.2, across).mul(smoothstep(0.88, 0.8, across));
    const manhole = smoothstep(0.6, 0.55, d).mul(smoothstep(0.55, 0.8, h)).mul(onRoad).mul(smoothstep(90.0, 30.0, dist));
    col = mix(col, col.mul(0.55), manhole.mul(0.8));
  }
  m.colorNode = col;
  m.roughnessNode = street ? mix(roughness, float(0.5), 0.0) : roughness;
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(bumpH, 0.3);
  return m;
}

/**
 * Gravel trap: rounded stones (a Worley cell pattern, each stone its own shade), raked
 * into faint furrows along the track, with darker dished patches where cars have ploughed
 * through. Stone-scale detail and bump fade out with distance so they never shimmer.
 */
export function gravelMaterial(hex = 0xab9f88) {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const dist = length(cameraPosition.sub(positionWorld));
  const near = smoothstep(90.0, 12.0, dist);
  const stones = mx_worley_noise_float(p.mul(16.0)); // ~6 cm stones: 0 at a stone's centre
  const grit = MOBILE ? float(0.5) : mx_worley_noise_float(p.mul(43.0)); // ~2 cm grit between them
  const shade = mx_noise_float(floor(p.mul(16.0)).mul(0.37)).mul(0.5).add(0.5); // per-cell tint
  const patches = mx_fractal_noise_float(p.mul(0.15), 3).mul(0.5).add(0.5);
  const furrows = sin(uv().y.mul(9.0).add(mx_noise_float(p.mul(0.4)).mul(2.0))).mul(0.5).add(0.5);
  const base = color(hex);
  // pale and a little grey (real gravel traps are crushed granite, not sand): the circuit's colour, washed out and lightened
  const lum = base.dot(vec3(0.3, 0.59, 0.11));
  const pale = mix(base, vec3(lum), 0.3).mul(1.1);
  let c = pale.mul(mix(float(0.78), float(1.16), shade.mul(near).add(float(0.5).mul(near.oneMinus()))));
  if (!MOBILE) {
    // larger pebbles (~15 cm) in strong light and dark, so the surface reads out to ~30 m where the fine stones are sub-pixel
    const big = mx_worley_noise_float(p.mul(5.5)), bshade = mx_noise_float(floor(p.mul(5.5)).mul(0.53).add(3.0)).mul(0.5).add(0.5);
    const nearB = smoothstep(45.0, 6.0, dist);
    c = c.mul(mix(float(1), mix(float(0.7), float(1.28), bshade), nearB));
    c = c.mul(mix(float(1), float(0.8), smoothstep(0.3, 0.8, big).mul(nearB)));
  }
  c = c.mul(mix(float(1.0), float(0.62), smoothstep(0.22, 0.72, stones).mul(near))); // gaps between stones
  if (!MOBILE) {
    // grit in the gaps, a stone's own shade (some dark, some pale, some warm), and a lit rim: the top of a stone is paler than its sides
    const tint = mx_noise_float(floor(p.mul(16.0)).mul(0.91).add(7.0)).mul(0.5).add(0.5);
    c = c.mul(mix(float(0.9), float(1.08), grit)).mul(vec3(1.0, 1.0, 1.0).add(vec3(0.1, 0.03, -0.08).mul(tint.sub(0.5)).mul(near)));
    c = c.mul(float(1).add(smoothstep(0.35, 0.05, stones).mul(0.22).mul(near)));
  }
  c = c.mul(mix(float(0.72), float(1.1), patches)).mul(mix(float(0.9), float(1.03), furrows));
  // a second stone colour in drifts (mid-size, so it reads from the chase camera), and darker
  // ploughed tracks where cars have gone through
  if (!MOBILE) {
    const drift = mx_fractal_noise_float(p.mul(0.9), 2).mul(0.5).add(0.5);
    c = mix(c, c.mul(vec3(0.78, 0.74, 0.7)), smoothstep(0.55, 0.7, drift).mul(0.7));
    c = mix(c, c.mul(vec3(1.18, 1.14, 1.06)), smoothstep(0.35, 0.2, drift).mul(0.5));
  }
  m.colorNode = c;
  m.roughnessNode = float(0.95);
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(stones.oneMinus().mul(near).add(furrows.mul(0.22)).add(MOBILE ? float(0) : grit.oneMinus().mul(smoothstep(25.0, 4.0, dist)).mul(0.25)), 0.75);
  return wetten(m, 0.72, 0.8, 0.5);
}

/** Sausage kerb: weathered yellow paint on the raised hump, scuffed by tyres. */
export function sausageMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const scuff = mx_fractal_noise_float(p.mul(2.5), 3).mul(0.5).add(0.5);
  let col = mix(color(0xf2c400), color(0x6a5a2a), smoothstep(0.62, 0.9, scuff).mul(0.6));
  let rough = float(0.6);
  if (!MOBILE) {
    // (#355) chipped paint over grey concrete, rubber streaked along the hump, matte where chipped
    const dist = length(cameraPosition.sub(positionWorld));
    const near = smoothstep(60.0, 15.0, dist);
    const chip = smoothstep(0.56, 0.62, tnoise(p, 1 / 5).r.mul(0.65).add(tnoise(p, 1.4).b.mul(0.35))).mul(near);
    const rubber = smoothstep(0.45, 0.65, tnoise(vec2(uv().x, uv().y.mul(5.0)), 1 / 9).g).mul(near.mul(0.7).add(0.3));
    col = mix(col, color(0x8d8b85), chip.mul(0.8));
    col = mix(col, color(0x1a1918), rubber.mul(0.6));
    rough = mix(mix(float(0.45), float(0.9), chip), float(0.65), rubber);
  }
  m.colorNode = col;
  m.roughnessNode = rough;
  m.metalnessNode = float(0.0);
  return wetten(m, 0.78, 0.45, 0.18);
}

/**
 * Kerbs: alternating stripes of two colours (red/white by default) along uv.x (metres along),
 * uv.y = metres out from the track edge. Worn paint (#355): chips that show grey concrete
 * underneath, black rubber streaked along the inside where tyres ride it (glossier where
 * polished), dust on the outer edge, and a faint rib / chip bump near the camera. All of it
 * fades with distance to the plain stripes (no shimmer), and Low keeps the flat paint.
 */
export function kerbMaterial(stripes, [a, b] = [0xd81e1e, 0xf2f2f2]) {
  const m = new THREE.MeshStandardNodeMaterial();
  const s = squareWave(uv().x.mul(stripes));
  const paint = mix(color(a), color(b), s);
  if (MOBILE) {
    m.colorNode = paint;
    m.roughnessNode = float(0.55);
    return wetten(m, 0.8, 0.45, 0.18);
  }
  const p = positionWorld.xz;
  const dist = length(cameraPosition.sub(positionWorld));
  const near = smoothstep(70.0, 18.0, dist);
  const across = uv().y;
  // paint chips: small flecks (~10-25 cm) from fine noise, concentrated on the tyres' line (a band
  // ~0.1-0.9 m out from the track edge) with only the odd fleck elsewhere
  const tyreLine = smoothstep(0.0, 0.25, across).mul(smoothstep(1.15, 0.7, across));
  const patch = tnoise(p, 1 / 8).r.mul(0.2).add(tnoise(p, 2.2).b.mul(0.4)).add(tnoise(p, 0.35).a.mul(0.4));
  const chip = smoothstep(0.7, 0.75, patch.add(tyreLine.mul(0.1))).mul(near);
  // rubber: streaks along the kerb (stretched noise), heaviest on the inside half
  const streak = tnoise(vec2(uv().x, across.mul(7.0)), 1 / 11).g;
  const rubber = smoothstep(0.44, 0.64, streak.mul(0.7).add(smoothstep(1.4, 0.0, across).mul(0.5))).mul(near.mul(0.7).add(0.3));
  // dust and sun-bleach on the outer edge, patchy
  const dust = smoothstep(0.55, 1.6, across).mul(tnoise(p, 1 / 9).r.mul(0.5).add(0.5)).mul(0.3);
  let col = mix(paint, color(0x8d8b85).mul(tnoise(p, 3.0).b.mul(0.4).add(0.8)), chip.mul(0.7));
  col = mix(col, color(0x6a6660), dust);
  col = mix(col, color(0x161515), rubber.mul(0.75));
  m.colorNode = col;
  // fresh paint is satin, bare concrete and dust are matte, rubbed rubber polishes up
  m.roughnessNode = mix(mix(float(0.5), float(0.9), chip), float(0.62), rubber).add(dust.mul(0.2));
  m.metalnessNode = float(0.0);
  // bump: low transverse ribs every 0.3 m and chipped paint standing proud of the concrete
  const rib = smoothstep(0.5, 0.2, abs(fract(uv().x.div(0.3)).sub(0.5))).mul(0.35);
  m.normalNode = bumpMap(rib.add(float(1).sub(chip).mul(0.5)).mul(smoothstep(30.0, 6.0, dist)), 0.12);
  return wetten(m, 0.8, 0.45, 0.18);
}

/**
 * Grass for the terrain and the verges. Vertex attribute `grass` = (mowX, mowZ, stripes, mown):
 *  - mown = 1: close-cut run-off grass, brighter and even; 0: rougher meadow with
 *    patchy colour (darker clumps, dry straw-coloured patches) at several scales.
 *  - stripes = 1: mowing stripes in bands parallel to the track (uv.y = lateral offset).
 *    Like real mowing stripes they come from the blades lying in alternate directions
 *    (mow), so each band looks light when its grass leans away from the viewer and
 *    dark when it leans towards them, and the pattern flips as the view changes.
 * Fine detail (clumps, blade-scale bump) fades with distance so it never shimmers.
 */
/**
 * Ground beside and beyond the track. ground: 'grass' (default), 'desert' (sand beyond a
 * strip of dusty compacted run-off, no mowing stripes), 'dunes' (coastal grass with sand
 * blow-outs) or 'city' (park grass worn into dusty, paved patches).
 */
export function grassMaterial(ground = 'grass', forestFloor = false) {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const g = attribute('grass', 'vec4');
  const mown = g.w, striped = g.z;
  const dist = length(cameraPosition.sub(positionWorld));
  const near = smoothstep(220.0, 30.0, dist); // blade-scale detail only up close

  // (noise from the noise texture: see NOISE_TEX)
  const macro = tnoise(p, 0.0025 / 4).r; // ~400 m
  const mid = tnoise(p, 0.018 / 4).g; // ~50 m
  const clump = tnoise(p, 0.9 / 16).b; // ~1 m tufts

  let meadow, lawn;
  if (ground === 'desert') {
    // pale sand with darker gravelly flats; compacted, slightly darker sand by the track
    meadow = mix(color(0xc9a36a), color(0xd9bb87), macro);
    meadow = mix(meadow, color(0xa8875a), smoothstep(0.6, 0.85, mid).mul(0.5));
    meadow = mix(meadow, color(0xe2c89a), smoothstep(0.4, 0.15, mid).mul(0.4));
    lawn = mix(color(0xb8946a), color(0xc4a274), macro.mul(0.6).add(mid.mul(0.4)));
    // wind ripples (crests a little paler) and dark pebbles scattered over the flats
    if (!MOBILE) {
      const peb = pebbles(p, 0.28, smoothstep(60.0, 10.0, dist)).mul(smoothstep(0.35, 0.65, macro));
      meadow = mix(meadow, color(0x6f5a43), peb.mul(0.7));
    }
  } else if (ground === 'stony') {
    // stony desert hardpan (Bahrain, Lusail; Esri World Imagery): pale grey-beige gravelly flats, darker rock-strewn patches,
    // scattered dark rocks and scrub specks, compacted a little darker beside the track. No dunes.
    meadow = mix(color(0xb4a78e), color(0xc6b99f), macro);
    meadow = mix(meadow, color(0x8d8470), smoothstep(0.55, 0.8, mid).mul(0.6)); // rock-strewn patches
    meadow = mix(meadow, color(0xd2c7ae), smoothstep(0.38, 0.14, mid).mul(0.35)); // pale dust
    lawn = mix(color(0xa59a84), color(0xb2a78f), macro.mul(0.6).add(mid.mul(0.4)));
    if (!MOBILE) {
      const near2 = smoothstep(90.0, 12.0, dist);
      const rocks = pebbles(p.mul(0.55), 0.3, near2).mul(smoothstep(0.3, 0.6, mid)); // ~0.7 m stones, mostly on the strewn patches
      const grit = pebbles(p.mul(1.9), 0.55, smoothstep(40.0, 6.0, dist)).mul(0.6);
      meadow = mix(meadow, color(0x5e5648), rocks.mul(0.8));
      meadow = mix(meadow, color(0x7a705e), grit.mul(0.6));
      lawn = mix(mix(lawn, color(0x5e5648), rocks.mul(0.5)), color(0x7a705e), grit.mul(0.5));
    }
    meadow = mix(meadow, color(0x6b6a45), smoothstep(0.72, 0.9, macro.mul(0.6).add(mid.mul(0.4))).mul(0.45)); // dry scrub
  } else if (ground === 'dry' || ground === 'dryfresh') {
    // dry Mediterranean ground: straw and khaki grass, bare tan soil, a few green patches.
    // 'dryfresh' (Hungary, Esri World Imagery): the mown verges stay green-khaki and the straw is the land beyond
    meadow = mix(color(0x9b8c4f), color(0xb8a566), macro);
    if (ground === 'dryfresh') meadow = mix(color(0x8a8a46), color(0xa6a45e), macro);
    meadow = mix(meadow, color(0xa9835a), smoothstep(0.58, 0.8, mid).mul(0.55)); // bare soil
    meadow = mix(meadow, color(0x6c7a3c), smoothstep(0.36, 0.14, mid).mul(0.5)); // a green hollow
    lawn = mix(color(0x978f48), color(0xaa9e58), macro.mul(0.6).add(mid.mul(0.4)));
    if (ground === 'dryfresh') lawn = mix(color(0x6f8438), color(0x80914a), macro.mul(0.6).add(mid.mul(0.4)));
  } else if (ground === 'alpine') {
    // Styrian alpine meadow: lush, fresh green with warmer hay-yellow patches and deep hollows
    meadow = mix(color(0x3f7a2a), color(0x5f9a34), macro);
    meadow = mix(meadow, color(0x9a9a4c), smoothstep(0.58, 0.82, mid).mul(0.45)); // hay
    meadow = mix(meadow, color(0x2e5f22), smoothstep(0.42, 0.18, mid).mul(0.5));
    lawn = mix(color(0x447a2c), color(0x528834), macro.mul(0.6).add(mid.mul(0.4)));
  } else if (ground === 'tropical') {
    // lush wet grass with the red laterite earth showing through where it is bare
    meadow = mix(color(0x2f6a22), color(0x438a2c), macro);
    meadow = mix(meadow, color(0x9a4a2c), smoothstep(0.52, 0.72, mid).mul(0.9)); // red earth
    meadow = mix(meadow, color(0x24521a), smoothstep(0.4, 0.15, mid).mul(0.5));
    lawn = mix(color(0x3a8228), color(0x4a9631), macro.mul(0.6).add(mid.mul(0.4)));
    lawn = mix(lawn, color(0x9a4a2c), smoothstep(0.66, 0.82, mid).mul(0.6));
  } else {
    // meadow: olive to fresh green, with darker lush hollows and dry patches
    meadow = mix(color(0x4a6a2a), color(0x617f34), macro);
    meadow = mix(meadow, color(0x8c8a52), smoothstep(0.6, 0.82, mid).mul(0.4));
    meadow = mix(meadow, color(0x3a5626), smoothstep(0.42, 0.18, mid).mul(0.55));
    // mown: shorter, fresher and more even
    lawn = mix(color(0x447a2c), color(0x528834), macro.mul(0.6).add(mid.mul(0.4)));
    if (ground === 'parkdry') { // a city park in a dry spell: green grass with straw-coloured worn patches
      meadow = mix(meadow, color(0x9c9158), smoothstep(0.42, 0.66, mid).mul(0.75));
      lawn = mix(lawn, color(0x8a9348), smoothstep(0.45, 0.7, mid.mul(0.6).add(macro.mul(0.4))).mul(0.5));
    }
    if (ground === 'dunes') meadow = mix(meadow, color(0xcdb98e), smoothstep(0.55, 0.8, mid).mul(0.85));
    if (ground === 'city') meadow = mix(meadow, color(0x8f8a80), smoothstep(0.5, 0.75, mid).mul(0.7));
  }
  let c = mix(meadow, lawn, mown);

  // mowing stripes: 3.5 m bands, alternate blade lean along the mowing direction
  const dir = squareWave(abs(uv().y).div(3.5)).mul(2.0).sub(1.0);
  const view = positionWorld.xz.sub(cameraPosition.xz).normalize();
  const lean = view.dot(vec2(g.x, g.y)).mul(dir); // + = blades lean away from the viewer: lighter
  const stripeFade = smoothstep(450.0, 120.0, dist).mul(striped).mul(ground === 'desert' || ground === 'stony' ? 0 : ground === 'dry' ? 0.3 : 1);
  c = c.mul(lean.mul(0.16).mul(stripeFade).add(1.0));

  // tufts: a little light/dark variation, stronger in the meadow
  const patchy = tnoise(p, 0.25 / 32).a.mul(0.5); // ~4 m wear and growth patches
  const tuft = clump.sub(0.5).add(patchy).mul(mix(float(0.24), float(0.14), mown)).mul(near);
  c = c.mul(tuft.add(1.0));
  if (!MOBILE && ground !== 'desert' && ground !== 'stony') {
    // close up: single blades and clumps. Speckle of lighter (dry tips, sun-bleached) and darker (shaded, in the sward) at ~3-8 cm, and
    // ~0.4 m clumps of longer, darker grass in the meadow (the mown run-off is even). Fades out by ~30 m (the mips take it from there).
    const nb = smoothstep(32.0, 3.0, dist);
    const b1 = tnoise(p, 3.3).a, b2 = tnoise(p, 1.7).b, b3 = tnoise(p, 6.1).b;
    const long = smoothstep(0.55, 0.78, tnoise(p, 1.1 / 4).g.mul(0.5).add(b2.mul(0.5))).mul(mown.oneMinus());
    c = c.mul(b1.sub(0.5).mul(0.9).add(b3.sub(0.5).mul(0.55)).mul(nb).add(1.0));
    c = mix(c, c.mul(vec3(1.22, 1.16, 0.8)), smoothstep(0.58, 0.84, b3).mul(0.55).mul(nb));
    c = c.mul(float(1).sub(long.mul(0.3).mul(nb)));
    // the mown bands differ in tone a little even when looking along them (the lean alone vanishes end-on)
    c = c.mul(dir.mul(0.035).mul(stripeFade).add(1.0));
  }
  if (!MOBILE && ground !== 'desert' && ground !== 'stony') {
    // mid distance (10-200 m): ~1-3 m clumps, a few yellower dry patches (the meadow, not the mown verge), darker damp bands by the kerbs
    const nm = smoothstep(260.0, 25.0, dist);
    const cl = tnoise(p, 0.45 / 4).g.sub(0.5), cl2 = tnoise(p, 0.15 / 4).b.sub(0.5);
    c = c.mul(cl.mul(0.34).add(cl2.mul(0.2)).mul(nm).add(1.0));
    const dry = smoothstep(0.58, 0.8, tnoise(p, 0.02).g.mul(0.5).add(tnoise(p, 0.07).b.mul(0.5))).mul(mown.oneMinus().mul(0.7).add(0.3));
    c = mix(c, c.mul(vec3(1.2, 1.08, 0.72)), dry.mul(0.45).mul(nm));
    const damp = smoothstep(14.0, 5.0, abs(uv().y)).mul(0.08).mul(nm);
    c = c.mul(float(1).sub(damp));
  }
  if (ground === 'alpine' && !MOBILE) c = alpineFlowers(p, c, mown.oneMinus(), dist);
  // desert: the ripples also shade the sand the land raster paints over the ground
  const detail = ground === 'desert' && !MOBILE ? sandRipples(p, mid, smoothstep(130.0, 15.0, dist)).sub(0.5).mul(0.3).add(1.0) : float(1);
  const land = landBlend(c, mix(float(0.97), float(0.9), mown), detail, forestFloor);
  // steep ground (cut banks, cliffs, the sides of cuttings) is bare rock, whatever the land says:
  // layered strata by height, tinted per ground
  const slope = float(1).sub(normalWorld.y);
  const rockOn = smoothstep(0.09, 0.2, slope).mul(smoothstep(0.3, 0.55, mid));
  const rockCols = { desert: [0xb39a74, 0x8f7a5a], dry: [0x8b8478, 0x6e675d], tropical: [0x7d5a46, 0x5e4334], city: [0x9a948a, 0x777168] }[ground] ?? [0x7f7a70, 0x5f5a52];
  const strata = sin(positionWorld.y.mul(2.3).add(mid.mul(6.0))).mul(0.5).add(0.5);
  const rock = mix(color(rockCols[0]), color(rockCols[1]), strata.mul(0.6).add(clump.mul(0.4))).mul(float(1).sub(near.mul(0.12)));
  m.colorNode = MOBILE ? land.color : mix(land.color, rock, rockOn);
  m.roughnessNode = MOBILE ? land.rough : mix(land.rough, float(0.95), rockOn);
  m.metalnessNode = float(0.0);
  // blade-scale bumpiness breaks up the flat, plastic sheen in low sun
  const blades = tnoise(p, 6.0 / 16).b.mul(0.6).add(tnoise(p, 19.0 / 32).a.mul(0.4));
  let bumpH = blades.mul(near).add(MOBILE ? float(0) : tnoise(p, 3.3).a.mul(smoothstep(20.0, 3.0, dist)).mul(0.6));
  if (MOBILE) { /* Low: blade bump only */ }
  else if (ground === 'desert') bumpH = sandRipples(p, mid, smoothstep(70.0, 12.0, dist)).mul(1.6).add(blades.mul(near).mul(0.2));
  else if (ground === 'stony') bumpH = pebbles(p.mul(0.55), 0.3, smoothstep(60.0, 8.0, dist)).mul(1.2).add(blades.mul(near).mul(0.15)).add(cracks(p, mid, smoothstep(30.0, 6.0, dist)).mul(-0.25).mul(smoothstep(0.55, 0.8, mid)));
  else if (ground === 'dry' || ground === 'dryfresh') bumpH = bumpH.add(cracks(p, mid, smoothstep(40.0, 8.0, dist)).mul(-0.5).mul(smoothstep(0.55, 0.8, mid)));
  if (!MOBILE) bumpH = bumpH.add(land.floorH.mul(0.8));
  m.normalNode = bumpMap(bumpH, ground === 'desert' ? 0.5 : 0.35);
  return wetten(m, 0.75, 0.88, 0.5); // wet grass is darker, not a mirror
}

/**
 * Blend the real land cover (src/land.js: woods, fields, car parks, roads, towns...) over
 * a ground colour. The land's look is baked into a texture per track, so this is one
 * lookup plus a little grain. Returns { color, rough } nodes.
 */
export function landBlend(base, baseRough, detail = float(1), forest = false, urban = false) {
  const grain = tnoise(positionWorld.xz, 1.3 / 16).b.sub(0.5).mul(0.16).add(1.0);
  const t = landSample.a;
  let rgb = landSample.rgb, rough = mix(baseRough, float(0.9), t), wood = float(0), floorH = float(0);
  if (forest && !MOBILE) {
    // (#357) a forest floor over the painted canopy near the camera, only on the land raster's wooded cells (the
    // mown run-off and verges are outside them): leaf litter in two browns, moss on the damper patches, bare dark soil
    // in the gaps, pale fallen leaves/needles. Beyond ~70 m it is the canopy colour again (the trees are drawn there).
    // The noise is inside a branch, so only the wooded pixels on screen pay for it; the texture reads there take
    // explicit gradients (taken outside the branch) because a plain sample needs uniform control flow in WGSL.
    const p = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld));
    const w = woodSample.mul(smoothstep(75.0, 16.0, dist)).mul(t);
    const rgbIn = rgb; // (the Fn builds later, after rgb is reassigned below)
    const floor4 = Fn(() => {
      const dpx = dFdx(p).toVar(), dpy = dFdy(p).toVar();
      const gnoise = (s) => texture(NOISE_TEX, p.mul(s)).grad(dpx.mul(s), dpy.mul(s));
      // (the land and wood samples are read before the branch, for the same reason)
      const w0 = w.toVar(), t0 = t.toVar(), rgb0 = rgbIn.toVar();
      const out = vec4(rgb0, 0).toVar(); // rgb, floor bump height
      If(w0.greaterThan(0.001), () => {
        const lit = gnoise(0.3).g, damp = gnoise(0.045).r, soilN = gnoise(0.25).b.mul(0.6).add(gnoise(1.0).a.mul(0.4));
        let f = mix(color(0x5a4630), color(0x735a3a), lit);
        f = mix(f, color(0x3e5a22), smoothstep(0.48, 0.64, damp).mul(0.85)); // moss
        f = mix(f, color(0x30251a), smoothstep(0.4, 0.2, soilN).mul(0.55)); // bare dark soil
        const leaves = pebbles(p, 0.5, float(1));
        f = mix(f, color(0x8a7048), leaves.mul(0.6)); // fallen leaves and needles
        out.assign(vec4(mix(rgb0, f.mul(0.85).mul(t0), w0.mul(0.9)), gnoise(2.2).a.mul(0.5).add(leaves.mul(0.5)).mul(w0))); // (rgb is premultiplied by the coverage t)
      });
      return out;
    });
    const o = floor4();
    rgb = o.rgb; floorH = o.a; wood = w; rough = mix(rough, float(0.95), w);
  }
  // the texture is premultiplied (no-land texels are transparent black), so its filtered
  // and mipmapped colour is already weighted by coverage: add it, don't mix it in again
  // (which darkened every edge between land and plain ground)
  // (and in the shade of the trees, stands and buildings baked into the land: land.js bakeShade)
  let lc = rgb.mul(grain);
  if (!MOBILE) {
    // High: the 4 m raster is a flat colour per cell, so close up (inside ~120 m) add what it can't hold:
    // ~6 m patches of growth and a ~0.4 m blade/crop texture. Only on vegetated land: the raster has no
    // kind channel, so 'vegetated' is read from the colour (green above blue; tarmac, concrete and
    // roofs are neutral) and the kinds get the same treatment. Not where the forest floor is drawn (wood).
    const veg = smoothstep(0.012, 0.07, landSample.g.sub(landSample.b));
    const near = smoothstep(130.0, 25.0, length(cameraPosition.sub(positionWorld))).mul(veg).mul(float(1).sub(wood));
    const patch = tnoise(positionWorld.xz, 0.16 / 16).g.sub(0.5);
    const fine = tnoise(positionWorld.xz, 2.3 / 16).a.sub(0.5);
    lc = lc.mul(patch.mul(0.9).add(fine.mul(0.5)).mul(near).add(1.0));
    // planting: shrubs and canopy as ~1-2 m blobs, darker in the gaps and paler on the crowns
    const bush = tnoise(positionWorld.xz, 0.03).a.mul(0.6).add(tnoise(positionWorld.xz, 0.03).b.mul(0.4));
    const shrub = smoothstep(0.42, 0.62, bush);
    lc = lc.mul(float(1).sub(shrub.oneMinus().mul(0.3).mul(near))).mul(float(1).add(shrub.mul(0.12).mul(near)));
  }
  if (urban && !MOBILE) {
    // the raster's 'urban' cells (towns, courtyards, plazas: a flat warm grey with a 9 m mottle) as paving: stone slabs with joints, wear and
    // stains, a fine grit. 'Urban' is read from the colour: neutral, mid grey (greens, crops and tarmac are not). Near the camera only.
    const mx = max(landSample.r, max(landSample.g, landSample.b)), mn = landSample.r.min(landSample.g.min(landSample.b));
    const isUrban = smoothstep(0.34, 0.2, mx.sub(mn).div(max(mx, 0.01))).mul(smoothstep(0.08, 0.2, mx)).mul(smoothstep(0.5, 0.36, mx));
    const p = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld)), nearP = smoothstep(70.0, 6.0, dist);
    const slab = p.div(3.0), cell = floor(slab), f = fract(slab);
    const jh = fract(sin(cell.x.mul(12.9898).add(cell.y.mul(78.233))).mul(43758.5453));
    const edgeD = min(min(f.x, float(1).sub(f.x)), min(f.y, float(1).sub(f.y))), fws = max(fwidth(slab.x).add(fwidth(slab.y)), 1e-4);
    const jw = (w) => float(w).sub(edgeD).div(fws).add(0.5).clamp(0, 1).mul(float(w * 2).div(fws).clamp(0, 1));
    // the 12 m grid (wide joints between big paving fields, or kerbed bays) shows out to ~250 m, the 3 m slabs to ~100
    const slabB = p.div(12.0), fb = fract(slabB), edgeB = min(min(fb.x, float(1).sub(fb.x)), min(fb.y, float(1).sub(fb.y))), fwb = max(fwidth(slabB.x).add(fwidth(slabB.y)), 1e-4);
    const jointB = float(0.012).sub(edgeB).div(fwb).add(0.5).clamp(0, 1).mul(float(0.024).div(fwb).clamp(0, 1)).mul(smoothstep(260.0, 40.0, dist));
    const joint = jw(0.03).mul(smoothstep(100.0, 15.0, dist)).max(jointB.mul(0.9));
    const stain = tnoise(p, 0.16 / 16).g.sub(0.5);
    const g2 = aggregate(p).r.sub(0.5);
    // side streets (dark tarmac) and paler plazas in ~25-60 m zones: at a distance the flat tan reads as a town, not a blotch
    // (rectilinear: cells of a turned grid, in two sizes (26 and 43 m) chosen per 120 m block, a hash per cell deciding street or plaza)
    const rp = vec2(p.x.mul(0.9).add(p.y.mul(0.436)), p.y.mul(0.9).sub(p.x.mul(0.436)));
    const hsh = (c) => fract(sin(c.x.mul(127.1).add(c.y.mul(311.7))).mul(43758.5453));
    const hA = hsh(floor(rp.div(26.0))), hB = hsh(floor(rp.div(43.0).add(0.5)).add(17.0));
    const hz = mix(hA, hB, step(0.5, hsh(floor(rp.div(120.0)).add(5.0))));
    const zone = step(0.7, hz); // plazas: ~30% of the cells
    const jitter = fract(hz.mul(53.7)).sub(0.5).mul(0.08).add(1.0); // each cell its own tone, +-4%
    const dark = mix(lc.mul(0.66), lc.mul(0.88), zone).mul(jitter); // mostly grey paving, some paler squares (a soft contrast: the tones are ~25% apart)
    const paving = dark.mul(jh.sub(0.5).mul(0.12).add(stain.mul(0.1)).add(g2.mul(0.5).mul(nearP)).add(1.0)).mul(float(1).sub(joint.mul(0.3).mul(float(1).sub(zone))));
    lc = mix(lc, paving, isUrban);
  }
  return { color: base.mul(t.oneMinus()).add(lc).mul(landShade).mul(detail), rough, wood, floorH };
}

/**
 * Paved ground for circuits with no sand or grass anywhere (Jeddah): the same `grass`
 * attribute as grassMaterial, read as (–, –, runoff, nearTrack).
 *  - runoff = 1 (the verges, kerb out to the wall): painted asphalt run-off in diagonal
 *    two-tone bands (uv = metres along, lateral offset), worn by tyre streaks.
 *  - elsewhere: asphalt and concrete hardstanding, plazas and car parks.
 */
export function pavedMaterial({ paint = [0x4a4c50, 0x4a4c50] } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const g = attribute('grass', 'vec4');
  const runoff = g.z;
  const dist = length(cameraPosition.sub(positionWorld));
  const near = smoothstep(160.0, 20.0, dist);

  const grain = fineGrain(p);
  const macro = mx_fractal_noise_float(p.mul(0.004), 3).mul(0.5).add(0.5);
  const mid = mx_fractal_noise_float(p.mul(0.03), 3).mul(0.5).add(0.5);
  // hardstanding: dark asphalt, with paler concrete plazas and slab joints here and there
  let ground = mix(color(0x2c2d31), color(0x3a3b40), grain.mul(0.4).add(mid.mul(0.6)));
  const plaza = smoothstep(0.58, 0.66, macro);
  const slabs = fract(p.div(6.0));
  const joint = step(0.97, max(slabs.x, slabs.y)).mul(near);
  const concrete = mix(color(0x6c6a66), color(0x7d7b76), grain).mul(float(1).sub(joint.mul(0.35)));
  ground = mix(ground, concrete, plaza);

  // run-off: 3 m diagonal bands of paint over the asphalt, scuffed and streaked by tyres
  const b = squareWave(uv().x.add(abs(uv().y)).div(6.0));
  let painted = mix(color(paint[0]), color(paint[1]), b);
  const wear = mx_fractal_noise_float(p.mul(vec2(0.6, 0.6)), 3).mul(0.5).add(0.5);
  painted = mix(painted, color(0x1f2022), smoothstep(0.62, 0.85, wear).mul(0.55));
  painted = painted.mul(grain.mul(0.1).add(0.95));
  const land = landBlend(mix(ground, painted, runoff), mix(mix(float(0.88), float(0.8), plaza), float(0.62), runoff).sub(grain.mul(0.06)), float(1), false, true);
  m.colorNode = land.color;
  m.roughnessNode = land.rough;
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(grain.mul(near), 0.15);
  return wetten(m, 0.7, 0.4, 0.15);
}

/**
 * Paved run-off between the kerb and the barrier (uv = metres along, lateral offset):
 * plain dusty tarmac, or painted (paint = [a, b]) in 3 m diagonal bands of the two
 * colours, worn darker where cars run wide.
 */
export function runoffMaterial(paint = null, pattern = 'diagonal', edge = 8.6) {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const dist = length(cameraPosition.sub(positionWorld));
  const near = smoothstep(160.0, 20.0, dist);
  const grain = fineGrain(p);
  const patches = mx_fractal_noise_float(p.mul(0.06), 3).mul(0.5).add(0.5);
  const wear = mx_fractal_noise_float(p.mul(0.5), 3).mul(0.5).add(0.5);
  let c;
  if (paint) {
    // diagonal: 3 m bands across at 45 degrees; along: 1.5 m bands parallel to the track;
    // solid: the first colour only
    // or a list of [metres, colour] bands running outward from `edge` (the kerb's outer edge)
    if (Array.isArray(pattern)) {
      const out = abs(uv().y).sub(edge);
      let at = 0;
      c = color(pattern[0][1]);
      for (let k = 1; k < pattern.length; k++) {
        at += pattern[k - 1][0];
        c = mix(c, color(pattern[k][1]), smoothstep(at - 0.4, at + 0.4, out));
      }
    } else {
      const band = pattern === 'along' ? abs(uv().y).div(3.0) : uv().x.add(abs(uv().y)).div(6.0);
      const b = pattern === 'solid' ? float(0) : squareWave(band);
      c = mix(color(paint[0]), color(paint[1] ?? paint[0]), b);
    }
    c = mix(c, color(0x26272a), smoothstep(0.62, 0.88, wear).mul(0.5));
    c = c.mul(grain.mul(0.1).add(0.95));
  } else {
    // run-off tarmac: no rubber laid down, so paler and dustier than the racing surface
    c = mix(color(0x3a3b3f), color(0x4a4b4f), grain.mul(0.5).add(patches.mul(0.5)));
    c = mix(c, color(0x2a2b2e), smoothstep(0.65, 0.9, wear).mul(0.6));
  }
  if (!MOBILE) {
    // rubber streaks along the track where cars have run wide, and transverse joints every ~22 m
    const streak = mx_noise_float(vec2(uv().y.mul(0.9), uv().x.mul(0.02))).mul(0.5).add(0.5);
    c = c.mul(float(1).sub(smoothstep(0.62, 0.85, streak).mul(0.28)));
    const jd = abs(fract(uv().x.div(22.0)).sub(0.5).abs().sub(0.5)).mul(22.0);
    c = c.mul(float(1).sub(smoothstep(0.7, 0.15, jd).mul(0.4).mul(smoothstep(70.0, 20.0, dist))));
  }
  m.colorNode = c;
  m.roughnessNode = float(paint ? 0.62 : 0.85).sub(grain.mul(0.06));
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(grain.mul(near), 0.12);
  return wetten(m, 0.7, 0.4, 0.15);
}

/**
 * Open water: dark blue-green, nearly mirror-smooth so it picks up the sky, with two
 * drifting layers of small ripples.
 */
export function waterMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const p = positionWorld.xz;
  const t = time.mul(0.6);
  const r1 = mx_noise_float(vec3(p.mul(0.45), t));
  const r2 = mx_noise_float(vec3(p.mul(vec2(1.6, 1.1)).add(31.0), t.mul(1.7)));
  const dist = length(cameraPosition.sub(positionWorld));
  m.colorNode = mix(color(0x0f2a33), color(0x1c3d44), mx_fractal_noise_float(p.mul(0.01), 2).mul(0.5).add(0.5));
  m.roughnessNode = float(0.06);
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(r1.mul(0.6).add(r2.mul(0.4)).mul(smoothstep(400.0, 40.0, dist)), 0.25);
  return m;
}

/** Chequered start/finish line. */
export function checkerMaterial(cols, rows) {
  const m = new THREE.MeshStandardNodeMaterial();
  const c = uv().mul(vec2(cols, rows)).floor();
  const k = fract(c.x.add(c.y).mul(0.5)).mul(2.0);
  m.colorNode = mix(color(0x111111), color(0xf0f0f0), k);
  m.roughnessNode = float(0.6);
  return m;
}

/** Glossy car paint with clearcoat. */
export function paintMaterial(hex) {
  return liveryMaterial(tint(hex));
}

/**
 * Team livery paint for a body panel. `colorNode` is the team's procedural pattern;
 * `finish` sets the paint character (e.g. satin vs. high gloss).
 */
export function liveryMaterial(colorNode, finish = {}) {
  const m = new THREE.MeshPhysicalNodeMaterial();
  m.colorNode = colorNode;
  // uniforms, not constants: teams' finishes differ but their shaders can be shared
  m.roughnessNode = ufloat(finish.roughness ?? 0.32);
  m.metalnessNode = ufloat(finish.metalness ?? 0.15);
  m.clearcoatNode = ufloat(finish.clearcoat ?? 1.0);
  m.clearcoatRoughnessNode = float(0.06);
  return m;
}

/**
 * Painted aero wheel cover: team colour with an accent ring near the rim and a small
 * off-centre mark so you can see the wheel turning. Expects discFacing() uvs.
 */
export function wheelCoverMaterial(baseHex, ringHex) {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const d = uv().sub(0.5);
  const r = length(d).mul(2.0);
  const ring = smoothstep(0.76, 0.78, r).mul(smoothstep(0.88, 0.86, r));
  const mark = smoothstep(0.03, 0.02, abs(d.y)).mul(smoothstep(0.3, 0.32, r)).mul(smoothstep(0.62, 0.6, r)).mul(step(0.0, d.x));
  const hub = smoothstep(0.2, 0.18, r);
  let c = mix(tint(baseHex), tint(ringHex), ring.add(mark).clamp(0, 1));
  c = mix(c, color(0x0c0c0e), hub);
  m.colorNode = c;
  m.roughnessNode = float(0.35);
  m.metalnessNode = float(0.2);
  m.clearcoatNode = float(0.6);
  return m;
}

/**
 * Bare carbon's colour: a tiny procedural weave (as a node, to layer decals over). `w` is the
 * weave's coordinate, one unit a tow (the code-built car's uvs by default).
 */
export function carbonColor(w = uv().mul(140.0)) {
  const weave = step(0.5, fract(w.x.add(floor(w.y).mul(0.5))));
  return mix(color(0x0d0d0f), color(0x1c1c20), weave);
}
/** Bare carbon's finish, for liveryMaterial. */
export const CARBON_FINISH = { roughness: 0.42, metalness: 0.1, clearcoat: 0.3 };
// The halo's paint: satin, no clear coat (as the teams' halo fairings mostly are). Gloss there put a
// hard sun glint in the middle of the top of the driver view.
export const HALO_FINISH = { roughness: 0.62, metalness: 0.05, clearcoat: 0 };

export function carbonMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = carbonColor();
  m.roughnessNode = float(0.42);
  m.metalnessNode = float(0.1);
  return m;
}

/**
 * Sidewall lettering strip, repeated around the tyre: "P ZERO" in white (tinted with the
 * compound colour in the shader) and "PIRELLI" in yellow, told apart by the blue channel.
 */
let sidewallTex = null;
function sidewallTexture() {
  if (sidewallTex) return sidewallTex;
  const W = 2048, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  g.textBaseline = 'middle';
  g.font = 'italic 900 96px "Segoe UI", Arial, sans-serif';
  for (const [x, text, col] of [[60, 'P ZERO', '#ffffff'], [560, 'PIRELLI', '#f2c200'], [1084, 'P ZERO', '#ffffff'], [1584, 'PIRELLI', '#f2c200']]) {
    g.fillStyle = col;
    g.fillText(text, x, H / 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  sidewallTex = tex;
  return tex;
}

/**
 * Smooth slick tyre (expects tyreGeometry: uv.x around the tyre, local origin at the hub).
 * A thin compound-coloured ring and sidewall lettering sit on each sidewall; the
 * lettering also makes the wheel's rotation readable. `radius` is the outer radius.
 * The compound colour is a uniform (m.userData.compound) so a tyre change needs no new
 * shader; the pattern uses the raw geometry so it also works on instanced tyres.
 * perInstance: the colour is the geometry's `compound` attribute instead (instanced tyres
 * of every compound in one draw).
 */
export function tyreMaterial(radius, compoundHex = 0xd8261c, { perObject = false, perInstance = false } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionGeometry;
  const uniformColor = uniform(new THREE.Color(compoundHex));
  // shared by many cars (the AI's): each tyre mesh carries its own colour in
  // userData.tyreColor, so one shader serves every compound
  if (perObject) uniformColor.onObjectUpdate(({ object }) => object.userData.tyreColor ?? uniformColor.value);
  const compound = perInstance ? attribute('compound', 'vec3') : uniformColor;
  const rr = length(p.yz).div(radius); // 0.63 at the bead, 1 on the tread
  const side = smoothstep(0.55, 0.75, abs(normalGeometry.x)); // sidewall faces only
  const ring = smoothstep(0.715, 0.725, rr).mul(smoothstep(0.765, 0.755, rr)).mul(side);
  // lettering band above the ring
  const v = rr.sub(0.785).div(0.085);
  const inBand = smoothstep(0.0, 0.02, v).mul(smoothstep(1.0, 0.98, v)).mul(side);
  const tex = sidewallTexture();
  const t = texture(tex, vec2(uv().x.mul(2.0), v.clamp(0, 1)));
  const letters = mix(color(0xf2c200), compound, t.b); // white letters take the compound colour
  // rubber: very slightly mottled, scrubbed tread a touch lighter and glossier than the sidewall
  const grain = mx_noise_float(p.mul(60.0)).mul(0.012);
  const tread = smoothstep(0.75, 0.55, abs(normalGeometry.x));
  let c = mix(color(0x161617), color(0x1c1c1e), tread).add(grain);
  c = mix(c, compound, ring);
  c = mix(c, letters, t.a.mul(inBand));
  m.colorNode = c;
  m.roughnessNode = mix(float(0.86), float(0.7), tread);
  m.metalnessNode = float(0.0);
  m.userData.compound = uniformColor;
  return m;
}

export function rimMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = color(0x9a9da3);
  m.metalnessNode = float(0.9);
  m.roughnessNode = float(0.3);
  return m;
}

// Polygon offset for the flat ground layers: only needed with an ordinary depth buffer
// (main.js sets this once the renderer knows whether it got reversed-Z).
let layerOffsets = true;

/** With reversed-Z depth the ground layers need no polygon offset (layered). Call before any track is built. */
export function setLayerOffsets(on) {
  layerOffsets = on;
}

/**
 * Draw a flat ground-level material on top of the layers below it (grass < road < kerbs /
 * pit lane < paint). Each layer is built along the one under it (camber included), 5 mm
 * to a few cm above it. A reversed-Z depth buffer resolves that at any distance (about
 * 0.5 mm at 4 km), so this does nothing. An ordinary one (WebGL2 without EXT_clip_control,
 * or ?depth=classic) can't from a high or distant camera, so there the layers are also
 * pushed forward with polygon offset.
 */
export function layered(m, level) {
  if (!layerOffsets) return m;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -level;
  m.polygonOffsetUnits = -level * 2;
  return m;
}

/**
 * A horizontal coordinate along a wall, for streaks and pits (#355): on a vertical face the
 * distance along its own face (p . tangent, from the world normal), so a wall at any bearing gets
 * the same pattern; p.x + p.z was constant along the (1, -1) diagonal and smeared streaks into
 * horizontal bands there. Horizontal faces (no tangent) use a mixed x/z coordinate instead.
 * Built from the geometry normal (not normalWorld, which depends on the material's own bump).
 */
export const wallAlong = () => {
  const n = transformDirection(normalLocal, modelWorldMatrix), p = positionWorld;
  return mix(p.x.add(p.z.mul(1.618)), p.x.mul(n.z).sub(p.z.mul(n.x)), step(0.5, float(1).sub(abs(n.y))));
};

/**
 * Painted or bare concrete wall (#355), for buildings: ~1-8 m stains, rain runs down from the roof
 * line, fine pits with bump near the camera. A function of world position (merged meshes); Low
 * keeps the flat colour.
 */
export function wallMaterial(hex, roughness = 0.85) {
  if (MOBILE) return simpleMaterial(hex, roughness);
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld, near = smoothstep(90.0, 20.0, length(cameraPosition.sub(positionWorld)));
  const across = wallAlong();
  const blotch = tnoise(p.xz, 0.12).r.mul(0.6).add(tnoise(p.xz, 0.7).g.mul(0.4));
  const streak = smoothstep(0.6, 0.78, tnoise(vec2(across.mul(1.3), p.y.mul(0.12)), 1.0).g); // sparse runs: a curtain on a big flat face otherwise
  const fine = tnoise(vec2(across.mul(3.0), p.y.mul(3.0)), 0.3).a;
  m.colorNode = mix(color(hex).mul(blotch.sub(0.5).mul(0.3).add(1.0)), color(hex).mul(0.62), streak.mul(0.28).mul(near.mul(0.6).add(0.4)));
  m.roughnessNode = float(roughness).add(fine.sub(0.5).mul(0.1));
  m.metalnessNode = float(0.0);
  m.normalNode = bumpMap(fine.mul(near), 0.04);
  return m;
}

/**
 * Roller shutter / sheet-metal door (#355): horizontal ribs ~8 cm apart (a bump, so they catch the
 * light), scuffed along the bottom and grimed in patches. Roughness stays above ~0.45 so floodlights
 * don't bloom off it at night. Low keeps the flat material.
 */
export function shutterMaterial(hex, roughness = 0.55, metalness = 0.4) {
  if (MOBILE) return simpleMaterial(hex, roughness, metalness);
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld, near = smoothstep(60.0, 12.0, length(cameraPosition.sub(positionWorld)));
  const across = wallAlong();
  const rib = smoothstep(0.0, 0.5, abs(fract(p.y.div(0.08)).sub(0.5)).mul(2.0)); // 0 on the groove, 1 on the crest
  const grime = smoothstep(0.45, 0.68, tnoise(vec2(across.mul(0.5), p.y.mul(0.4)), 0.5).r);
  const scuff = smoothstep(0.55, 0.75, tnoise(vec2(across.mul(1.5), p.y.mul(2.0)), 0.7).g).mul(0.6);
  let c = color(hex).mul(mix(float(0.88), float(1.0), rib.mul(near)));
  c = mix(c, c.mul(0.62), grime.mul(0.5).mul(near.mul(0.6).add(0.4)));
  c = mix(c, c.mul(0.7), scuff.mul(near));
  m.colorNode = c;
  m.roughnessNode = float(roughness).add(grime.mul(0.12)).add(scuff.mul(0.1));
  m.metalnessNode = float(metalness).mul(float(1).sub(grime.mul(0.4)));
  m.normalNode = bumpMap(rib.mul(near), 0.05);
  return m;
}

export function simpleMaterial(hex, roughness = 0.6, metalness = 0) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = color(hex);
  m.roughnessNode = float(roughness);
  m.metalnessNode = float(metalness);
  return m;
}

/** Share of the day sky covered by cloud (0 = clear, 1 = overcast). */
export const cloudCover = uniform(0.42);
const CLOUD_HEIGHT = 1800; // m: the cloud layer, a flat sheet this far above the eye

/**
 * Up to three layers of distant ridges (src/horizon.js), drawn over `sky` farthest first:
 * a layer is the sky below the skyline's elevation angle at this bearing, tinted `ridge` and
 * washed out towards `hazeCol` (the sky at the horizon, the colour the fogged terrain
 * fades to) by the same haze model as the terrain (haze.density), more the further the
 * layer. Each fades into the haze towards its foot, so it meets the fogged ground without a seam.
 * The tables are for an eye at horizonBase; a camera higher or lower sees the ridges
 * that much lower or higher, in proportion to 1 / distance.
 */
function ridgeLayers(sky, d, hazeCol, ridge) {
  const flat = max(length(d.xz), 1e-4);
  const te = d.y.div(flat); // tangent of the elevation angle
  const bearing = atan(d.x, d.z.negate()); // 0 = north (-z), clockwise
  const tab = texture(horizonTexture, vec2(bearing.div(2 * Math.PI).add(0.5 / 360), 0.5));
  const rise = cameraPosition.y.sub(horizonBase);
  const ratio = haze.density.div(0.00042);
  const K = [1.0, 0.65, 0.3]; // haze optical depth of each layer (far, mid, near) at the base density
  const tans = [tab.b, tab.g, tab.r], dists = [horizonDist.z, horizonDist.y, horizonDist.x];
  const w = 0.0006; // edge softness, ~0.03 degrees
  for (let i = 0; i < 3; i++) {
    const t = tans[i].sub(rise.div(dists[i]));
    const inside = smoothstep(t.add(w), t.sub(w), te);
    const contrast = exp(ratio.mul(-K[i]));
    let col = mix(hazeCol, ridge, contrast);
    // lighter towards the foot of the ridge, where more haze sits in front of it
    col = mix(col, hazeCol, smoothstep(0.0, 1.0, t.sub(te).div(max(t.add(0.012), 0.012))).mul(0.85));
    sky = mix(sky, col, inside);
  }
  return sky;
}

/**
 * Day sky seen in direction `d` (a normalised direction node, d.y >= 0): the horizon to
 * zenith gradient and the sun's glow, optionally the sun disc and a layer of clouds.
 * Shared by the sky dome and the distance haze, so far land fades into the sky behind it.
 */
function daySky(d, sunDir, { sunDisc = false, clouds = false, ridges = false } = {}) {
  const h = max(d.y, 0.0);
  const horizon = color(0xcfe3f2), zenith = color(0x3a76c4);
  let sky = mix(horizon, zenith, h.pow(0.55));
  const sun = max(d.dot((Array.isArray(sunDir) ? vec3(...sunDir) : sunDir).normalize()), 0.0);
  const glow = sun.pow(12.0).mul(0.25);
  sky = sky.add(color(0xfff1d0).mul(glow));
  // distant ridgelines: under the clouds, over the sky; their haze is the horizon's colour here
  if (ridges) sky = ridgeLayers(sky, d, daySky(vec3(d.x, 0.0, d.z).normalize(), sunDir), color(0x3d5866));
  let cover = float(0.0);
  if (clouds) {
    // where the view ray meets a flat cloud sheet overhead; fbm from the noise texture
    // (large billows plus finer lumps), cut off at a threshold set by the cover
    const p = d.xz.mul(float(CLOUD_HEIGHT).div(max(h, 0.04)));
    const n = tnoise(p, 1 / 9000).r.mul(0.65).add(tnoise(p.add(vec2(3100, 1700)), 1 / 2300).g.mul(0.35));
    const th = float(1.0).sub(cloudCover).mul(0.55).add(0.25);
    // thin out into the haze towards the horizon, where the sheet is too foreshortened to read
    cover = smoothstep(th, th.add(0.16), n).mul(smoothstep(0.03, 0.22, h));
    // thick cores are grey underneath, thin edges bright, and brighter still near the sun
    const core = smoothstep(th.add(0.06), th.add(0.3), n);
    const lit = mix(float(1.05), float(0.7), core).add(glow.mul(2.0).mul(core.oneMinus()));
    const cloud = mix(color(0xffffff), horizon, smoothstep(0.35, 0.05, h).mul(0.5)).mul(lit);
    sky = mix(sky, cloud, cover);
  }
  if (sunDisc) sky = sky.add(color(0xfff1d0).mul(sun.pow(400.0).mul(2.0).mul(cover.oneMinus())));
  return sky;
}

/**
 * Sky gradient, sun glow and clouds, used as scene.backgroundNode and (prefiltered) as the
 * IBL environment. `sunDisc: false` drops the bright disc so a directional light can stand
 * in for it.
 */
/** The sun's direction as a uniform, set per circuit (src/sun.js): the sky, haze and environment read it, so a new sun needs no new shader. */
export const sunDirU = uniform(new THREE.Vector3(0.45, 0.8, 0.35));
export function skyNode(sunDir, { sunDisc = true, clouds = true, ridges = true } = {}) {
  const d = positionWorldDirection;
  const sky = daySky(d, sunDir, { sunDisc, clouds, ridges });
  // below horizon fades to a hazy ground colour
  const below = smoothstep(0.0, -0.08, d.y);
  return mix(sky, color(0x8fa38a), below);
}

/**
 * Aerial perspective, as the scene's fogNode: haze whose colour is the sky right behind
 * the shaded point (warm and bright towards the sun, bluer away from it), so distant hills
 * melt into the sky instead of into one flat grey, and whose density thins with height,
 * so valleys are hazier than ridgelines. Night (nightU = 1): a dark haze of one colour.
 * The uniforms are set per atmosphere (density) and per circuit (base: its lowest ground).
 */
export const haze = {
  density: uniform(0.00042), // 1/m at the base height
  falloff: uniform(1 / 220), // 1/m: density shrinks by e every 220 m higher
  base: uniform(0), // m
  far: uniform(4000), // m: fully hazed before the camera's far plane
  nightColor: uniform(new THREE.Color(0x0a0d15)),
};
export function hazeNode(sunDir, nightU) {
  const ray = positionWorld.sub(cameraPosition);
  const dist = max(length(ray), 1e-3);
  const dir = ray.div(dist);
  // the sky at the horizon, for points level with or below the eye
  const sky = daySky(vec3(dir.x, max(dir.y, 0.0), dir.z).normalize(), sunDir);
  const col = mix(sky, haze.nightColor, nightU);
  // optical depth through haze of density a * exp(-b (y - base)) along the ray:
  // a * exp(-b (y0 - base)) * dist * (1 - exp(-k)) / k, k = b * (rise of the ray)
  const k = haze.falloff.mul(ray.y);
  const kk = select(abs(k).lessThan(1e-3), float(1e-3), k);
  const shape = kk.negate().exp().oneMinus().div(kk);
  const tau = haze.density.mul(haze.falloff.negate().mul(cameraPosition.y.sub(haze.base)).exp()).mul(dist).mul(shape);
  const amount = max(tau.negate().exp().oneMinus(), smoothstep(haze.far.mul(0.72), haze.far.mul(0.97), dist));
  return fog(col, amount);
}

/**
 * The sky of a twilight race (Yas): the day sky and the night sky mixed by `nightU`, with a warm
 * glow low on the horizon round the sun's bearing while it sets (`sunsetU`, 0..1). The sun's
 * disc and the stars come from the two skies, each fading out as the other comes in.
 */
export function twilightSkyNode(sunDir, moonDir, nightU, sunsetU, { disc = true, ridges = true } = {}) {
  const d = positionWorldDirection;
  const day = skyNode(sunDir, { sunDisc: disc, ridges });
  const night = nightSkyNode(moonDir, { stars: disc, ridges });
  const toSun = max(d.dot(sunDir.normalize()), 0.0);
  const h = max(d.y, 0.0);
  const glow = color(0xff6a28).mul(toSun.pow(5.0).mul(h.mul(-6.0).exp()).mul(1.1))
    .add(color(0xff9a58).mul(h.mul(-12.0).exp().mul(0.22)).mul(toSun.pow(1.5)));
  return mix(day, night, nightU).add(glow.mul(sunsetU));
}

/**
 * How big the stars are (1: about a pixel), and brighter with it. High's TRAA (src/post.js)
 * sets 1.5: it blends jittered frames, and a star smaller than a pixel is missed by most
 * of them and fades out.
 */
export const starSize = uniform(1);
/** 1 while the bloom pass is drawing the main view (src/post.js), else 0: lights held down to beat the tone mapping run brighter when bloom carries the glow (#354). */
export const bloomBoost = uniform(0);

/**
 * Night sky for the floodlit races: near-black zenith, a warm glow of light pollution
 * low over the horizon from the city and the circuit's own floodlights, faint stars and
 * a moon. `stars: false` for the environment map, so the stars don't speckle reflections.
 */
export function nightSkyNode(moonDir, { stars = true, ridges = true } = {}) {
  const d = positionWorldDirection;
  const h = max(d.y, 0.0);
  let sky = mix(color(0x141a2a), color(0x020409), h.pow(0.35));
  // light dome: orange sodium/LED haze, strongest at the horizon
  sky = sky.add(color(0x6a4026).mul(h.mul(-9.0).exp().mul(0.55)));
  // ridges as dark silhouettes against the glow, hazed the same way
  if (ridges) sky = ridgeLayers(sky, d, color(0x141a2a).add(color(0x6a4026).mul(0.55)), color(0x05070b));
  const moon = max(d.dot(vec3(...moonDir).normalize()), 0.0);
  sky = sky.add(color(0xdde6ff).mul(smoothstep(0.99985, 0.9999, moon).mul(1.5).add(moon.pow(60.0).mul(0.05))));
  if (stars) {
    // tiny sparse dots: peaks of a fine noise, fading out into the horizon haze
    const n = mx_noise_float(d.mul(float(420.0).div(starSize)));
    const tw = mx_noise_float(d.mul(37.0)).mul(0.5).add(0.5);
    sky = sky.add(vec3(smoothstep(0.78, 0.95, n).mul(tw).mul(smoothstep(0.08, 0.35, h)).mul(starSize.mul(0.9))));
  }
  const below = smoothstep(0.0, -0.08, d.y);
  return mix(sky, color(0x07080b), below);
}
