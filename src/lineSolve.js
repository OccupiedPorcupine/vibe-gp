// The minimum-curvature racing line (#206): the lateral offsets that minimise the squared curvature of the path
// p = centreline + offset * left normal, within the limits hi / lo (the road's width and the walls).
//
// A path's curvature is about |p[i-1] - 2 p[i] + p[i+1]| / ds^2, ds being the spacing of the points ALONG THE PATH. The samples
// are even along the centreline, and inside a corner the path's points bunch up (ds is less than the centreline's), so the
// same second difference there is a tighter curve than it looks. Summing the plain second differences under-prices going
// deep on the inside, and the more room the inside has the deeper the line goes: at COTA's Turn 1 with its real widths the
// apex went 5.4 -> 7.3 m inside and the radius fell from 10 m to 7 (issue #232). So the terms of
//   E = sum w[i] |p[i-1] - 2 p[i] + p[i+1]|^2   (curvature squared, integrated over the path's own length)
// are weighted by w = (centreline spacing / path spacing)^3 (the curvature's 1/ds^4, times the length ds the term stands for).
// w depends on the path, so the line is solved a few times (a level's rounds), the weights renewed from the line the last solve gave.
//
// For fixed weights E is quadratic in the offsets with a pentadiagonal matrix, so each solve is exact rather than iterated
// (the projected gradient method this replaces converged too slowly once the weights grew in a tight corner): an active-set
// method, each step a banded Cholesky solve with the offsets at their limits held there. It runs coarse (every 8th sample)
// to fine (every sample), the coarse line giving the fine one its starting set of limits and its weights: 5-20 ms a track,
// 50 ms on the Nordschleife.

const LEVELS = [{ D: 8, rounds: 2 }, { D: 1, rounds: 2 }]; // a level's rounds: solves, the weights renewed before each
const WEIGHT_POWER = 3, WEIGHT_MAX = 100; // (a weight above ~15 would mean a path 2.5 times tighter than the centreline: a hairpin at the limit)

// GAMMA: a weight on the offsets' own second difference. Without it the line crosses the road in a chicane as the straightest
// diagonal and the car, which follows with some lag, runs 2 m past its edge (Jeddah, Monaco: no clean lap to learn from).
const GAMMA = 0.3; // (a per-sample weight can be passed to minCurvatureLine)

const ACTIVE_MAX = 25; // steps of the active set a solve may take (it settles in about 10-20; what is left changes a few samples by cm)
const BW = 4; // half bandwidth of the matrix in the folded order (0, M-1, 1, M-2, ...) that makes the cyclic band a plain band

