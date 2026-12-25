// The minimum-curvature racing line (#206): the lateral offsets that minimise the total squared curvature
// E = sum |p[i-1] - 2 p[i] + p[i+1]|^2 of the path p = centreline + offset * left normal, within the limits
// hi / lo (the road's width and the walls). E is quadratic in the offsets, so a projected, accelerated
// gradient method (FISTA) solves it; it runs coarse to fine (every 8th, 4th, 2nd, then every sample), each level
// starting from the one before, which gets within 0.5% of the converged lap in about 15-50 ms a track.
// (The smoothing it replaces pulled each point to the midpoint of a +-12 m chord, which stops measuring
// curvature below about R 25 m: its fixed point sat on the apex-side limit through the corner and the
// straight after it.)

const LEVELS = [{ D: 8, iters: 300 }, { D: 4, iters: 150 }, { D: 2, iters: 100 }, { D: 1, iters: 60 }];

// GAMMA: a weight on the offsets' own second difference. Without it the line crosses the road in a chicane as the straightest
// diagonal and the car, which follows with some lag, runs 2 m past its edge (Jeddah, Monaco: no clean lap to learn from).
const GAMMA = 0.3, EXTRA = 0;
function solveLevel(P, hi, lo, D, init, iters) {
  const N = P.N, M = Math.floor(N / D);
  const nx = new Float64Array(M), nz = new Float64Array(M), cx = new Float64Array(M), cz = new Float64Array(M);
  const h = new Float64Array(M), l = new Float64Array(M);
  for (let j = 0; j < M; j++) {
    const i = j * D;
    nx[j] = P.leftX(i); nz[j] = P.leftZ(i); cx[j] = P.px[i]; cz[j] = P.pz[i]; h[j] = Math.max(0, hi[i] - EXTRA); l[j] = Math.min(0, lo[i] + EXTRA);
  }
  const x = Float64Array.from({ length: M }, (_, j) => init[j * D]), y = Float64Array.from(x);
  const xp = new Float64Array(M), g = new Float64Array(M), ax = new Float64Array(M), az = new Float64Array(M);
  const wrap = (i) => (i < 0 ? i + M : i >= M ? i - M : i);
  const step = 1 / (32 * (1 + GAMMA));
  const d2 = new Float64Array(M); // 1 / (the gradient's Lipschitz bound: 16 x 2)
  let t = 1;
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < M; i++) {
      const a = wrap(i - 1), b = wrap(i + 1);
      ax[i] = cx[a] + nx[a] * y[a] - 2 * (cx[i] + nx[i] * y[i]) + cx[b] + nx[b] * y[b];
      az[i] = cz[a] + nz[a] * y[a] - 2 * (cz[i] + nz[i] * y[i]) + cz[b] + nz[b] * y[b];
    }
    for (let j = 0; j < M; j++) {
      const a = wrap(j - 1), b = wrap(j + 1);
      g[j] = 2 * (nx[j] * (ax[a] + ax[b] - 2 * ax[j]) + nz[j] * (az[a] + az[b] - 2 * az[j]));
    }
    if (GAMMA) {
      for (let i = 0; i < M; i++) d2[i] = y[wrap(i - 1)] - 2 * y[i] + y[wrap(i + 1)];
      for (let j = 0; j < M; j++) g[j] += 2 * GAMMA * (d2[wrap(j - 1)] - 2 * d2[j] + d2[wrap(j + 1)]);
    }
    xp.set(x);
    for (let i = 0; i < M; i++) x[i] = Math.min(h[i], Math.max(l[i], y[i] - g[i] * step));
    const tn = (1 + Math.sqrt(1 + 4 * t * t)) / 2;
    const m = (t - 1) / tn;
    for (let i = 0; i < M; i++) y[i] = x[i] + m * (x[i] - xp[i]);
    t = tn;
  }
  // back to every sample (linear; past the last coarse sample towards the first)
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const j = Math.min(M - 1, Math.floor(i / D));
    const u = Math.min(1, (i - j * D) / D);
    out[i] = x[j] + (x[(j + 1) % M] - x[j]) * u;
  }
  return out;
}

/** The minimum-curvature offsets (m, left +) for the track path P within hi[i] (left) and lo[i] (right, negative). */
export function minCurvatureLine(P, hi, lo) {
  let lat = new Float64Array(P.N);
  for (const { D, iters } of LEVELS) lat = solveLevel(P, hi, lo, D, lat, iters);
  return lat;
}
