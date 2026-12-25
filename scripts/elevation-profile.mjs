// Elevation profile maths shared by scripts/fetch-elevation.mjs (making the profiles) and
// scripts/elevation-report.mjs / track-check (measuring them).
//
// smoothProfile: the smoothest closed profile (least total vertical curvature, a smoothing
// spline) that stays within a tolerance band of the data, with the vertical curvature
// capped everywhere (a minimum vertical-curve radius). Real roads change slope gradually,
// over vertical curves of a few hundred metres or more; a profile that merely stays in the
// band is made of straight grades joined wherever they touch its edges, so the slope jumps
// over a few tens of metres. Solved with ADMM:
//   minimise ½|D y|² + (M/2)·dist(y, band)²  subject to |D y|_i <= kappa_i ds²
// (D = second difference around the loop). The cap is hard; the band is a stiff penalty,
// so where the two can't both hold (data noisier than the cap allows) the cap wins and the
// profile leaves the band by as little as it can. smoothProfile reports how far.

/** Second difference around the loop (m): (Dy)_i = y[i-1] - 2y[i] + y[i+1]. */
function d2(y, out = new Float64Array(y.length)) {
  const n = y.length;
  for (let i = 0; i < n; i++) out[i] = y[(i - 1 + n) % n] - 2 * y[i] + y[(i + 1) % n];
  return out;
}

/** Conjugate gradients for a symmetric positive (semi)definite operator, from x (in place). */
function conjugateGradient(apply, b, x, steps, tolerance = 1e-14) {
  const n = b.length, r = new Float64Array(n), z = new Float64Array(n), Az = new Float64Array(n);
  apply(x, r);
  for (let i = 0; i < n; i++) r[i] = b[i] - r[i];
  z.set(r);
  let rr = r.reduce((s, a) => s + a * a, 0);
  for (let k = 0; k < steps && rr > tolerance; k++) {
    apply(z, Az);
    const zAz = z.reduce((s, a, i) => s + a * Az[i], 0);
    if (!(zAz > 0)) break;
    const alpha = rr / zAz;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * z[i];
      r[i] -= alpha * Az[i];
    }
    const rr2 = r.reduce((s, a) => s + a * a, 0);
    for (let i = 0; i < n; i++) z[i] = r[i] + (rr2 / rr) * z[i];
    rr = rr2;
  }
  return x;
}

/**
 * Closed profile y near `target` (m, one value every `ds` metres around the lap):
 * |d²y/ds²| <= kappa[i] (1/m) everywhere, |y - target| <= tol[i] wherever the cap allows,
 * and otherwise as smooth as possible. tol and kappa are per-sample arrays. M weighs the
 * band against smoothness (high: the smoothest profile within the band); blur (m) eases
 * each change of curvature.
 * Returns { y, outside: largest distance outside the band (m), at: its index }.
 */