function solveLevel(P, hi, lo, D, init, rounds, gam = null) {
  const N = P.N, M = Math.floor(N / D);
  const nx = new Float64Array(M), nz = new Float64Array(M), cx = new Float64Array(M), cz = new Float64Array(M);
  const h = new Float64Array(M), l = new Float64Array(M), gm = new Float64Array(M).fill(GAMMA);
  for (let j = 0; j < M; j++) {
    const i = j * D;
    nx[j] = P.leftX(i); nz[j] = P.leftZ(i); cx[j] = P.px[i]; cz[j] = P.pz[i]; h[j] = Math.max(0, hi[i]); l[j] = Math.min(0, lo[i]); if (gam) gm[j] = gam[i];
  }
  const x = Float64Array.from({ length: M }, (_, j) => Math.min(h[j], Math.max(l[j], init[j * D])));
  const wrap = (i) => (i < 0 ? i + M : i >= M ? i - M : i);
  const half = Math.ceil(M / 2), pos = new Int32Array(M);
  for (let j = 0; j < M; j++) pos[j] = j < half ? 2 * j : 2 * (M - 1 - j) + 1;
  // r[i]: the centreline's own second difference; seg0[i]: the centreline's spacing from sample i to the next
  const rx = new Float64Array(M), rz = new Float64Array(M), seg0 = new Float64Array(M), seg = new Float64Array(M), w = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    const a = wrap(i - 1), b = wrap(i + 1);
    rx[i] = cx[a] - 2 * cx[i] + cx[b]; rz[i] = cz[a] - 2 * cz[i] + cz[b];
    seg0[i] = Math.hypot(cx[b] - cx[i], cz[b] - cz[i]);
  }
  const H0 = new Float64Array(M), H1 = new Float64Array(M), H2 = new Float64Array(M), b = new Float64Array(M); // H[j][j+k], k = 0, 1, 2
  const AB = new Float64Array(M * (BW + 1)), rhs = new Float64Array(M), sol = new Float64Array(M), g = new Float64Array(M);
  const fixed = new Uint8Array(M);
  const Hx = (j, xs) => H0[j] * xs[j] + H1[j] * xs[wrap(j + 1)] + H1[wrap(j - 1)] * xs[wrap(j - 1)] + H2[j] * xs[wrap(j + 2)] + H2[wrap(j - 2)] * xs[wrap(j - 2)];
  const z = new Float64Array(M);
  const lim = (j) => (x[j] >= h[j] - 1e-9 ? h[j] : l[j]); // (read only for the fixed offsets)
  for (let round = 0; round < rounds; round++) {
    // the weights, from the path as it stands
    for (let i = 0; i < M; i++) { const c = wrap(i + 1); seg[i] = Math.hypot(cx[c] + nx[c] * x[c] - cx[i] - nx[i] * x[i], cz[c] + nz[c] * x[c] - cz[i] - nz[i] * x[i]); }
    for (let i = 0; i < M; i++) {
      const a = wrap(i - 1);
      w[i] = Math.min(WEIGHT_MAX, Math.max(1 / WEIGHT_MAX, ((seg0[a] + seg0[i]) / Math.max(1e-6, seg[a] + seg[i])) ** WEIGHT_POWER));
    }
    // the quadratic: E = const + 2 b.x + x.H.x
    H0.fill(0); H1.fill(0); H2.fill(0); b.fill(0);
    for (let i = 0; i < M; i++) {
      const a = wrap(i - 1), c = wrap(i + 1), wi = w[i];
      // a_i = r_i + n_a x_a - 2 n_i x_i + n_c x_c
      const v0x = nx[a], v0z = nz[a], v1x = -2 * nx[i], v1z = -2 * nz[i], v2x = nx[c], v2z = nz[c];
      b[a] += wi * (v0x * rx[i] + v0z * rz[i]); b[i] += wi * (v1x * rx[i] + v1z * rz[i]); b[c] += wi * (v2x * rx[i] + v2z * rz[i]);
      H0[a] += wi * (v0x * v0x + v0z * v0z); H0[i] += wi * (v1x * v1x + v1z * v1z); H0[c] += wi * (v2x * v2x + v2z * v2z);
      const d01 = wi * (v0x * v1x + v0z * v1z), d12 = wi * (v1x * v2x + v1z * v2z), d02 = wi * (v0x * v2x + v0z * v2z);
      H1[a] += d01; H1[i] += d12; H2[a] += d02;
    }
    for (let i = 0; i < M; i++) { // GAMMA: (x[i-1] - 2 x[i] + x[i+1])^2 on each sample
      const a = wrap(i - 1), c = wrap(i + 1), G = gm[i];
      H0[a] += G; H0[i] += 4 * G; H0[c] += G; H1[a] -= 2 * G; H1[i] -= 2 * G; H2[a] += G;
    }
    for (let i = 0; i < M; i++) H0[i] += 1e-9;
    // active set (primal-dual): the offsets held at a limit are those the energy still pushes into it
    for (let j = 0; j < M; j++) fixed[j] = x[j] >= h[j] - 1e-9 || x[j] <= l[j] + 1e-9 ? 1 : 0;
    for (let iter = 0; iter < ACTIVE_MAX; iter++) {
      // the system in the folded order: a fixed offset is a row of the identity, the others take its contribution to the right
      AB.fill(0);
      const put = (j, m, v) => { const pj = pos[j], pm = pos[m], hi_ = Math.max(pj, pm), k = hi_ - Math.min(pj, pm); AB[hi_ * (BW + 1) + k] += v; };
      for (let j = 0; j < M; j++) {
        if (fixed[j]) { put(j, j, 1); rhs[pos[j]] = x[j] >= h[j] - 1e-9 ? h[j] : l[j]; continue; }
        put(j, j, H0[j]);
        let r = -b[j];
        const f1 = wrap(j + 1), f2 = wrap(j + 2), b1 = wrap(j - 1), b2 = wrap(j - 2);
        if (fixed[f1]) r -= H1[j] * lim(f1); else put(j, f1, H1[j]);
        if (fixed[f2]) r -= H2[j] * lim(f2); else put(j, f2, H2[j]);
        if (fixed[b1]) r -= H1[b1] * lim(b1);
        if (fixed[b2]) r -= H2[b2] * lim(b2);
        rhs[pos[j]] = r;
      }
      cholSolve(AB, rhs, sol, z, M);
      for (let j = 0; j < M; j++) g[j] = sol[pos[j]];
      let changed = 0;
      for (let j = 0; j < M; j++) {
        const xj = g[j], gj = Hx(j, g) + b[j]; // the unclamped solution and its gradient (minus the multiplier of a limit)
        const f = (-gj + H0[j] * (xj - h[j]) > 0) || (gj + H0[j] * (l[j] - xj) > 0) ? 1 : 0;
        if (f !== fixed[j]) changed++;
        fixed[j] = f;
        x[j] = Math.min(h[j], Math.max(l[j], xj));
      }
      if (!changed) break;
    }
  }
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const j = Math.min(M - 1, Math.floor(i / D));
    const u = Math.min(1, (i - j * D) / D);
    out[i] = x[j] + (x[(j + 1) % M] - x[j]) * u;
  }
  return out;
}

function cholSolve(AB, rhs, sol, z, M) {
  const W = BW + 1;
  for (let p = 0; p < M; p++) {
    for (let q = Math.max(0, p - BW); q <= p; q++) {
      let s = AB[p * W + (p - q)];
      for (let r = Math.max(0, p - BW, q - BW); r < q; r++) s -= AB[p * W + (p - r)] * AB[q * W + (q - r)];
      AB[p * W + (p - q)] = q === p ? Math.sqrt(Math.max(s, 1e-12)) : s / AB[q * W];
    }
  }
  for (let p = 0; p < M; p++) {
    let s = rhs[p];
    for (let q = Math.max(0, p - BW); q < p; q++) s -= AB[p * W + (p - q)] * z[q];
    z[p] = s / AB[p * W];
  }
  for (let p = M - 1; p >= 0; p--) {
    let s = z[p];
    for (let q = p + 1; q <= Math.min(M - 1, p + BW); q++) s -= AB[q * W + (q - p)] * sol[q];
    sol[p] = s / AB[p * W];
  }
}

/** The minimum-curvature offsets (m, left +) for the track path P within hi[i] (left) and lo[i] (right, negative). */
export function minCurvatureLine(P, hi, lo, gamma = null) {
  let lat = new Float64Array(P.N);
  for (const { D, rounds } of LEVELS) lat = solveLevel(P, hi, lo, D, lat, rounds, gamma);
  return lat;
}
