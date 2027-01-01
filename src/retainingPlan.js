// Where the road needs a retaining wall: a stretch that runs beside another, much lower stretch of the
// circuit (the descent above a chicane, a hairpin's two legs, a hillside road over the next) with so little
// ground between them that the terrain would have to fall steeper than 45 degrees. Found from the
// centreline alone, so it is the same in the terrain worker and on the main thread (no three.js here).
// The terrain drops straight to the lower road's level beyond the wall (TerrainSampler.wallLow), the
// verge's skirt is cut short there (track.js) and buildRetainingWalls (cityscape.js) draws the face.

const VERGE = 1.5; // (as terrainCore's: flat grass beyond the wall)
const TERRAIN_DROP = 0.6; // (as terrainCore's)
const MIN_DROP = 5; // m lower, at least
const MAX_SIDE = 75; // m to the lower road's centreline, at most
const MIN_RUN = 30; // m: shorter stretches are left to the terrain
const JOIN = 16; // m: flagged stretches this close are one wall
const EXT = 14; // m: the terrain's trench runs on past each end of the face, fading out over this
export const WALL_SKIRT = 0.5; // m: the verge's grass skirt beyond the wall's edge (it would stick out of the face)
export const PLANE_OUT = 0.55; // m from the verge's edge to the wall's face
export const CLEAR_BEHIND = 10.5; // m: the terrain is lowered this far behind the face too (the mesh's cells are 10 m)

/**
 * P.retaining = { runs: [{ side (+1 left, -1 right), idx[], lat[], top[], low[], reach[], fade[] }], has(i, side) }.
 * lat: metres from the centreline to the face; top: the verge's height there; low: the lower road's ground; reach:
 * metres from the face to the lower road's centreline; fade: 0..1 the wall's height and the terrain's lowering.
 */
