// Where the road wears: the rubbered-in racing line, rubber laid down in the braking zones and the
// lock-up marks at the end of the heaviest ones. Pure maths on the TrackPath and the AI's racing line
// and speed plan (the braking zones furniturePlan counts the boards down to), so the marks sit where the
// cars brake. One RGBA8 texel per path sample, read by asphaltMaterial along uv.x:
//   R rubber laid in the braking zone, G the racing line's place across the road (0..1),
//   B lock-up marks (heaviest stops only), A half the road width / WIDTH_SCALE.
import { brakingZones } from './furniturePlan.js';

export const WIDTH_SCALE = 32; // m: the A channel holds half the road width / this
const HEAVY = 130 / 3.6; // m/s: a stop that sheds this much leaves lock-up marks (a few per lap)
const SKID_FROM = 52, SKID_TO = 16; // m before the corner point (where the braking is all but done)
const RUBBER_AFTER = 25; // m of rubber past the corner point

export function wearData(P, line) {
  const N = P.N, ds = P.ds, d = new Uint8Array(N * 4);
  const rubber = new Float32Array(N), skid = new Float32Array(N);
  const ramp = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
  for (const z of brakingZones(P, line)) {
    const drop = z.vTop - z.vLow;
    const strength = 0.45 + 0.55 * Math.min(1, drop / (170 / 3.6));
    let len = (z.corner - z.top + N) % N;
    const after = Math.round(RUBBER_AFTER / ds);
    for (let k = -Math.round(10 / ds); k <= len + after; k++) {
      const i = P.wrap(z.top + k);
      // builds up through the braking (hardest, so most rubber, near the end), thins out past the corner
      const into = ramp(k, 0, len * 0.6), out = 1 - ramp(k, len, len + after);
      rubber[i] = Math.max(rubber[i], strength * into * out);
    }
    if (drop > HEAVY) {
      const a = Math.round(SKID_FROM / ds), b = Math.round(SKID_TO / ds);
      for (let k = b; k <= a; k++) {
        const i = P.wrap(z.corner - k);
        skid[i] = Math.max(skid[i], ramp(k, b, b + 3) * (1 - ramp(k, a - 4, a)));
      }
    }
  }
  for (let i = 0; i < N; i++) {
    const hw = P.hwI[i];
    d[i * 4] = Math.round(Math.min(1, rubber[i]) * 255);
    d[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, (line.lat[i] + hw) / (2 * hw))) * 255);
    d[i * 4 + 2] = Math.round(Math.min(1, skid[i]) * 255);
    d[i * 4 + 3] = Math.round(Math.min(1, hw / WIDTH_SCALE) * 255);
  }
  return d;
}
