// The skyline around the circuit, as a 360 x 1 texture the sky shader reads (skyNode in
// materials.js). Three distance bands (nearer ridges in front), r/g/b = the tangent of the
// elevation angle of the highest ground at that bearing, as seen from the circuit's mean
// ground height `base`. Bearing 0 = north, clockwise; world -z is north and +x east.
//
// Circuits with real data (src/tracks/horizon/<id>.js, scripts/fetch-horizon.mjs) show their
// own ridgelines; the others get ridges made from noise, seeded by the circuit's id, so each
// still has a stable, plausible skyline (a gentle one: the real Ardennes are 2 degrees up).
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

const N = 360;
const d2r = Math.PI / 180;
const data = new Uint16Array(N * 4);
export const horizonTexture = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.HalfFloatType);
horizonTexture.wrapS = THREE.RepeatWrapping;
horizonTexture.minFilter = horizonTexture.magFilter = THREE.LinearFilter;
horizonTexture.generateMipmaps = false;

/** Eye height the tables were measured from (m above sea level), and each band's nominal distance (m). */
export const horizonBase = uniform(0);
export const horizonDist = uniform(new THREE.Vector3(6000, 13000, 24000));

const hash = (s) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ (h >>> 13)), (h >>> 0) / 4294967296);
};

/** Ridges from noise: a few sine ridges of random phase, folded so peaks are sharper than valleys. */
export function fallbackHorizon(id) {
  const rnd = hash(id || 'oval');
  const amp = [1.1, 0.8, 0.45]; // degrees of the tallest ridges, nearest band first
  return {
    base: 0,
    dist: [6000, 13000, 24000],
    bands: amp.map((a, b) => {
      const waves = Array.from({ length: 5 }, (_, k) => ({ f: 2 + k * 2 + Math.floor(rnd() * 3) + b, p: rnd() * 6.283, w: 1 / (1 + k * 0.7) }));
      return Array.from({ length: N }, (_, d) => {
        let s = 0, ws = 0;
        for (const { f, p, w } of waves) { s += Math.sin(d * d2r * f + p) * w; ws += w; }
        const v = Math.abs(s / ws); // 0..1, ridge-like
        return Math.round(a * 100 * (0.15 + 0.85 * v * v));
      });
    }),
  };
}

/** Load a circuit's skyline ({ base, dist, bands } from src/tracks/horizon/<id>.js, or null for the noise fallback). */
export function setHorizon(h, id) {
  const { base, dist, bands } = h ?? fallbackHorizon(id);
  horizonBase.value = base;
  horizonDist.value.set(...dist);
  for (let i = 0; i < N; i++) {
    for (let b = 0; b < 3; b++) data[i * 4 + b] = THREE.DataUtils.toHalfFloat(Math.tan(bands[b][i] * 0.01 * d2r));
    data[i * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  horizonTexture.needsUpdate = true;
}
