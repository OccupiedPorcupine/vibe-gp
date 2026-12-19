// Road geometry measurements shared by track-check.mjs, road-report.mjs and road-shots.mjs (issue #146).
// Node only, no rendering: everything comes from TrackPath (src/trackPath.js).
//
//   spacing(P)      the centreline samples' steps against the nominal ds (the road is built as if every
//                   step were exactly ds: grade, vertical curvature, lap metres)
//   folds(P)        ribbon edges that fold back on themselves on the inside of a turn: an edge at lateral
//                   offset o folds where a step along it runs backwards against the centreline's tangent
//   pitOverlap(P)   where the pit lane's asphalt overlaps the track's, how far the lane's flat-across
//                   surface sits from the track surface under it
//   targets(P)      where to look: pit entry and exit, the tightest and the steepest corners
import { KERB_WIDTH, PIT } from '../src/trackPath.js';

// layer heights over the road's own height (src/track.js ROAD_TOP, LANE_TOP): the asphalt and the pit lane
export const ROAD_TOP = 0.02, LANE_TOP = 0.025;

/** Horizontal step from sample i to i + 1 (m), for every sample of the closed lap. */
export function steps(P) {
  const out = new Float64Array(P.N);
  for (let i = 0; i < P.N; i++) {
    const j = P.wrap(i + 1);
    out[i] = Math.hypot(P.px[j] - P.px[i], P.pz[j] - P.pz[i]);
  }
  return out;
}

export function spacing(P, lo = 1, hi = 3) {
  const st = steps(P), sorted = Array.from(st).sort((a, b) => a - b);
  const q = (f) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
  let outside = 0, worst = 0;
  for (const d of st) {
    if (d < lo || d > hi) outside++;
    worst = Math.max(worst, Math.abs(d - P.ds));
  }
  // what the uneven steps do to the grade: (true rise / true step) against (rise / ds)
  let gradeErr = 0, gradeAt = 0;
  for (let i = 0; i < P.N; i++) {
    const j = P.wrap(i + 1), run = st[i];
    if (run < 0.2) continue;
    const e = Math.abs((P.py[j] - P.py[i]) / run - (P.py[j] - P.py[i]) / P.ds);
    if (e > gradeErr) { gradeErr = e; gradeAt = i * P.ds; }
  }
  return { n: P.N, nominal: P.ds, min: sorted[0], p1: q(0.01), p99: q(0.99), max: sorted[sorted.length - 1], outside, gradeErr, gradeAt };
}

/** The ribbons of a track as per-side [name, inner offset(i), outer offset(i)] from the centreline. */
function layers(P) {
  const out = [];
  for (const [side, wall, gIn, gOut] of [[1, P.wallL, P.gravelInL, P.gravelOutL], [-1, P.wallR, P.gravelInR, P.gravelOutR]]) {
    out.push({ name: 'road', side, off: (i) => Math.min(P.hwI[i], wall[i]) });
    out.push({ name: 'kerb', side, off: (i) => P.hwI[i] + KERB_WIDTH, on: (i) => (side > 0 ? P.kerbL : P.kerbR)[i] });
    out.push({ name: 'run-off to the wall', side, off: (i) => wall[i] });
    out.push({ name: 'gravel in', side, off: (i) => gIn[i], on: (i) => gOut[i] > 0 });
    out.push({ name: 'gravel out', side, off: (i) => gOut[i], on: (i) => gOut[i] > 0 });
  }
  return out;
}

/** Folded edges: samples where the edge at the layer's offset steps backwards against the tangent. */
export function folds(P) {
  const res = [];
  for (const L of layers(P)) {
    let count = 0, first = -1, worst = 0, worstAt = -1;
    for (let i = 0; i < P.N; i++) {
      const j = P.wrap(i + 1);
      if (L.on && !(L.on(i) && L.on(j))) continue;
      const oi = L.off(i), oj = L.off(j);
      const ex = P.px[j] + P.leftX(j) * L.side * oj - (P.px[i] + P.leftX(i) * L.side * oi);
      const ez = P.pz[j] + P.leftZ(j) * L.side * oj - (P.pz[i] + P.leftZ(i) * L.side * oi);
      const along = ex * P.tx[i] + ez * P.tz[i]; // < 0: the edge runs backwards
      if (along < 0) {
        count++;
        if (first < 0) first = i;
        if (-along > worst) { worst = -along; worstAt = i; }
      }
    }
    if (count) res.push({ layer: L.name, side: L.side > 0 ? 'left' : 'right', count, first: first * P.ds, worst, worstAt: worstAt * P.ds });
  }
  return res;
}