export function smoothProfile(target, { tol, kappa, ds, M = 100, iterations = 6000, blur = 10, start = null }) {
  const n = target.length;
  // a long lap (the Nordschleife: 2500 samples) converges too slowly from scratch: solve it on
  // a 4x coarser grid first and start from that, so only the short wavelengths are left
  if (!start && n > 1000) {
    const F = 4, m = Math.floor(n / F);
    const down = (arr) => Array.from({ length: m }, (_, j) => arr[Math.round((j * n) / m) % n]);
    const coarse = smoothProfile(down(target), { tol: down(tol), kappa: down(kappa), ds: (ds * n) / m, M, iterations, blur: 0 });
    const c = coarse.y;
    start = Array.from({ length: n }, (_, i) => {
      const f = (i * m) / n, k = Math.floor(f), t = f - k;
      const p0 = c[(k - 1 + m) % m], p1 = c[k % m], p2 = c[(k + 1) % m], p3 = c[(k + 2) % m];
      return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
    });
  }
  const cap = Float64Array.from(kappa, (k) => k * ds * ds);
  const lo = Float64Array.from(target, (t, i) => t - tol[i]), hi = Float64Array.from(target, (t, i) => t + tol[i]);
  // ADMM split: u = y (the band), v = Dy (the cap); scaled duals p, q; penalties ru, rv
  // balanced against the residuals as it goes
  let ru = 1, rv = 1;
  // ADMM's convergence slows with the number of samples: give a long lap more iterations
  if (n > 1000) iterations = Math.round(iterations * (n / 1000) ** 2);
  const y = Float64Array.from(start ?? target);
  const u = Float64Array.from(y), v = Float64Array.from(d2(y), (k, i) => Math.min(cap[i], Math.max(-cap[i], k))), p = new Float64Array(n), q = new Float64Array(n);
  const rhs = new Float64Array(n), Dy = new Float64Array(n), tmp = new Float64Array(n), w = new Float64Array(n);
  // (1 + rv) DᵀD + ru I (D is symmetric: DᵀD = DD)
  const apply = (x, out) => {
    d2(x, w);
    d2(w, out);
    for (let i = 0; i < n; i++) out[i] = (1 + rv) * out[i] + ru * x[i];
    return out;
  };
  const norm = (f) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += f(i) ** 2;
    return Math.sqrt(s);
  };
  for (let it = 0; it < iterations; it++) {
    // y: ½|Dy|² + (ru/2)|y - u + p|² + (rv/2)|Dy - v + q|²
    for (let i = 0; i < n; i++) tmp[i] = v[i] - q[i];
    d2(tmp, rhs);
    for (let i = 0; i < n; i++) rhs[i] = ru * (u[i] - p[i]) + rv * rhs[i];
    conjugateGradient(apply, rhs, y, 60);
    d2(y, Dy);
    const uPrev = Float64Array.from(u), vPrev = Float64Array.from(v);
    // u: the band (a stiff penalty); v: the cap (hard)
    for (let i = 0; i < n; i++) {
      const x = y[i] + p[i], c = Math.min(hi[i], Math.max(lo[i], x));
      u[i] = (ru * x + M * c) / (ru + M);
      v[i] = Math.min(cap[i], Math.max(-cap[i], Dy[i] + q[i]));
      p[i] += y[i] - u[i];
      q[i] += Dy[i] - v[i];
    }
    if (it % 25 === 24) {
      const ruP = norm((i) => y[i] - u[i]), ruD = ru * norm((i) => u[i] - uPrev[i]);
      const rvP = norm((i) => Dy[i] - v[i]), rvD = rv * norm((i) => v[i] - vPrev[i]);
      if (ruP < 1e-7 && rvP < 1e-9 && ruD < 1e-7 && rvD < 1e-9) break;
      // residual balancing (Boyd et al.): the scaled duals scale inversely
      if (ruP > 10 * ruD) { ru *= 2; for (let i = 0; i < n; i++) p[i] /= 2; }
      else if (ruD > 10 * ruP) { ru /= 2; for (let i = 0; i < n; i++) p[i] *= 2; }
      if (rvP > 10 * rvD) { rv *= 2; for (let i = 0; i < n; i++) q[i] /= 2; }
      else if (rvD > 10 * rvP) { rv /= 2; for (let i = 0; i < n; i++) q[i] *= 2; }
    }
  }
  // where it hasn't fully converged (a long lap) the curvature still runs a little over the
  // cap here and there; clipping that and integrating it back would drift the heights a long
  // way over kilometres. First move to the nearest heights that keep to the cap
  // (min ½|z - y|² with |Dz| <= cap: well conditioned, and starting next to the answer).
  {
    const z = Float64Array.from(y), w = d2(z).map((k, i) => Math.min(cap[i], Math.max(-cap[i], k))), q2 = new Float64Array(n);
    const Dz = new Float64Array(n), r2 = new Float64Array(n), t2 = new Float64Array(n);
    const applyP = (x, out) => {
      d2(x, t2);
      d2(t2, out);
      for (let i = 0; i < n; i++) out[i] = out[i] + x[i];
      return out;
    };
    for (let it = 0; it < 4000; it++) {
      for (let i = 0; i < n; i++) t2[i] = w[i] - q2[i];
      d2(t2, r2);
      for (let i = 0; i < n; i++) r2[i] += y[i];
      conjugateGradient(applyP, r2, z, 60);
      d2(z, Dz);
      let worst = 0;
      for (let i = 0; i < n; i++) {
        w[i] = Math.min(cap[i], Math.max(-cap[i], Dz[i] + q2[i]));
        q2[i] += Dz[i] - w[i];
        worst = Math.max(worst, Math.abs(Dz[i]) - cap[i]);
      }
      if (worst < 1e-12) break;
    }
    y.set(z);
  }
  // finish exactly on the cap: clip the curvature, make it close around the loop (it must
  // sum to zero), and integrate the difference back into the heights
  d2(y, Dy);
  const c = Float64Array.from(Dy, (k, i) => Math.min(cap[i], Math.max(-cap[i], k)));
  const sumAt = (t) => c.reduce((s, k, i) => s + Math.min(cap[i], Math.max(-cap[i], k - t)), 0);
  let tLo = -1, tHi = 1;
  for (let k = 0; k < 100; k++) {
    const mid = (tLo + tHi) / 2;
    if (sumAt(mid) > 0) tLo = mid;
    else tHi = mid;
  }
  for (let i = 0; i < n; i++) c[i] = Math.min(cap[i], Math.max(-cap[i], c[i] - (tLo + tHi) / 2));
  // where the curvature flips straight from one side of the cap to the other (a crest into a
  // dip), the game's cubic between the stored heights overshoots it: ease every change over
  // ~3 blur widths. Not inside features (their cap is lifted): a sharp crest stays sharp.
  const sig = blur / ds, rad = Math.ceil(3 * sig), base = Math.min(...cap);
  if (sig > 0) {
    const kern = Array.from({ length: 2 * rad + 1 }, (_, k) => Math.exp(-((k - rad) ** 2) / (2 * sig * sig)));
    const ks = kern.reduce((s, a) => s + a, 0);
    const c0 = Float64Array.from(c);
    for (let i = 0; i < n; i++) {
      if (cap[i] > base * 1.001) continue;
      let acc = 0;
      for (let k = -rad; k <= rad; k++) acc += kern[k + rad] * c0[(i + k + n) % n];
      c[i] = acc / ks;
    }
    // next to a feature the average takes in some of its curvature: cap and close again
    const closeAt = (t) => c.reduce((s, k, i) => s + Math.min(cap[i], Math.max(-cap[i], k - t)), 0);
    let a = -1, b = 1;
    for (let k = 0; k < 100; k++) {
      const mid = (a + b) / 2;
      if (closeAt(mid) > 0) a = mid;
      else b = mid;
    }
    for (let i = 0; i < n; i++) c[i] = Math.min(cap[i], Math.max(-cap[i], c[i] - (a + b) / 2));
  }
  for (let i = 0; i < n; i++) c[i] -= Dy[i];
  // D δ = c - Dy, through DD δ = D(c - Dy) (singular only in a constant offset)
  const delta = conjugateGradient((x, out) => d2(d2(x, w), out), d2(c), new Float64Array(n), 20 * n, 1e-24);
  const mean = delta.reduce((s, a) => s + a, 0) / n;
  for (let i = 0; i < n; i++) y[i] += delta[i] - mean;
  let outside = 0, at = 0;
  for (let i = 0; i < n; i++) {
    const o = Math.max(lo[i] - y[i], y[i] - hi[i], 0);
    if (o > outside) [outside, at] = [o, i];
  }
  return { y: Array.from(y), outside, at };
}