export function planRetainingWalls(P) {
  if (P.retaining) return P.retaining;
  const N = P.N, ds = P.ds, SEP = Math.ceil(60 / ds);
  const CELL = 40, key = (cx, cz) => cx * 100003 + cz, grid = new Map();
  for (let j = 0; j < N; j++) {
    const k = key(Math.floor(P.px[j] / CELL), Math.floor(P.pz[j] / CELL));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(j);
  }
  const edgeLat = (i, side) => {
    const w = side > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i];
    const c = P.curvature[i] * side > 0 ? 0.9 / Math.abs(P.curvature[i]) : Infinity; // (the verge strip's inside-of-bend cap, track.js)
    return Math.max(P.hwI[i] + 1.6 + 0.5, Math.min(w + VERGE, c));
  };
  // per sample and side: the lower road it runs beside (index) or -1
  const lowerOf = [new Int32Array(N).fill(-1), new Int32Array(N).fill(-1)];
  const over = new Uint8Array(N); // where the road passes over another (a bridge: no wall, its approach is the bridge's)
  for (let i = 0; i < N; i += 2) {
    const cx = Math.floor(P.px[i] / CELL), cz = Math.floor(P.pz[i] / CELL);
    const lx = P.leftX(i), lz = P.leftZ(i);
    const best = [null, null]; // left, right: the smallest gap
    for (let gx = cx - 2; gx <= cx + 2; gx++) {
      for (let gz = cz - 2; gz <= cz + 2; gz++) {
        const list = grid.get(key(gx, gz));
        if (!list) continue;
        for (const j of list) {
          const sep = Math.min(Math.abs(i - j), N - Math.abs(i - j));
          if (sep < SEP) continue;
          const dy = P.py[i] - P.py[j];
          if (dy < MIN_DROP) continue;
          const dx = P.px[j] - P.px[i], dz = P.pz[j] - P.pz[i], d = Math.hypot(dx, dz);
          if (d > MAX_SIDE) continue;
          const lat = dx * lx + dz * lz;
          if (Math.abs(lat) < 0.6 * d) continue; // beside, not ahead
          const side = lat > 0 ? 1 : -1;
          const plane = edgeLat(i, side) + PLANE_OUT;
          const gap = Math.abs(lat) - plane - P.hwI[j];
          if (d < P.hwI[j] + Math.max(P.wallL[i], P.wallR[i]) + 3) over[i] = 1;
          if (gap < 0.5 || gap >= dy) continue; // (under or over it, or gentler than 45 degrees)
          const b = best[side > 0 ? 0 : 1];
          if (!b || gap < b.gap) best[side > 0 ? 0 : 1] = { j, gap };
        }
      }
    }
    if (best[0]) lowerOf[0][i] = best[0].j;
    if (best[1]) lowerOf[1][i] = best[1].j;
  }
  const near = Math.ceil(60 / (2 * ds));
  for (let i = 0; i < N; i += 2) {
    if (!over[i]) continue;
    for (let k = -near; k <= near; k++) {
      const q = (((i + 2 * k) % N) + N) % N;
      lowerOf[0][q] = lowerOf[1][q] = -1;
    }
  }
  const runs = [];
  const has = [new Uint8Array(N), new Uint8Array(N)];
  const joinN = Math.ceil(JOIN / (2 * ds)); // samples (every 2nd) that may be missing inside a run
  for (const side of [1, -1]) {
    const L = lowerOf[side > 0 ? 0 : 1];
    // start at a sample that isn't flagged, so no run wraps the start line (if every sample is, start anywhere)
    let start = 0;
    for (let i = 0; i < N; i += 2) if (L[i] < 0) { start = i; break; }
    let cur = null, miss = 0;
    const close = () => {
      if (cur && cur.idx.length * 2 * ds >= MIN_RUN) runs.push(cur);
      cur = null; miss = 0;
    };
    for (let k = 0; k < N; k += 2) {
      const i = (start + k) % N;
      if (L[i] >= 0) {
        if (!cur) cur = { side, idx: [], lower: [] };
        cur.idx.push(i); cur.lower.push(L[i]); miss = 0;
      } else if (cur) {
        if (++miss > joinN) { cur.pending = true; close(); } else { cur.idx.push(i); cur.lower.push(cur.lower[cur.lower.length - 1]); }
      }
    }
    close();
  }
  for (const r of runs) {
    // trim the fillers off the ends
    const n = r.idx.length, side = r.side, L = lowerOf[side > 0 ? 0 : 1];
    let a = 0, b = n - 1;
    while (a < b && L[r.idx[a]] < 0) a++;
    while (b > a && L[r.idx[b]] < 0) b--;
    r.idx = r.idx.slice(a, b + 1); r.lower = r.lower.slice(a, b + 1);
    // the terrain's trench runs on past the face's ends (EXT samples, fading out): the face stays a clean rectangle to its foot
    // (r.ext samples of the arrays at each end are that run-on; the wall itself is the rest)
    const E = Math.ceil(EXT / (2 * ds));
    const first = r.idx[0], lastI = r.idx[r.idx.length - 1], lo0 = r.lower[0], lo1 = r.lower[r.lower.length - 1];
    r.ext = E;
    r.idx = [...Array.from({ length: E }, (_, q) => (first - 2 * (E - q) + 2 * N) % N), ...r.idx, ...Array.from({ length: E }, (_, q) => (lastI + 2 * (q + 1)) % N)];
    r.lower = [...Array(E).fill(lo0), ...r.lower, ...Array(E).fill(lo1)];
    const m = r.idx.length;
    r.lat = new Array(m); r.top = new Array(m); r.low = new Array(m); r.reach = new Array(m); r.fade = new Array(m);
    for (let k = 0; k < m; k++) {
      const i = r.idx[k], j = r.lower[k];
      const lat = side * (edgeLat(i, side) + PLANE_OUT);
      r.lat[k] = lat;
      r.top[k] = Math.min(P.roadY(i, lat), P.roadMeshY(i * ds, lat)) - 0.03 + 0.02; // (the verge's level, and a coping 2 cm proud)
      r.low[k] = P.py[j] - TERRAIN_DROP;
      const dx = P.px[j] - P.px[i], dz = P.pz[j] - P.pz[i];
      r.reach[k] = Math.min(MAX_SIDE, Math.abs(dx * P.leftX(i) + dz * P.leftZ(i)) - Math.abs(lat));
      const into = Math.min(k - E + 1, m - E - k); // the wall's own samples count from 1; the run-on's are 0 and below
      const f = Math.min(1, Math.max(0, 1 + into * 2 * ds / EXT));
      r.fade[k] = f * f * (3 - 2 * f);
    }
    // the lower road's level along the wall: smooth (it jumps where the nearest point changes)
    const sm = r.low.map((_, k) => {
      let s = 0, c = 0;
      for (let q = Math.max(0, k - 3); q <= Math.min(m - 1, k + 3); q++) { s += r.low[q]; c++; }
      return s / c;
    });
    r.low = sm;
    // never above the wall's own top
    for (let k = 0; k < m; k++) r.low[k] = Math.min(r.low[k], r.top[k] - 3);
    for (let k = -1; k <= 1; k++) for (const i of r.idx.slice(E, m - E)) has[side > 0 ? 0 : 1][(i + k + N) % N] = 1;
  }
  P.retaining = { runs, has: (i, side) => has[side > 0 ? 0 : 1][i] === 1 };
  return P.retaining;
}