/** Pit lane against the track where they overlap: signed height of the lane (as built: the row the mesh is made from, PitPath.row, linear between its vertices) over the track surface (m). */
export function pitOverlap(P) {
  const pit = P.pit;
  if (!pit) return null;
  let n = 0, maxAbs = 0, hi = -Infinity, lo = Infinity, at = -1;
  for (let j = 0; j < pit.N; j++) {
    const outerHw = pit.outerHw(j);
    for (let lat = -PIT.hw; lat <= outerHw; lat += PIT.rowStep / 2) { // between the row's vertices too
      const x = pit.px[j] + pit.leftX(j) * pit.outer * lat, z = pit.pz[j] + pit.leftZ(j) * pit.outer * lat;
      const q = P.query(x, z);
      if (Math.abs(q.lateral) > Math.min(P.hwI[q.i], q.lateral > 0 ? P.wallL[q.i] : P.wallR[q.i])) continue; // not on the asphalt
      const d = pit.rowY(j, lat) + LANE_TOP - (P.roadMeshY(q.s, q.lateral) + ROAD_TOP);
      n++;
      if (Math.abs(d) > maxAbs) { maxAbs = Math.abs(d); at = q.s; }
      hi = Math.max(hi, d);
      lo = Math.min(lo, d);
    }
  }
  return { points: n, maxAbs, hi: n ? hi : 0, lo: n ? lo : 0, at };
}

/** Local turn radius at sample i from the heading change over +-w m (m; Infinity on a straight). */
function radiusAt(P, i, w = 8) {
  const k = Math.max(1, Math.round(w / P.ds)), a = P.wrap(i - k), b = P.wrap(i + k);
  const h0 = Math.atan2(P.tx[a], P.tz[a]), h1 = Math.atan2(P.tx[b], P.tz[b]);
  const dh = Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)));
  return dh < 1e-6 ? Infinity : (2 * k * P.ds) / dh;
}

/** Local maxima of `score` at least `gap` m apart, best first. */
function peaks(P, score, n, gap) {
  const idx = Array.from({ length: P.N }, (_, i) => i).sort((a, b) => score(b) - score(a));
  const out = [];
  for (const i of idx) {
    if (!(score(i) > 0)) break;
    if (out.every((j) => { const d = Math.abs(i - j) * P.ds; return Math.min(d, P.length - d) >= gap; })) out.push(i);
    if (out.length >= n) break;
  }
  return out;
}

/** Real grade: rise over the true step, smoothed over ~10 m. */
function realGrade(P, i, w = 5) {
  const a = P.wrap(i - w), b = P.wrap(i + w);
  let run = 0;
  for (let k = -w; k < w; k++) run += Math.hypot(P.px[P.wrap(i + k + 1)] - P.px[P.wrap(i + k)], P.pz[P.wrap(i + k + 1)] - P.pz[P.wrap(i + k)]);
  return (P.py[b] - P.py[a]) / run;
}

/** Places to look, each { kind, label, i, s, x, y, z, yaw }; yaw is the direction of travel (0 = +z). */
export function targets(P, { corners = 5, steep = 5 } = {}) {
  const at = (kind, label, i) => ({ kind, label, i, s: i * P.ds, x: P.px[i], y: P.py[i], z: P.pz[i], yaw: Math.atan2(P.tx[i], P.tz[i]) });
  const out = [];
  if (P.pit) {
    const pit = P.pit;
    for (const [kind, s] of [['pit entry', pit.entryS], ['pit exit', pit.exitS]]) {
      const i = P.wrap(Math.round(s / P.ds));
      out.push(at(kind, kind, i));
    }
  }
  for (const i of peaks(P, (k) => (isFinite(radiusAt(P, k)) ? 1 / radiusAt(P, k) : 0), corners, 80)) out.push({ ...at('tight', `tight corner R ${radiusAt(P, i).toFixed(0)} m`, i), radius: radiusAt(P, i) });
  for (const i of peaks(P, (k) => Math.abs(realGrade(P, k)), steep, 80)) out.push({ ...at('steep', `steep ${(realGrade(P, i) * 100).toFixed(1)}%`, i), grade: realGrade(P, i) });
  return out;
}