/** Least-squares line through (i, y[i]) for i in [a, b] (indices may run past n: wrapped). */
function fitLine(y, a, b) {
  const n = y.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, m = 0;
  for (let i = a; i <= b; i++) {
    const v = y[((i % n) + n) % n];
    sx += i; sy += v; sxx += i * i; sxy += i * v; m++;
  }
  const k = (m * sxy - sx * sy) / (m * sxx - sx * sx);
  return { k, c: (sy - k * sx) / m }; // y = k·i + c
}

/**
 * Rebuild the data inside a documented feature, which the DEM's 25-30 m cells blur.
 * `h` is modified in place (one value every ds metres); returns a line for the log.
 *  - peakGrade: a climb or drop. Same heights and slopes at both ends and the same total
 *    climb, concentrated (or spread out, where the DEM is steeper than the documented
 *    figure) so the steepest point is peakGrade, where the data has its steepest point.
 *  - crest / dip: `{ at, radius }` (lap metres, m). The grades either side (straight
 *    lines fitted to the data on each half of the window) meet at `at` over a vertical
 *    curve of that radius: a sharp brow (or compression) the car can go light over.
 * Either way the window's ends keep the data's height and slope, so the curvature cap
 * outside the window still joins it smoothly.
 */
export function shapeFeature(h, f, ds) {
  const n = h.length;
  const at = (i) => h[((i % n) + n) % n];
  const set = (i, v) => { h[((i % n) + n) % n] = v; };
  const i0 = Math.round(f.from / ds), i1 = Math.round(f.to / ds), L = (i1 - i0) * ds;
  const slope = (i) => (at(i + 1) - at(i - 1)) / (2 * ds);
  if (f.peakGrade) {
    const dh = at(i1) - at(i0), g0 = slope(i0), g1 = slope(i1);
    let iPk = i0;
    for (let i = i0; i <= i1; i++) if (Math.abs(slope(i)) > Math.abs(slope(iPk))) iPk = i;
    const dataPeak = Math.abs(slope(iPk));
    const c = Math.min(0.8, Math.max(0.2, (iPk - i0) / (i1 - i0)));
    const warp = Math.log(0.5) / Math.log(c); // puts the bump's peak at c
    // grade = linear blend of the end slopes + a bump; sharper bump (p) = higher peak
    const build = (p) => {
      const bump = (u) => Math.sin(Math.PI * u ** warp) ** p;
      let area = 0;
      const steps = i1 - i0;
      for (let k = 0; k < steps; k++) area += bump((k + 0.5) / steps) / steps;
      const A = (dh / L - (g0 + g1) / 2) / area;
      const grade = (u) => g0 * (1 - u) + g1 * u + A * bump(u);
      let peak = 0;
      for (let k = 0; k <= 200; k++) peak = Math.max(peak, Math.abs(grade(k / 200)));
      return { grade, peak };
    };
    // p below 1 spreads the climb out (a DEM peak steeper than the documented one), above 1
    // concentrates it; it can't go below the window's average grade
    let lo = 0.05, hi = 40;
    for (let it = 0; it < 50; it++) {
      const mid = (lo + hi) / 2;
      if (build(mid).peak < f.peakGrade) lo = mid;
      else hi = mid;
    }
    const { grade, peak } = build(lo);
    let y = at(i0);
    for (let i = i0 + 1; i <= i1; i++) {
      for (let k = 0; k < 10; k++) y += grade((i - i0 - 1 + (k + 0.5) / 10) / (i1 - i0)) * ds / 10;
      set(i, y);
    }
    return `${f.name}: ${dh.toFixed(1)} m over ${L} m, peak grade ${(peak * 100).toFixed(1)}% (terrain data ${(dataPeak * 100).toFixed(1)}%)`;
  }
  if (f.crest || f.dip) {
    const { at: sAt, radius } = f.crest ?? f.dip;
    const iA = sAt / ds;
    // the grade either side: lines through the data on the outer two thirds of each half of
    // the window (the DEM has already rounded the middle off)
    const a = fitLine(h, i0, Math.floor(iA - (iA - i0) / 3)), b = fitLine(h, Math.ceil(iA + (i1 - iA) / 3), i1);
    const ga = a.k / ds, gb = b.k / ds; // grades (rise per metre)
    const half = (radius * Math.abs(gb - ga)) / 2 / ds; // half the vertical curve, in samples
    const lineA = (i) => a.k * i + a.c, lineB = (i) => b.k * i + b.c;
    // where the lines cross (near `at` if the data agrees)
    const iX = Math.abs(a.k - b.k) > 1e-9 ? (b.c - a.c) / (a.k - b.k) : iA;
    // the parabola tangent to both lines, centred on the crossing
    const curve = (i) => lineA(i) + ((b.k - a.k) * (i - (iX - half)) ** 2) / (4 * half);
    const shape = (i) => (i <= iX - half ? lineA(i) : i >= iX + half ? lineB(i) : curve(i));
    // keep the window's ends: blend the shape into the data over the outer quarter each side
    const blend = Math.max(1, Math.round((i1 - i0) / 4));
    for (let i = i0; i <= i1; i++) {
      const w = Math.min(1, (i - i0) / blend, (i1 - i) / blend);
      const s = 0.5 - 0.5 * Math.cos(Math.PI * w);
      set(i, at(i) * (1 - s) + shape(i) * s);
    }
    return `${f.name}: ${f.crest ? 'crest' : 'dip'} at ${((iX * ds) % (n * ds)).toFixed(0)} m, grade ${(ga * 100).toFixed(1)}% to ${(gb * 100).toFixed(1)}% over a ${radius} m radius`;
  }
  return `${f.name}: kept as the data has it`;
}

/** The vertical curvature a feature may reach (1/m), for its window in smoothProfile. */
export function featureKappa(f, ds, h) {
  if (f.maxCurv) return f.maxCurv;
  if (f.crest || f.dip) return 1.15 / (f.crest ?? f.dip).radius;
  // a peakGrade climb: what the rebuilt shape itself needs, with a little room
  const n = h.length, at = (i) => h[((i % n) + n) % n];
  let k = 0;
  for (let i = Math.round(f.from / ds); i <= Math.round(f.to / ds); i++) k = Math.max(k, Math.abs(at(i - 1) - 2 * at(i) + at(i + 1)) / (ds * ds));
  return k * 1.15;
}

/**
 * Measures of a closed profile `y` (m, one value every ds metres; ds small, e.g. the game's
 * 2 m samples). Curvature is measured over 10 m (as the physics feels it).
 *  - range, maxGrade
 *  - maxCurv (1/m) and where, outside `skip` windows ([from, to] lap metres)
 *  - maxSlopeChange: the largest change of grade over 100 m (100 m clear of `skip`)
 *  - jitter: mean |change of grade| between consecutive 20 m stretches (the "ripple")
 */
export function profileStats(y, ds, skip = []) {
  const n = y.length, L = n * ds;
  const at = (i) => y[((i % n) + n) % n];
  const inSkip = (s, pad = 0) => skip.some(([a, b]) => {
    const d = ((s - a) % L + L) % L; // lap metres past the window's start
    return d <= b - a + pad || d >= L - pad;
  });
  let lo = Infinity, hi = -Infinity, maxGrade = 0;
  for (let i = 0; i < n; i++) {
    lo = Math.min(lo, y[i]);
    hi = Math.max(hi, y[i]);
    maxGrade = Math.max(maxGrade, Math.abs(at(i + 1) - at(i - 1)) / (2 * ds));
  }
  const w = Math.max(1, Math.round(5 / ds)); // ±5 m
  const grade = (i, half) => (at(i + half) - at(i - half)) / (2 * half * ds);
  let maxCurv = 0, curvAt = 0, maxSlopeChange = 0, slopeAt = 0, featCurv = 0;
  const h50 = Math.round(50 / ds);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(at(i - w) - 2 * at(i) + at(i + w)) / (w * ds) ** 2;
    if (inSkip(i * ds)) featCurv = Math.max(featCurv, k);
    else if (k > maxCurv) [maxCurv, curvAt] = [k, i * ds];
    const dg = Math.abs(grade(i + h50, w) - grade(i - h50, w));
    if (!inSkip(i * ds, 50) && dg > maxSlopeChange) [maxSlopeChange, slopeAt] = [dg, i * ds];
  }
  const step = Math.max(1, Math.round(20 / ds)), m = Math.floor(n / step);
  let jitter = 0;
  for (let k = 0; k < m; k++) {
    const g1 = (at((k + 1) * step) - at(k * step)) / (step * ds), g0 = (at(k * step) - at((k - 1) * step)) / (step * ds);
    jitter += Math.abs(g1 - g0) / m;
  }
  return { length: L, range: hi - lo, maxGrade, maxCurv, curvAt, featCurv, maxSlopeChange, slopeAt, jitter };
}

/** The targets: minimum vertical-curve radius 1500 m, and so a 6.7% change of grade over 100 m. */
export const MAX_CURV = 1 / 1500;
export const MAX_SLOPE_CHANGE = 100 * MAX_CURV;
