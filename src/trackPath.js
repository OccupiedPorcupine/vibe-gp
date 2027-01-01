// Pure track-path maths: sampling a closed centreline, curvature, kerb placement,
// wall clearance and nearest-point queries. No rendering, so Node scripts can use it.
//
// Track definition format (see src/tracks/*.js):
//   points: [[x, y], ...] closed loop of centreline control points in metres,
//           map coordinates with +x = east and +y = north. points[0] is the
//           start/finish line and the order of points is the racing direction.
//   gridAt (optional): where the starting grid's start line is, in true lap metres from the
//           start/finish line, where the circuit starts the race from a line of its own further
//           up the straight (Silverstone, Mexico City, Las Vegas, Singapore). The grid slots,
//           their painted boxes and the start gantry go from it; the start/finish line (s = 0)
//           stays the timing line: laps, sectors and the flag. Without it the grid starts at s = 0.
//   width:  asphalt width in metres (default 14)
//   elevation (optional): [h, ...] centreline heights in metres, evenly spaced around
//           the lap from the start line. The road is level across its width; world
//           heights are relative to the start line (py = 0 there).
//   kerb (optional): { colors: [a, b] } the two kerb stripe colours (default red/white)
//   land.banking (optional, src/tracks/land/<id>.js): banked corners. The road tilts about
//           its centreline, out to the kerb's outer edge; the run-off beyond is level with
//           that edge (roadY). Everything else in this file is the centreline height.
//   pitlane (optional): { points: [[x, y], ...] } open polyline of the pit lane's
//           centreline in the same map coordinates, in the driving direction, from
//           the point where it leaves the track to the point where it rejoins.
//           hug: true pulls a lane that real data puts well away from the track (Monaco's,
//           midway between the start straight and the Swimming Pool) in beside it, a pit
//           wall's width off, so the garage block behind it stays clear of other roads.
//           open: [[from, to], ...] lap metres where only paint and kerbs separate the
//           lane from the track (the Nürburgring's last corner): no pit wall there.
//
// World mapping: world.x = x, world.z = -y (so north is -Z, and a top-down view
// with -Z up matches the map).
//
// Barriers are explicit polylines (this.walls): the two main walls, opened where the
// pit lane merges, pulled in to form the pit wall where the lane runs beside the
// track, plus the pit lane's outer wall and short closing walls at the merges. The
// car's collision boxes collide with their segments (wallContactBox), so any layout works.
import { CatmullRomCurve3, Vector3 } from 'three/webgpu';
import { RUNOFF } from './tracks/runoff.js';
import { speedProfile, findCorners, wantedWalls, clearWidened, autoSurfaces } from './runoffPlan.js';

export const KERB_WIDTH = 1.6;
export const WALL_THICKNESS = 0.6;
export const DEFAULT_RUNOFF = 14;
const KERB_RADIUS = 320; // corners tighter than this get kerbs (m)
export const TYRE_DEPTH = 2.1; // depth of a tyre barrier stacked against the wall (m)
const CLOSE_CLEAR = 3; // m: the least a pit entry or exit closing wall keeps off the track's asphalt (TrackPath.closeWall)
const TYRE_RADIUS = 300; // corners tighter than this get tyre barriers on the outside (m)
// Sections further apart in height than this cross on a bridge (Suzuka's figure of eight):
// they don't squeeze each other's walls, and their walls don't collide with each other.
export const GRADE_SEP = 4;
const BRIDGE_WALL = 3.5; // run-off (m) beside each road where the two cross
// sausage kerb: a raised yellow strip behind the painted kerb, its inner edge `gap` past
// the kerb's outer edge (m)
export const SAUSAGE = { gap: 0.15, width: 0.45, height: 0.11 };

/** The most cars on a grid: 11 teams of two (gridPose / gridS go back 8 m a slot; the painted boxes cover them all). */
export const GRID_SLOTS = 22;

export const PIT = {
  maxGrade: 0.14, // steepest the lane surface may climb or fall; it eases to this where the track jumps (#351)
  hw: 3.5, // half width of the pit lane's fast lane (m)
  apron: 5, // working lane in front of the garages (m)
  speedLimit: 80 / 3.6, // m/s
  rowStep: 0.5, // m between the vertices across the lane's surface (the surface follows the track's, which isn't flat across)
  drapeBlend: 0.75, // m beyond the track's asphalt over which the lane's surface blends from the track's back to its own flat profile
  wallGap: 1.6, // gap between track edge and pit lane edge needed for a pit wall (m)
  wallClear: 0.3, // outer wall face distance outside the lane edge (m)
  garages: 11, // one per team on the grid
  garagePitch: 24, // m of frontage per garage
  garageDepth: 16, // m from the facade to the back of the garage block
  garageMargin: 1.5, // m the block's back stays outside any other section's barrier (the grass keeps the same)
  // pit box painted on the working lane in front of each team's garage; the car's
  // origin stops on its centre with the front axle on the stop line
  box: { length: 7.2, width: 3.4, stopLine: 1.75 },
  boxTol: { along: 1.6, across: 1.1, yaw: 0.45 }, // how well the car must stop to be "in the box"
};

export class TrackPath {
  constructor(def) {
    this.def = def;
    this.width = def.width ?? 14; // the default road width: where def.widths has none
    this.gridAt = def.gridAt ?? 0; // the grid's start line (true lap metres), when it isn't the timing line
    this.runoff = def.runoff ?? DEFAULT_RUNOFF;
    this.sample();
    this.tunnels = (this.def.tunnels ?? []).map(([a, b]) => [this.trueAt(a), this.trueAt(b)]); // true lap metres
    this.sampleWidth();
    this.sampleElevation();
    this.computeKerbs();
    this.computeBanking();
    this.pit = def.pitlane ? new PitPath(this, def.pitlane) : null;
    this.computeWalls();
    this.applyPitWalls();
    this.computeTyreBarriers();
    this.computeRunoff();
    this.buildWallLines();
    this.buildWallIndex();
  }

  sample() {
    const pts = this.def.points.map(([x, y]) => new Vector3(x, 0, -y));
    let chord = 0;
    for (let k = 0; k < pts.length; k++) chord += pts[k].distanceTo(pts[(k + 1) % pts.length]);
    // The samples are spaced evenly by true arc length (a fine arc-length table: a division
    // every ~0.25 m). three.js's default 200 divisions space them 0.4-7 m apart on a typical
    // lap and put every lap metre up to 19 m from the true one.
    const curve = new CatmullRomCurve3(pts, true, 'centripetal');
    curve.arcLengthDivisions = Math.max(2000, Math.ceil(chord * 4));
    const length = curve.getLength();
    const N = Math.max(200, Math.round(length / 2));
    // The legacy sampling (the default 200 divisions; a division per metre over 10 km, where
    // three.js's table went wrong) that the learned AI pace and the hand-matched lap metres
    // (def.widths, def.tunnels) were made against: for every sample, its lap metre there.
    const old = new CatmullRomCurve3(pts, true, 'centripetal');
    if (chord > 10000) old.arcLengthDivisions = Math.round(chord);
    const oldLength = old.getLength();
    const oldCum = old.getLengths(), D = oldCum.length - 1;
    this.legacyS = new Float64Array(N);
    const sp = new Array(N);
    for (let i = 0; i < N; i++) {
      const t = curve.getUtoTmapping(i / N);
      sp[i] = curve.getPoint(t);
      const f = t * D, k = Math.min(D - 1, Math.floor(f));
      this.legacyS[i] = oldCum[k] + (oldCum[k + 1] - oldCum[k]) * (f - k);
    }
    this.legacyLength = oldLength;
    this.N = N;
    this.length = length;
    this.ds = length / N;
    this.px = new Float64Array(N);
    this.pz = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      this.px[i] = sp[i].x;
      this.pz[i] = sp[i].z;
    }
    // tangent (unit), left normal, heading (yaw: forward = (sin, cos))
    this.tx = new Float64Array(N);
    this.tz = new Float64Array(N);
    this.heading = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = this.wrap(i - 1), b = this.wrap(i + 1);
      let dx = this.px[b] - this.px[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
      this.heading[i] = Math.atan2(this.tx[i], this.tz[i]);
    }
    // signed curvature: + = turning left (yaw increasing)
    const raw = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const d = angleDiff(this.heading[this.wrap(i + 1)], this.heading[this.wrap(i - 1)]);
      raw[i] = d / (2 * this.ds);
    }
    this.curvature = boxFilter(raw, 3);
  }

  wrap(i) {
    return ((i % this.N) + this.N) % this.N;
  }

  /**
   * Road half width along the lap: hwI[i] at each sample, hwAt(s) at any lap metre. A track
   * with def.widths [{ at, width }, ...] (lap metres from the start line, a closed loop) has
   * the width blended smoothly between the knots; with none it is def.width everywhere.
   * hwMin / hwMax: the narrowest / widest it gets.
   */
  sampleWidth() {
    const N = this.N, w = this.def.widths;
    this.hwI = new Float64Array(N);
    if (!w?.length) {
      this.hwI.fill(this.width / 2);
      this.widthKnots = null;
    } else {
      this.widthKnots = [...w].sort((a, b) => a.at - b.at);
      for (let i = 0; i < N; i++) this.hwI[i] = this.hwAtLegacy(this.legacyS[i]);
    }
    this.hwMin = Math.min(...this.hwI);
    this.hwMax = Math.max(...this.hwI);
  }

  /** The road's half width at a car's nearest centreline sample (`trackIndex`, -1 before it has one). */
  hwNear(i) {
    return this.hwI[i < 0 ? 0 : i % this.N];
  }

  /** The road's half width (m) at lap metre s (wraps round the lap). */
  hwAt(s) {
    return this.hwAtLegacy(this.legacyAt(s));
  }

  /**
   * Lap metres as the learned AI pace (src/tracks/aipace.js) and the hand-matched def.widths /
   * def.tunnels were made in: the old, uneven sampling's. legacyS[i] is sample i's;
   * legacyAt(s) maps a true lap metre to it, trueAt(l) back. (The learned AI pace is in true
   * metres since #143; ai-learn's LEGACY seeding still reads the old arrays through legacyAt.)
   *
   * legacyAt: a true lap metre as the legacy one (piecewise linear between the samples).
   */
  legacyAt(s) {
    const L = this.length, N = this.N;
    const f = (((s % L) + L) % L) / this.ds, i = Math.min(N - 1, Math.floor(f));
    const a = this.legacyS[i], b = i + 1 < N ? this.legacyS[i + 1] : this.legacyLength;
    return a + (b - a) * (f - i);
  }

  /** A legacy lap metre as the true one. */
  trueAt(l) {
    const L = this.legacyLength, N = this.N, S = this.legacyS;
    l = ((l % L) + L) % L;
    let lo = 0, hi = N - 1; // the last sample whose legacy metre is <= l
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (S[m] <= l) lo = m; else hi = m - 1;
    }
    const a = S[lo], b = lo + 1 < N ? S[lo + 1] : L;
    return (lo + (b > a ? (l - a) / (b - a) : 0)) * this.ds;
  }

  hwAtLegacy(s) {
    const k = this.widthKnots;
    if (!k) return this.width / 2;
    const L = this.legacyLength, n = k.length;
    s = ((s % L) + L) % L;
    let j = 0; // the last knot at or before s (the last one wraps from the previous lap)
    while (j < n && k[j].at <= s) j++;
    const a = k[(j - 1 + n) % n], b = k[j % n];
    let sa = a.at, sb = b.at;
    if (sa > s) sa -= L; // before the first knot: the last one is the previous lap's
    if (sb <= s) sb += L; // after the last: the first one is next lap's
    const t = sb > sa ? (s - sa) / (sb - sa) : 0;
    return (a.width + (b.width - a.width) * t * t * (3 - 2 * t)) / 2;
  }

  /**
   * Heights along the lap: py (m, relative to the start line), grade (dh/ds) and
   * vertical curvature vcurv (d²h/ds², 1/m; + = a dip that compresses the car).
   */
  sampleElevation() {
    const N = this.N, e = this.def.elevation;
    this.py = new Float64Array(N);
    if (e?.length > 3) {
      const n = e.length, at = (k) => e[((k % n) + n) % n] - e[0];
      for (let i = 0; i < N; i++) {
        const f = (i / N) * n, k = Math.floor(f), t = f - k; // by true lap fraction (the data's evenly spaced metres): the legacy fraction would stretch the profile with the old uneven sampling (Spa's grade 16.8% -> 25.9%)
        // periodic Catmull-Rom through the stored heights
        const p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
        this.py[i] = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
      }
    }
    this.grade = new Float64Array(N);
    const curv = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = this.py[this.wrap(i - 1)], b = this.py[i], c = this.py[this.wrap(i + 1)];
      this.grade[i] = (c - a) / (2 * this.ds);
      curv[i] = (a - 2 * b + c) / (this.ds * this.ds);
    }
    this.vcurv = boxFilter(curv, Math.max(1, Math.round(10 / this.ds)));
    let lo = Infinity, hi = -Infinity;
    for (const h of this.py) {
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    this.elevationRange = hi - lo;
  }

  /** Interpolated per-sample value at lap distance s (wrapped). */
  lerpAt(arr, s) {
    const f = (((s % this.length) + this.length) % this.length) / this.ds;
    const i = Math.floor(f) % this.N;
    const t = f - Math.floor(f);
    return arr[i] + (arr[this.wrap(i + 1)] - arr[i]) * t;
  }

  /** Road height `lat` metres left of the centreline (the centreline itself by default). */
  heightAt(s, lat = 0) {
    const h = this.lerpAt(this.py, s);
    if (lat === 0) return h;
    const e = this.lerpAt(this.bankEdgeI, s);
    return h + this.lerpAt(this.bank, s) * Math.min(e, Math.max(-e, lat));
  }
  /** Rise of the road per metre to the left at s, at lateral offset lat (0 on the level run-off). */
  bankAt(s, lat = 0) {
    return Math.abs(lat) < this.lerpAt(this.bankEdgeI, s) ? this.lerpAt(this.bank, s) : 0;
  }
  /**
   * Height of the drawn asphalt (before its layer offset) at lap distance s, `lat` metres left of the
   * centreline: the road ribbon has two vertices across, at its edges (min(half width, wall)), so the
   * surface is linear between them, and along between samples; roadY is only the vertices' height. This
   * is what a car's eye sees, which heightAt (flat beyond the banking's edge) is not (#146).
   */
  roadMeshY(s, lat) {
    const f = (((s % this.length) + this.length) % this.length) / this.ds, i = Math.floor(f) % this.N, t = f - Math.floor(f);
    const across = (k) => {
      const eL = Math.min(this.hwI[k], this.wallL[k]), eR = Math.min(this.hwI[k], this.wallR[k]);
      const yL = this.roadY(k, eL), yR = this.roadY(k, -eR), u = (Math.min(eL, Math.max(-eR, lat)) + eR) / (eL + eR);
      return yR + (yL - yR) * u;
    };
    const a = across(i), b = across(this.wrap(i + 1));
    return a + (b - a) * t;
  }
  /** Ground height at sample i, `lat` metres left of the centreline. */
  roadY(i, lat) {
    const e = this.bankEdgeI[i];
    return this.py[i] + this.bank[i] * Math.min(e, Math.max(-e, lat));
  }
  /** Unit normal of the road surface at sample i, along and across (the tilted part). */
  roadNormal(i) {
    const b = this.bank[i], g = this.grade[i];
    const x = -g * this.tx[i] - b * this.leftX(i), z = -g * this.tz[i] - b * this.leftZ(i);
    const l = Math.hypot(x, 1, z);
    return [x / l, 1 / l, z / l];
  }
  gradeAt(s) {
    return this.lerpAt(this.grade, s);
  }
  vcurvAt(s) {
    return this.lerpAt(this.vcurv, s);
  }

  /** Left normal at sample i (perpendicular to travel, pointing to the driver's left). */
  leftX(i) {
    return this.tz[i];
  }
  leftZ(i) {
    return -this.tx[i];
  }

  computeKerbs() {
    const N = this.N;
    const flag = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (Math.abs(this.curvature[i]) > 1 / KERB_RADIUS) flag[i] = 1;
    // extend each kerb run a little before and after the corner
    const ext = Math.round(14 / this.ds);
    this.kerb = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!flag[i]) continue;
      for (let k = -ext; k <= ext; k++) this.kerb[this.wrap(i + k)] = 1;
    }
  }

  /**
   * Wall offsets (distance from centreline to the wall's centre) for each side.
   * Starts at the default run-off, then shrinks to avoid (a) the inside of tight
   * corners folding over itself and (b) intruding on other parts of the circuit.
   */
  /**
   * How much the run-off widens on the outside of fast corners: runoff.js `widen`, else
   * none where the track sets its own run-off (a street circuit), less in a city.
   */
  widenScale() {
    const w = (this.def.surfaces ?? RUNOFF[this.def.id])?.widen;
    if (w !== undefined) return w;
    return this.def.runoff !== undefined ? 0 : this.def.scenery?.city ? 0.4 : 1;
  }

  computeWalls() {
    const N = this.N;
    const base = this.hwMax + KERB_WIDTH + this.runoff; // the widest the road gets (a reach for neighbours)
    // the default run-off, widened on the outside of corners by how fast cars get there
    this.speedEst = speedProfile(this);
    this.turns = findCorners(this, this.speedEst);
    const want = wantedWalls(this, this.turns, this.widenScale());
    const wl = Float64Array.from(want.L);
    const wr = Float64Array.from(want.R);
    // measured run-off widths (track edge to barrier face), later entries winning
    this.resolveEntries(this.surfaceSpec().width, (i0, sgn, a, b, e) => {
      const w = sgn > 0 ? wl : wr;
      for (let d = a; d <= b; d++) { const i = this.wrap(i0 + d); w[i] = this.hwI[i] + e[4] + WALL_THICKNESS / 2; }
    });
    for (let i = 0; i < N; i++) {
      const k = this.curvature[i];
      if (Math.abs(k) > 1e-6) {
        const lim = 0.85 / Math.abs(k);
        if (k > 0) wl[i] = Math.min(wl[i], lim);
        else wr[i] = Math.min(wr[i], lim);
      }
    }
    // clearance against other sections of the circuit (spatial hash)
    const cell = 50;
    const grid = new Map();
    const key = (cx, cz) => `${cx},${cz}`;
    for (let i = 0; i < N; i++) {
      const kk = key(Math.floor(this.px[i] / cell), Math.floor(this.pz[i] / cell));
      if (!grid.has(kk)) grid.set(kk, []);
      grid.get(kk).push(i);
    }
    this.overlaps = []; // places where two sections are too close to fit walls
    this.bridge = new Uint8Array(N); // 1 where this section passes over another
    for (let i = 0; i < N; i++) {
      const cx = Math.floor(this.px[i] / cell), cz = Math.floor(this.pz[i] / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const list = grid.get(key(gx, gz));
          if (!list) continue;
          for (const j of list) {
            const dx = this.px[j] - this.px[i], dz = this.pz[j] - this.pz[i];
            const d = Math.hypot(dx, dz);
            if (d > 2 * base) continue;
            const sd = Math.abs(i - j) * this.ds;
            const sdist = Math.min(sd, this.length - sd);
            if (sdist < 2 * d + 30) continue; // same local section
            if (Math.abs(this.py[j] - this.py[i]) > GRADE_SEP) {
              // a crossing on a bridge: both roads get close walls (parapets above, the
              // abutments below) for as long as the other road is underneath / overhead
              if (d < this.hwI[i] + this.hwI[j] + KERB_WIDTH + BRIDGE_WALL) {
                const lim = this.hwI[i] + KERB_WIDTH + BRIDGE_WALL;
                wl[i] = Math.min(wl[i], lim);
                wr[i] = Math.min(wr[i], lim);
                if (this.py[i] > this.py[j]) this.bridge[i] = 1;
              }
              continue;
            }
            const lim = d / 2 - 0.5;
            const side = dx * this.leftX(i) + dz * this.leftZ(i);
            if (side > 0) wl[i] = Math.min(wl[i], lim);
            else wr[i] = Math.min(wr[i], lim);
            if (lim < this.hwI[i] + KERB_WIDTH + 1.5 && i < j) this.overlaps.push({ i, j, d });
          }
        }
      }
    }
    // widened run-off never reaches into another stretch's run-off or the pit lane
    clearWidened(this, wl, wr, want.base);
    // smooth: erode (min over a window) then blur, so walls never jump inwards abruptly
    const win = Math.round(16 / this.ds);
    this.wallL = boxFilter(minFilter(wl, win), win);
    this.wallR = boxFilter(minFilter(wr, win), win);
    for (let i = 0; i < N; i++) {
      const minWall = this.hwI[i] + KERB_WIDTH + 1.5;
      this.wallL[i] = Math.max(this.wallL[i], minWall);
      this.wallR[i] = Math.max(this.wallR[i], minWall);
    }
    if (this.def.city) this.narrowToCity();
  }

  /**
   * Street circuits: real buildings and old city walls (def.city, see scripts/fetch-city.mjs)
   * stand at the edge of the street, so the barrier can't be further out than the facade.
   * Where they come closer than the usual wall, the wall moves in to just in front of them,
   * even inside the asphalt (Baku's castle section narrows to ~7.6 m). Obstacles that
   * would leave less than STREET_MIN of half width are taken as mapping noise (a footprint
   * drawn over the road) and ignored, as are raised structures and the tunnel stretches.
   */
  narrowToCity() {
    const N = this.N, c = this.def.city;
    const STREET_MIN = 3.9, FACADE_GAP = 1.0;
    // obstacle segments in world coordinates, hashed by cell
    const segs = [];
    const addLine = (flat, closed) => {
      const n = flat.length / 2;
      for (let k = 0; k < (closed ? n : n - 1); k++) {
        const a = k * 2, b = ((k + 1) % n) * 2;
        segs.push([flat[a], -flat[a + 1], flat[b], -flat[b + 1]]);
      }
    };
    for (const bld of c.buildings ?? []) if (bld[1] < 3) addLine(bld.slice(2), true);
    for (const w of c.walls ?? []) addLine(w, false);
    const cell = 20, grid = new Map();
    segs.forEach(([ax, az, bx, bz], k) => {
      const x0 = Math.floor(Math.min(ax, bx) / cell), x1 = Math.floor(Math.max(ax, bx) / cell);
      const z0 = Math.floor(Math.min(az, bz) / cell), z1 = Math.floor(Math.max(az, bz) / cell);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const key = cellKey(gx, gz);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(k);
      }
    });
    const inTunnel = (i) => this.tunnels.some(([a, b]) => i * this.ds >= a - 10 && i * this.ds <= b + 10);
    const reach = this.hwMax + KERB_WIDTH + this.runoff + 2;
    const limL = new Float64Array(N).fill(Infinity), limR = new Float64Array(N).fill(Infinity);
    // stretches where the mapped facades are ignored on a side (surfaces.cityOpen: [at, side, from, to]): an
    // open escape road that the map draws buildings or islands over
    const skipL = new Uint8Array(N), skipR = new Uint8Array(N);
    this.resolveEntries(this.surfaceSpec().cityOpen, (i0, sgn, a, b) => {
      for (let d = a; d <= b; d++) (sgn > 0 ? skipL : skipR)[this.wrap(i0 + d)] = 1;
    });
    for (let i = 0; i < N; i++) {
      if (inTunnel(i)) continue;
      for (const side of [1, -1]) {
        if ((side > 0 ? skipL : skipR)[i]) continue;
        // march along the normal and take the first facade it crosses
        const ox = this.px[i], oz = this.pz[i];
        const dx = this.leftX(i) * side, dz = this.leftZ(i) * side;
        const ex = ox + dx * reach, ez = oz + dz * reach;
        const seen = new Set();
        let best = Infinity;
        for (let t = 0; t <= reach; t += cell / 2) {
          const key = cellKey(Math.floor((ox + dx * t) / cell), Math.floor((oz + dz * t) / cell));
          for (const k of grid.get(key) ?? []) {
            if (seen.has(k)) continue;
            seen.add(k);
            const [ax, az, bx, bz] = segs[k];
            const hit = segmentHit(ox, oz, ex, ez, ax, az, bx, bz);
            if (hit !== null) best = Math.min(best, hit * reach);
          }
        }
        if (best < STREET_MIN + FACADE_GAP - 0.2) continue; // mapped over the road: ignore
        (side > 0 ? limL : limR)[i] = best - FACADE_GAP;
      }
    }
    const win = Math.max(1, Math.round(10 / this.ds));
    this.cityNarrow = new Uint8Array(N);
    for (const [wall, lim] of [[this.wallL, limL], [this.wallR, limR]]) {
      const sm = boxFilter(minFilter(lim.map((v) => Math.min(v, 1e3)), win), win);
      for (let i = 0; i < N; i++) {
        if (sm[i] < wall[i]) {
          wall[i] = Math.max(sm[i], STREET_MIN);
          if (wall[i] < this.hwI[i] + 0.3) this.cityNarrow[i] = 1;
        }
      }
    }
  }

  /**
   * Where the pit lane runs beside the track, pull the wall on that side in to a pit
   * wall halfway between the track edge and the lane; where the lane merges (too
   * close for a wall), open the wall. Also splits kerbs per side, dropping them
   * where a wall or the pit lane takes their place.
   */
  applyPitWalls() {
    const N = this.N, hwI = this.hwI;
    this.openL = new Uint8Array(N);
    this.openR = new Uint8Array(N);
    this.pitWall = new Uint8Array(N); // wall on the pit side is a pit wall here
    this.pitConflicts = [];
    const pit = this.pit;
    if (pit) {
      const limL = Float64Array.from(this.wallL), limR = Float64Array.from(this.wallR);
      const painted = (i) => (this.def.pitlane?.open ?? []).some(([a, b]) => {
        const s = i * this.ds;
        return a <= b ? s >= a && s <= b : s >= a || s <= b;
      });
      const cell = 40;
      const grid = new Map();
      for (let j = 0; j < pit.N; j++) {
        const k = cellKey(Math.floor(pit.px[j] / cell), Math.floor(pit.pz[j] / cell));
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(j);
      }
      for (let i = 0; i < N; i++) {
        const cx = Math.floor(this.px[i] / cell), cz = Math.floor(this.pz[i] / cell);
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          for (let gz = cz - 1; gz <= cz + 1; gz++) {
            const list = grid.get(cellKey(gx, gz));
            if (!list) continue;
            for (const j of list) {
              const dx = pit.px[j] - this.px[i], dz = pit.pz[j] - this.pz[i];
              if (Math.abs(dx * this.tx[i] + dz * this.tz[i]) > 1.2) continue; // only lane points abeam
              const side = dx * this.leftX(i) + dz * this.leftZ(i);
              if (Math.sign(side) !== pit.side) continue; // the lane only ever runs on one side
              const d = Math.abs(side);
              if (painted(i)) {
                (side > 0 ? this.openL : this.openR)[i] = 1;
                continue;
              }
              // which edge of the lane faces this part of the track
              const facesOuter = Math.sign(-(dx * pit.leftX(j) + dz * pit.leftZ(j))) === pit.outer;
              let lim;
              const hw = hwI[i];
              if (d < hw + PIT.hw * 0.5) {
                // the lane overlaps the track (the merge itself): which edge faces it is meaningless
                (side > 0 ? this.openL : this.openR)[i] = 1;
                continue;
              }
              if (!facesOuter) {
                const gap = d - PIT.hw - hw;
                if (gap < PIT.wallGap * 0.75) {
                  (side > 0 ? this.openL : this.openR)[i] = 1;
                  continue;
                }
                lim = hw + gap / 2;
              } else {
                // garage side of the lane faces the track: keep the wall just inside the lane's outer wall
                lim = d - pit.outerHw(j) - PIT.wallClear - WALL_THICKNESS * 1.5;
                if (lim < hw + 0.45) {
                  this.pitConflicts.push({ i, j });
                  lim = hw + 0.45;
                }
              }
              const arr = side > 0 ? limL : limR;
              arr[i] = Math.min(arr[i], lim);
            }
          }
        }
      }
      for (const [wall, lim] of [[this.wallL, limL], [this.wallR, limR]]) {
        const sm = boxFilter(minFilter(lim, 2), 2);
        // only near samples the pit lane actually pulled in (the filters spread 4 samples):
        // elsewhere the filtered copy differs from the wall just because its width varies
        const near = new Uint8Array(N);
        for (let i = 0; i < N; i++) {
          if (lim[i] < wall[i] - 0.25) for (let d = -4; d <= 4; d++) near[this.wrap(i + d)] = 1;
        }
        for (let i = 0; i < N; i++) {
          if (near[i] && sm[i] < wall[i] - 0.25) {
            wall[i] = Math.max(sm[i], hwI[i] + 0.45);
            this.pitWall[i] = 1;
          }
        }
      }
    }
    // kerbs per side: none where the wall comes in over them or the pit lane merges
    this.kerbL = new Uint8Array(N);
    this.kerbR = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!this.kerb[i]) continue;
      // none in a tunnel: just the white edge line, then the barrier
      if (this.tunnels.some(([a, b]) => i * this.ds >= a - 1 && i * this.ds <= b + 1)) continue;
      this.kerbL[i] = !this.openL[i] && this.wallL[i] > hwI[i] + KERB_WIDTH + 0.5 ? 1 : 0;
      this.kerbR[i] = !this.openR[i] && this.wallR[i] > hwI[i] + KERB_WIDTH + 0.5 ? 1 : 0;
    }
  }

  /**
   * Tyre barriers on the outside of corners with full run-off: tyreL/tyreR[i] is the
   * depth (0..TYRE_DEPTH) of the tyre stack. The collision line stays where it is (it
   * becomes the tyres' front face); only the concrete behind is drawn further out, so
   * a barrier is only placed where the wall has not been squeezed by another section.
   * Runs start a little before the corner, carry on past the exit and taper at the ends.
   */
  computeTyreBarriers() {
    const N = this.N, ds = this.ds;
    const base = (i) => this.hwI[i] + KERB_WIDTH + this.runoff;
    const before = Math.round(15 / ds), after = Math.round(45 / ds), taper = Math.max(1, Math.round(6 / ds));
    for (const side of [1, -1]) {
      const wall = side > 0 ? this.wallL : this.wallR;
      const open = side > 0 ? this.openL : this.openR;
      const pitSide = this.pit && this.pit.side === side;
      const want = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const k = this.curvature[i];
        if (k * side >= 0 || Math.abs(k) < 1 / TYRE_RADIUS) continue; // only the outside of a bend
        for (let d = -before; d <= after; d++) want[this.wrap(i + d)] = 1;
      }
      for (let i = 0; i < N; i++) {
        const roomy = wall[i] >= base(i) - 1 && !open[i] && !(pitSide && this.pitWall[i]);
        if (!roomy) want[i] = 0;
      }
      // erode then blur: the stack tapers to nothing inside the allowed stretch
      const depth = boxFilter(minFilter(want, taper), taper);
      for (let i = 0; i < N; i++) depth[i] = depth[i] < 0.02 ? 0 : depth[i] * TYRE_DEPTH;
      if (side > 0) this.tyreL = depth;
      else this.tyreR = depth;
    }
  }

  /**
   * Banked corners from def.land.banking: [at, from, to, degrees, ramp]. The road leans into
   * the turn across the stretch `from`..`to` metres from `at`, reaching `degrees` after
   * `ramp` metres (default 40) from each end. this.bank[i] = rise per metre to the left.
   */
  computeBanking() {
    const N = this.N, ds = this.ds;
    this.bank = new Float64Array(N);
    this.bankEdgeI = this.hwI.map((h) => h + KERB_WIDTH); // how far out the road's tilt reaches, from the centreline
    this.bankEdge = this.hwMax + KERB_WIDTH; // at its widest
    for (const [at, from, to, degrees, ramp = 40] of this.def.land?.banking ?? []) {
      const i0 = this.anchorIndex(at);
      if (i0 < 0) continue;
      const a = Math.round(from / ds), b = Math.round(to / ds), r = Math.max(1, Math.round(ramp / ds));
      let k = 0;
      for (let d = a; d <= b; d++) k += this.curvature[this.wrap(i0 + d)];
      const slope = -Math.sign(k) * Math.tan((degrees * Math.PI) / 180); // a left turn: left side low
      for (let d = a; d <= b; d++) {
        const t = Math.min(1, (d - a) / r, (b - d) / r);
        this.bank[this.wrap(i0 + d)] = slope * t * t * (3 - 2 * t);
      }
    }
  }

  /** Run-off spec: def.surfaces (src/tracks/land/<id>.js), else src/tracks/runoff.js. */
  surfaceSpec() {
    return this.def.surfaces ?? RUNOFF[this.def.id] ?? {};
  }

  /**
   * Centreline sample of an entry's `at`: a corner name (its control point), a fraction of
   * the lap (0..1), or metres along the lap (> 1), measured along the control polyline as
   * on the reference aerial images. -1 if a corner name is unknown.
   */
  anchorIndex(at) {
    // nearest sample, optionally only within 10% of the lap of an expected sample (so an
    // anchor at a crossover picks the right road)
    const nearest = (x, y, near = -1) => {
      let best = 0, bd = Infinity;
      const span = near < 0 ? this.N : Math.round(this.N * 0.1);
      for (let k = -span; k < span; k++) {
        const i = near < 0 ? k + span : this.wrap(near + k);
        const d = (this.px[i] - x) ** 2 + (this.pz[i] + y) ** 2;
        if (d < bd) [bd, best] = [d, i];
      }
      return best;
    };
    if (typeof at === 'number' && at <= 1) return this.wrap(Math.round(at * this.N));
    const pts = this.def.points;
    if (typeof at === 'number') {
      if (!this.polyCum) {
        this.polyCum = [0];
        for (let k = 1; k <= pts.length; k++) {
          const a = pts[k - 1], b = pts[k % pts.length];
          this.polyCum.push(this.polyCum[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
        }
      }
      const cum = this.polyCum, L = cum[pts.length], d = ((at % L) + L) % L;
      let k = 0;
      while (cum[k + 1] < d) k++;
      const a = pts[k], b = pts[(k + 1) % pts.length], t = (d - cum[k]) / (cum[k + 1] - cum[k] || 1);
      return nearest(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, this.wrap(Math.round((d / L) * this.N)));
    }
    const c = (this.def.corners ?? []).find((c) => c.name === at);
    return c ? nearest(...pts[c.at]) : -1;
  }

  /**
   * Resolve lap-relative entries [at, side, from, to, ...]: each(i0, sgn, a, b, entry) with
   * a/b in samples relative to i0 and sgn +1 (left) / -1 (right), or 0 for 'apexes'.
   */
  resolveEntries(list, each) {
    const ds = this.ds;
    // which way a corner turns: net curvature over 40 m either side (+ = left)
    const turnOf = (i0) => {
      let k = 0;
      for (let d = -Math.round(40 / ds); d <= Math.round(40 / ds); d++) k += this.curvature[this.wrap(i0 + d)];
      return Math.sign(k);
    };
    const sidesOf = (side, i0) => {
      if (side === 'apexes') return [0]; // per sample: the inside of the turn there
      if (side === 'L') return [1];
      if (side === 'R') return [-1];
      if (side === 'both') return [1, -1];
      const t = turnOf(i0);
      return t === 0 ? [] : side === 'out' ? [-t] : [t];
    };
    for (const e of list ?? []) {
      const [at, side, from, to] = e;
      const i0 = this.anchorIndex(at);
      if (i0 < 0) {
        (this.runoffWarnings ??= []).push(`no corner named "${at}"`);
        continue;
      }
      for (const sgn of sidesOf(side, i0)) each(i0, sgn, Math.round(from / ds), Math.round(to / ds), e);
    }
  }

  /**
   * Gravel traps and sausage kerbs from src/tracks/runoff.js (or def.surfaces).
   * gravelInL/R, gravelOutL/R[i]: lateral band of the gravel on that side (0 = none);
   * sausageL/R[i]: 1 where a sausage kerb sits just behind the painted kerb.
   * Gravel starts a strip of grass past the kerb and stops short of the barrier; it is
   * left out where the run-off is too narrow for it (squeezed walls, pit lane, bridges),
   * and its inner edge sweeps out to the barrier at each end of a trap.
   */
  computeRunoff() {
    const N = this.N, ds = this.ds;
    const spec = this.surfaceSpec();
    // hand-placed entries, plus ones placed from the corners by the circuit's style
    const auto = autoSurfaces(this, this.turns, spec.auto);
    const traps = [...(spec.traps ?? []), ...auto.traps];
    const sausages = [...(spec.sausages ?? []), ...auto.sausages];
    this.gravelColor = spec.gravel ?? 0xab9f88;
    this.gravelInL = new Float32Array(N);
    this.gravelOutL = new Float32Array(N);
    this.gravelInR = new Float32Array(N);
    this.gravelOutR = new Float32Array(N);
    this.sausageL = new Uint8Array(N);
    this.sausageR = new Uint8Array(N);
    this.sausageLatI = this.hwI.map((h) => h + KERB_WIDTH + SAUSAGE.gap); // inner edge, from the centreline
    const resolve = (list, each) => this.resolveEntries(list, each);
    this.runoffWarnings ??= [];

    // paved run-off (1 = plain asphalt, 2 = painted), later entries winning
    // kind: 'asphalt' | 'paint' | { paint: [a, b], strip: m, beyond: 'asphalt' | 'grass' }
    // paintOutL/R: lateral offset where a painted strip (`strip` m past the kerb) ends
    // (Infinity = painted all the way out); grassOutL/R: 1 where grass follows the strip;
    // paintIdxL/R: which colour pair (this.paints) the paint uses.
    this.pavedL = new Uint8Array(N);
    this.pavedR = new Uint8Array(N);
    this.paintOutL = new Float32Array(N).fill(Infinity);
    this.paintOutR = new Float32Array(N).fill(Infinity);
    this.grassOutL = new Uint8Array(N);
    this.grassOutR = new Uint8Array(N);
    this.paintIdxL = new Uint8Array(N);
    this.paintIdxR = new Uint8Array(N);
    this.paint = spec.paint ?? null;
    // paints: [colourA, colourB, pattern] ('diagonal' | 'along' | 'solid')
    this.paints = [[...(spec.paint ?? [0x2f6db5, 0xc8202a]), spec.paintPattern ?? 'diagonal']];
    const paintIndex = (c, pattern = 'diagonal') => {
      const pair = Array.isArray(c) ? [c[0], c[1] ?? c[0], pattern] : [c, c, pattern];
      const same = (a, b) => (Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b) : a === b);
      let k = this.paints.findIndex((p) => p[0] === pair[0] && p[1] === pair[1] && same(p[2], pair[2]));
      if (k < 0) k = this.paints.push(pair) - 1;
      return k;
    };
    resolve(spec.paved, (i0, sgn, a, b, e) => {
      const k = e[4], obj = k && typeof k === 'object' ? k : null;
      const kind = obj || k === 'paint' ? 2 : 1;
      const strip = obj ? obj.strip : e[5];
      const grass = obj?.beyond === 'grass' || (!obj && e[6] === 'grass') ? 1 : 0;
      const pi = obj?.bands ? paintIndex(obj.bands[0][1], obj.bands)
        : obj?.paint !== undefined || obj?.pattern ? paintIndex(obj.paint ?? this.paints[0], obj.pattern) : 0;
      const L = sgn > 0;
      for (let d = a; d <= b; d++) {
        const i = this.wrap(i0 + d);
        (L ? this.pavedL : this.pavedR)[i] = kind;
        const w = kind === 2 && strip > 0 ? this.hwI[i] + KERB_WIDTH + strip : Infinity;
        (L ? this.paintOutL : this.paintOutR)[i] = w;
        (L ? this.grassOutL : this.grassOutR)[i] = w < Infinity ? grass : 0;
        (L ? this.paintIdxL : this.paintIdxR)[i] = pi;
      }
    });

    const taper = Math.max(1, Math.round(10 / ds));
    resolve(traps, (i0, sgn, a, b, e) => {
      // a strip of grass (or paved run-off) between the kerb and the stones
      const gravelInAt = (i) => this.hwI[i] + KERB_WIDTH + (e[4] ?? 1.2);
      const wall = sgn > 0 ? this.wallL : this.wallR, tyre = sgn > 0 ? this.tyreL : this.tyreR;
      const open = sgn > 0 ? this.openL : this.openR;
      const pitSide = this.pit && this.pit.side === sgn;
      const inA = sgn > 0 ? this.gravelInL : this.gravelInR, outA = sgn > 0 ? this.gravelOutL : this.gravelOutR;
      // longest stretches with room for gravel, each with its own swept ends
      const room = [];
      for (let d = a; d <= b; d++) {
        const i = this.wrap(i0 + d);
        const outer = wall[i] - (tyre[i] > 0 ? 0.6 : WALL_THICKNESS / 2 + 0.6);
        room.push(!open[i] && !(pitSide && this.pitWall[i]) && !this.bridge?.[i] && outer - gravelInAt(i) >= 3 ? outer : 0);
      }
      for (let d0 = 0; d0 < room.length; ) {
        if (!room[d0]) {
          d0++;
          continue;
        }
        let d1 = d0;
        while (d1 + 1 < room.length && room[d1 + 1]) d1++;
        const len = d1 - d0;
        if (len * ds >= 12) {
          for (let d = d0; d <= d1; d++) {
            const i = this.wrap(i0 + a + d), outer = room[d];
            const t = Math.min(1, Math.min(d - d0, d1 - d) / taper);
            const inner = outer - (outer - gravelInAt(i)) * (t * t * (3 - 2 * t)) - 0.01;
            // overlapping entries: keep the widest band
            if (!outA[i] || inner < inA[i]) inA[i] = inner;
            outA[i] = Math.max(outA[i], outer);
          }
        }
        d0 = d1 + 1;
      }
    });
    resolve(sausages, (i0, side, a, b) => {
      for (let d = a; d <= b; d++) {
        const i = this.wrap(i0 + d), k = this.curvature[i];
        const sgn = side || (Math.abs(k) > 1 / 150 ? Math.sign(k) : 0);
        if (!sgn) continue;
        const wall = sgn > 0 ? this.wallL : this.wallR;
        if (wall[i] > this.sausageLatI[i] + SAUSAGE.width + 1) (sgn > 0 ? this.sausageL : this.sausageR)[i] = 1;
      }
    });
  }

  /** Surface under a point `lat` metres left of the centreline at sample i. */
  surfaceAt(i, lat) {
    const off = Math.abs(lat), left = lat > 0;
    const hw = this.hwI[i];
    if (off <= hw) return 'asphalt';
    if (off <= hw + KERB_WIDTH && (left ? this.kerbL : this.kerbR)[i]) return 'kerb';
    if ((left ? this.sausageL : this.sausageR)[i] && off >= this.sausageLatI[i] && off <= this.sausageLatI[i] + SAUSAGE.width) return 'sausage';
    const gIn = (left ? this.gravelInL : this.gravelInR)[i], gOut = (left ? this.gravelOutL : this.gravelOutR)[i];
    if (gOut && off >= gIn && off <= gOut) return 'gravel';
    if ((left ? this.pavedL : this.pavedR)[i] && !((left ? this.grassOutL : this.grassOutR)[i] && off > (left ? this.paintOutL : this.paintOutR)[i])) return 'runoff';
    return this.def.scenery?.paved ? 'runoff' : 'grass';
  }

  /**
   * A closing wall from a main-wall end m to a pit lane outer-wall end e: straight, unless the
   * straight line bulges in toward the track, nearer its asphalt than CLOSE_CLEAR m and than
   * either end (a long one across the outside of a bend: Silverstone's pit exit, across the Farm
   * kink, came 0.4 m inside the asphalt and every car leaving the pits clipped it). Then it bends
   * round the edge instead, as far off it as that.
   */
  closeWall(m, e) {
    const len = Math.hypot(e[0] - m[0], e[1] - m[1]), n = Math.max(1, Math.ceil(len / 4));
    const pts = [m];
    let bent = false;
    // no nearer the track than either end is (where the ends are themselves closer than CLOSE_CLEAR)
    const ends = Math.min(Math.abs(this.query(m[0], m[1]).lateral), Math.abs(this.query(e[0], e[1]).lateral));
    for (let k = 1; k < n; k++) {
      const t = k / n, x = m[0] + (e[0] - m[0]) * t, z = m[1] + (e[1] - m[1]) * t;
      const q = this.query(x, z), need = Math.min(this.hwI[q.i] + CLOSE_CLEAR, ends) - 0.5; // (a bulge of under 0.5 m stays straight)
      if (Math.abs(q.lateral) >= need) { pts.push([x, z, m[2] + (e[2] - m[2]) * t]); continue; }
      const lat = (Math.sign(q.lateral) || this.pit.side) * need;
      bent = true;
      pts.push([this.px[q.i] + this.leftX(q.i) * lat, this.pz[q.i] + this.leftZ(q.i) * lat, this.roadY(q.i, lat)]);
    }
    pts.push(e);
    return bent ? pts : [m, e];
  }

  /**
   * Barrier polylines: { pts: [[x, z, y], ...], closed, render, kind } (y = foot height).
   * Main walls also carry idx (the centreline sample of each point) and side (+1 left).
   * kind: 'main' (track walls incl. the pit wall), 'pit' (lane's outer wall),
   * 'close' (short walls closing the run-off at the pit entry and exit).
   */
  buildWallLines() {
    const lines = [];
    const N = this.N;
    const ends = []; // open main-wall ends that need closing to the pit lane's outer wall
    for (const side of [1, -1]) {
      const open = side > 0 ? this.openL : this.openR;
      const wall = side > 0 ? this.wallL : this.wallR;
      const pt = (i) => [this.px[i] + this.leftX(i) * side * wall[i], this.pz[i] + this.leftZ(i) * side * wall[i], this.roadY(i, side * wall[i])];
      const keep = Array.from(open, (o) => !o);
      if (keep.every(Boolean)) {
        lines.push({ pts: Array.from({ length: N }, (_, i) => pt(i)), idx: Array.from({ length: N }, (_, i) => i), closed: true, render: true, kind: 'main', side });
        continue;
      }
      for (const [i0, count] of flagRuns(keep)) {
        const pts = [], idx = [];
        for (let k = 0; k < count; k++) {
          idx.push(this.wrap(i0 + k));
          pts.push(pt(idx[k]));
        }
        lines.push({ pts, idx, closed: false, render: true, kind: 'main', side });
        for (const i of [i0, this.wrap(i0 + count - 1)]) ends.push(pt(i));
      }
    }
    const pit = this.pit;
    if (pit) {
      // outer wall: along the lane's garage side, except where it would stand on the track
      const off = (j) => pit.outerHw(j) + PIT.wallClear + WALL_THICKNESS / 2;
      const wpt = (j) => [pit.px[j] + pit.leftX(j) * pit.outer * off(j), pit.pz[j] + pit.leftZ(j) * pit.outer * off(j), pit.py[j]];
      const keep = [];
      for (let j = 0; j < pit.N; j++) {
        const [x, z] = wpt(j);
        { const q = this.query(x, z); keep.push(Math.abs(q.lateral) >= this.hwI[q.i] + KERB_WIDTH + 0.3); }
      }
      const outerEnds = [];
      for (const [j0, count] of flagRuns(keep, false)) {
        // split at the garage block: its facade is drawn by the building instead
        let pts = [], render = null;
        const flush = () => {
          if (pts.length > 1) lines.push({ pts, closed: false, render, kind: 'pit' });
        };
        for (let k = 0; k < count; k++) {
          const j = j0 + k;
          const r = !pit.inGarage(j);
          if (render !== null && r !== render) {
            flush();
            pts = [pts[pts.length - 1]];
          }
          render = r;
          pts.push(wpt(j));
        }
        flush();
        outerEnds.push(wpt(j0), wpt(j0 + count - 1));
      }
      // close the run-off between each opened main wall end and the nearest outer-wall end.
      // A wall end between the track and the lane (a pit wall's nose) stays open: closing
      // it would cut across the lane.
      const crossesLane = (a, c) => {
        for (let j = 0; j + 1 < pit.N; j++) {
          if (segmentsCross(a[0], a[1], c[0], c[1], pit.px[j], pit.pz[j], pit.px[j + 1], pit.pz[j + 1])) return true;
        }
        return false;
      };
      for (const m of ends) {
        let best = null, bd = 150; // long merges (a lane that runs alongside before it joins) need long closing walls
        for (const e of outerEnds) {
          const d = Math.hypot(e[0] - m[0], e[1] - m[1]);
          if (d >= bd || crossesLane(m, e)) continue;
          if (d < bd) {
            bd = d;
            best = e;
          }
        }
        if (best) lines.push({ pts: this.closeWall(m, best), closed: false, render: true, kind: 'close' });
      }
    }
    this.walls = lines;
  }

  /** Spatial hash of every wall segment, for collision queries. */
  buildWallIndex() {
    const ax = [], az = [], bx = [], bz = [], ay = [];
    for (const l of this.walls) {
      const n = l.pts.length;
      for (let k = 0; k < (l.closed ? n : n - 1); k++) {
        const a = l.pts[k], b = l.pts[(k + 1) % n];
        ax.push(a[0]); az.push(a[1]); bx.push(b[0]); bz.push(b[1]); ay.push((a[2] + b[2]) / 2);
      }
    }
    const S = ax.length;
    this.seg = { ax: Float64Array.from(ax), az: Float64Array.from(az), bx: Float64Array.from(bx), bz: Float64Array.from(bz), ay: Float64Array.from(ay), n: S };
    this.segCell = 10;
    this.segGrid = new Map();
    for (let s = 0; s < S; s++) {
      const c = this.segCell;
      const x0 = Math.floor(Math.min(ax[s], bx[s]) / c), x1 = Math.floor(Math.max(ax[s], bx[s]) / c);
      const z0 = Math.floor(Math.min(az[s], bz[s]) / c), z1 = Math.floor(Math.max(az[s], bz[s]) / c);
      for (let gx = x0; gx <= x1; gx++) {
        for (let gz = z0; gz <= z1; gz++) {
          const k = cellKey(gx, gz);
          if (!this.segGrid.has(k)) this.segGrid.set(k, []);
          this.segGrid.get(k).push(s);
        }
      }
    }
    this.segStamp = new Uint32Array(S);
    this.segTick = 0;
  }

  /**
   * Deepest wall contact for a car box (world box from carBoxes() in carShape.js) whose
   * centre moved from (pcx, pcz) to (box.cx, box.cz) this step. Each wall is a segment of
   * its centreline WALL_THICKNESS thick (boxSegment with r = half the thickness).
   * Returns { depth, nx, nz, px, pz } or null: the unit normal points from the box into
   * the wall (move the box back along −n by depth to clear it), (px, pz) is the contact
   * point. A centre that crossed a wall during the step is pushed back to the side it
   * came from, so a fast car can't skip through a wall in one step.
   * y (optional): the road height under the car; walls of a section on another level
   * (a bridge overhead or the road below it) are ignored.
   */
  wallContactBox(box, pcx, pcz, y = null) {
    const c = this.segCell, S = this.seg;
    const r = WALL_THICKNESS / 2;
    const reach = Math.hypot(box.hx, box.hy) + r; // box's bounding circle + half the wall
    const x = box.cx, z = box.cz;
    const tick = ++this.segTick;
    const x0 = Math.floor((Math.min(x, pcx) - reach) / c), x1 = Math.floor((Math.max(x, pcx) + reach) / c);
    const z0 = Math.floor((Math.min(z, pcz) - reach) / c), z1 = Math.floor((Math.max(z, pcz) + reach) / c);
    let best = null;
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const list = this.segGrid.get(cellKey(gx, gz));
        if (!list) continue;
        for (const s of list) {
          if (this.segStamp[s] === tick) continue;
          this.segStamp[s] = tick;
          if (y !== null && Math.abs(S.ay[s] - y) > GRADE_SEP) continue;
          const ax = S.ax[s], az = S.az[s], bx = S.bx[s], bz = S.bz[s];
          const ex = bx - ax, ez = bz - az;
          const len2 = ex * ex + ez * ez;
          if (len2 < 1e-9) continue;
          // did the centre cross the segment this step? Then it belongs on the side it came from
          const d1 = ex * (pcz - az) - ez * (pcx - ax); // signed distances × len, + = left of a→b
          const d2 = ex * (z - az) - ez * (x - ax);
          let side = 0;
          if (d1 * d2 < 0) {
            const t = d1 / (d1 - d2);
            const u = ((pcx + (x - pcx) * t - ax) * ex + (pcz + (z - pcz) * t - az) * ez) / len2;
            if (u >= 0 && u <= 1) side = d1 > 0 ? 1 : -1;
          }
          if (!side) {
            // quick reject: the segment is beyond the box's bounding circle
            const u = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2));
            const qx = x - ax - ex * u, qz = z - az - ez * u;
            if (qx * qx + qz * qz >= reach * reach) continue;
          }
          const hit = boxSegment(box, ax, az, bx, bz, r, side);
          if (hit && (!best || hit.depth > best.depth)) best = hit;
        }
      }
    }
    return best;
  }

  /**
   * Nearest point on the centreline. hint = last known sample index (or -1 for
   * a full search). Returns { i, s, lateral } where lateral > 0 is left of centre.
   */
  query(x, z, hint = -1, span = 40) {
    let best = -1, bestD = Infinity;
    const scan = (i) => {
      const dx = x - this.px[i], dz = z - this.pz[i];
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    };
    if (hint < 0) for (let i = 0; i < this.N; i++) scan(i);
    else for (let k = -span; k <= span; k++) scan(this.wrap(hint + k));
    const i = best;
    const along = (k) => (x - this.px[k]) * this.tx[k] + (z - this.pz[k]) * this.tz[k];
    const left = (k) => (x - this.px[k]) * this.leftX(k) + (z - this.pz[k]) * this.leftZ(k);
    // between the two samples either side of the point, blending their projections: one
    // sample's tangent alone jumps when the nearest sample changes on the outside of a bend
    const a = along(i) >= 0 ? i : this.wrap(i - 1), b = this.wrap(a + 1);
    const ua = along(a), ub = along(b);
    const t = ua > 0 && ub < 0 ? ua / (ua - ub) : ua <= 0 ? 0 : 1;
    const lateral = left(a) * (1 - t) + left(b) * t;
    let s = (a + t) * this.ds;
    s = ((s % this.length) + this.length) % this.length;
    return { i, s, lateral };
  }

  /** World pose at arc length s (wrapped) and lateral offset (left +). */
  poseAt(s, lateral = 0) {
    const f = (((s % this.length) + this.length) % this.length) / this.ds;
    const i = Math.floor(f) % this.N;
    const j = this.wrap(i + 1);
    const t = f - Math.floor(f);
    const x = this.px[i] + (this.px[j] - this.px[i]) * t + this.leftX(i) * lateral;
    const z = this.pz[i] + (this.pz[j] - this.pz[i]) * t + this.leftZ(i) * lateral;
    const y = this.py[i] + (this.py[j] - this.py[i]) * t;
    return { x, z, y, yaw: this.heading[i], grade: this.grade[i], i };
  }

  /** Starting grid slot i (0 = pole), staggered left/right behind the grid's start line (gridAt). */
  gridPose(slot) {
    // 11 m behind the line for pole, then 8 m a slot: real metres along the centreline. The
    // samples aren't evenly spaced in the world (denser through corners), so lap metres (s)
    // would bunch the back of the grid up wherever the last corner runs into the line (#133)
    const s = this.gridS(slot);
    const hw = this.hwAt(s);
    const lateral = slot % 2 === 0 ? hw * 0.45 : -hw * 0.45;
    return this.poseAt(s, lateral);
  }

  /**
   * Where grid slot `slot` sits along the lap, signed, from the start/finish (timing) line: what a
   * car's race progress starts at. Behind the line it's negative (the car's trackS minus the lap
   * length); where the grid's start line is up the straight from it (gridAt), the front of the grid
   * is ahead of it, positive (the car's trackS), so lap 1 is the run from there to the line. Race.reset and
   * gridPose both use it, so the cars' progress and their places can't drift apart.
   */
  gridS(slot) {
    if (!this.gridAt) return this.lapMetresBehind(11 + slot * 8) - this.length;
    const s = this.lapMetresBehind(11 + slot * 8, this.gridAt);
    return s > this.length / 2 ? s - this.length : s;
  }

  /**
   * The lap metre (s) `dist` real metres behind lap metre `from` (default the start line), walking
   * the samples back from it.
   */
  lapMetresBehind(dist, from = 0) {
    let i = 0, left = dist;
    if (from) {
      // from part-way along the segment from sample i to the next one: back to sample i first
      const f0 = (((from % this.length) + this.length) % this.length) / this.ds;
      i = Math.floor(f0) % this.N;
      const fr = f0 - Math.floor(f0), j = this.wrap(i + 1);
      const seg = Math.hypot(this.px[j] - this.px[i], this.pz[j] - this.pz[i]);
      if (fr * seg >= left) return (i + (seg > 0 ? fr - left / seg : 0)) * this.ds;
      left -= fr * seg;
    }
    for (let n = 0; n < this.N; n++) {
      const p = this.wrap(i - 1);
      const seg = Math.hypot(this.px[i] - this.px[p], this.pz[i] - this.pz[p]);
      if (seg >= left) {
        const f = (i - (seg > 0 ? left / seg : 0) + this.N) % this.N; // fractional sample index
        return f * this.ds;
      }
      left -= seg;
      i = p;
    }
    return (((from - dist) % this.length) + this.length) % this.length;
  }

  bounds() {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.N; i++) {
      minX = Math.min(minX, this.px[i]);
      maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]);
      maxZ = Math.max(maxZ, this.pz[i]);
    }
    return { minX, minZ, maxX, maxZ };
  }

  /** Minimum radius of curvature and where it occurs. */
  tightest() {
    let k = 0, at = 0;
    for (let i = 0; i < this.N; i++) {
      if (Math.abs(this.curvature[i]) > k) {
        k = Math.abs(this.curvature[i]);
        at = i;
      }
    }
    return { radius: 1 / k, s: at * this.ds };
  }

  /** SVG path string of the centreline (for menus / minimap). */
  svgPath(step = 4) {
    let d = '';
    for (let i = 0; i < this.N; i += step) d += `${i ? 'L' : 'M'}${this.px[i].toFixed(1)} ${this.pz[i].toFixed(1)}`;
    return d + 'Z';
  }
}

/**
 * The pit lane: an open centreline sampled every ~1 m, mapped onto the lap distance
 * of the main track, with the garage block and the speed-limit zone along it.
 */
export class PitPath {
  constructor(main, def) {
    this.main = main;
    let pts = def.points.map(([x, y]) => [x, -y]);
    // Nearest point on the stretch of lap the lane runs beside (entry to exit), not the
    // whole lap: mid-lane another section can be nearer (Monaco's Swimming Pool), which
    // would stall the lane's lap distance and put it on that section's side.
    const qa = main.query(...pts[0]), qb = main.query(...pts[pts.length - 1]);
    const span = ((((qb.s - qa.s) % main.length) + main.length) % main.length) / main.ds;
    const mid = main.wrap(Math.round(qa.s / main.ds + span / 2));
    const near = (x, z) => main.query(x, z, mid, Math.ceil(span / 2) + 6);
    let q0 = pts.map(([x, z]) => near(x, z));
    // the lane is laid out against one track width: the widest along the stretch it runs beside,
    // leaving out its merges, where it is on the track (a lane that joins as the road opens out
    // into a corner, as at COTA's Turn 1, would otherwise be laid out against the corner's width);
    // the whole stretch if it is never clear of the track
    let hw = 0, hwAll = 0;
    for (let k = 0; k <= span; k++) hwAll = Math.max(hwAll, main.hwI[main.wrap(Math.round(qa.s / main.ds) + k)]);
    for (const q of q0) if (Math.abs(q.lateral) >= main.hwI[q.i] + PIT.hw) hw = Math.max(hw, main.hwI[q.i]);
    if (!hw) hw = hwAll;
    const need = hw + PIT.wallGap + PIT.hw;
    // hug: rebuild the lane beside the track, its offset at each lap distance taken from
    // the data but capped (a soft minimum) at just past a pit wall's width, then smoothed.
    // It leaves and rejoins where the data does. Once clear of the track it is offset from
    // a smoothed copy of the centreline, so it cuts across the inside of a corner tighter
    // than the offset (Anthony Noghes) instead of folding over itself.
    if (def.hug) {
      const target = need + 0.4, knee = 4, L = main.length, mN = main.N;
      const lenS = span * main.ds;
      const prof = [];
      for (const q of q0) {
        let s = (((q.s - qa.s) % L) + L) % L;
        if (s > lenS + 20) s -= L; // a hair before the entry
        if (prof.length && s <= prof[prof.length - 1][0] + 0.5) continue; // inside a corner: keep the first
        const d = Math.abs(q.lateral), t = Math.min(1, Math.max(0, d - (target - knee)) / (2 * knee));
        prof.push([s, Math.sign(q.lateral) * (d < target + knee ? d - knee * t * t : target)]);
      }
      const s0 = prof[0][0], s1 = prof[prof.length - 1][0];
      const n = Math.max(2, Math.round((s1 - s0) / 2) + 1);
      const lat = new Float64Array(n);
      for (let k = 0, m = 0; k < n; k++) {
        const sk = s0 + ((s1 - s0) * k) / (n - 1);
        while (m + 2 < prof.length && prof[m + 1][0] < sk) m++;
        const [sa, la] = prof[m], [sb, lb] = prof[m + 1];
        lat[k] = la + (lb - la) * Math.min(1, Math.max(0, (sk - sa) / (sb - sa)));
      }
      const latS = lat.map((_, k) => {
        const r = Math.min(5, k, n - 1 - k); // +-10 m, narrowing to the ends so they stay put
        let sum = 0;
        for (let d = -r; d <= r; d++) sum += lat[k + d];
        return sum / (2 * r + 1);
      });
      const r = Math.round(20 / main.ds);
      const cx = boxFilter(boxFilter(main.px, r), r), cz = boxFilter(boxFilter(main.pz, r), r);
      const at = (arr, f) => {
        const i = Math.floor(f), t = f - i;
        return arr[main.wrap(i)] * (1 - t) + arr[main.wrap(i + 1)] * t;
      };
      pts = Array.from(latS, (l, k) => {
        const f = (qa.s + s0 + ((s1 - s0) * k) / (n - 1)) / main.ds;
        const tx = at(cx, f + 1) - at(cx, f - 1), tz = at(cz, f + 1) - at(cz, f - 1);
        const tl = Math.hypot(tx, tz) || 1;
        const b = smoothstep(0, target, Math.abs(l)); // on the track at the merges, smoothed once clear
        const ox = at(main.px, f) * (1 - b) + at(cx, f) * b, oz = at(main.pz, f) * (1 - b) + at(cz, f) * b;
        let nx = main.leftX(main.wrap(Math.round(f))) * (1 - b) + (tz / tl) * b;
        let nz = main.leftZ(main.wrap(Math.round(f))) * (1 - b) + (-tx / tl) * b;
        const nl = Math.hypot(nx, nz) || 1;
        return [ox + (nx / nl) * l, oz + (nz / nl) * l];
      });
      // the smoothed centreline runs inside a bend: where that brings the lane closer to
      // the real track than intended (a bend away from the lane), push it back out
      q0 = pts.map(([x, z]) => near(x, z));
      const push = boxFilter(minFilter(Float64Array.from(q0, (q, k) => Math.min(0, Math.abs(q.lateral) - Math.abs(latS[k]))), 3), 3);
      pts = pts.map(([x, z], k) => {
        const q = q0[k], w = -push[k] * Math.sign(q.lateral);
        return [x + main.leftX(q.i) * w, z + main.leftZ(q.i) * w];
      });
      q0 = pts.map(([x, z]) => near(x, z));
    }
    // The game's asphalt can be wider than the real track, so a lane taken from real
    // data may sit closer to it than a pit wall needs. Where that happens, slide the
    // whole separated part of the lane out by the shortfall (the merges stay put).
    let nudge = 0;
    const sep = (k) => Math.abs(q0[k].lateral) >= hw + 2;
    for (let k = 1; k + 1 < q0.length; k++) {
      // only sustained stretches beside the track, not points on the way in or out of a merge
      // (a hugged lane is already a pit wall's width off: only its merges come closer)
      if (def.hug || !sep(k - 1) || !sep(k) || !sep(k + 1)) continue;
      nudge = Math.max(nudge, need - Math.abs(q0[k].lateral));
    }
    this.nudge = nudge;
    if (nudge > 0) {
      pts = pts.map(([x, z], k) => {
        const q = q0[k];
        const w = smoothstep(hw - 3, hw + 2, Math.abs(q.lateral)) * nudge * Math.sign(q.lateral);
        return [x + main.leftX(q.i) * w, z + main.leftZ(q.i) * w];
      });
    }

    const curve = new CatmullRomCurve3(pts.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal');
    this.length = curve.getLength();
    const N = Math.max(2, Math.round(this.length) + 1);
    const sp = curve.getSpacedPoints(N - 1);
    this.N = N;
    this.ds = this.length / (N - 1);
    this.px = new Float64Array(N);
    this.pz = new Float64Array(N);
    this.tx = new Float64Array(N);
    this.tz = new Float64Array(N);
    this.heading = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      this.px[j] = sp[j].x;
      this.pz[j] = sp[j].z;
    }
    for (let j = 0; j < N; j++) {
      const a = Math.max(0, j - 1), b = Math.min(N - 1, j + 1);
      const dx = this.px[b] - this.px[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[j] = dx / l;
      this.tz[j] = dz / l;
      this.heading[j] = Math.atan2(this.tx[j], this.tz[j]);
    }

    // lap distance of each lane sample (never runs backwards, so lap timing works in the lane)
    const L = main.length;
    this.mainI = new Int32Array(N);
    this.mainS = new Float64Array(N); // unwrapped: mainS[0] in [0, L), increasing
    this.mainLat = new Float64Array(N);
    let prev = null, sideSum = 0;
    for (let j = 0; j < N; j++) {
      const q = near(this.px[j], this.pz[j]);
      this.mainLat[j] = q.lateral;
      if (Math.abs(q.lateral) > hw) sideSum += Math.sign(q.lateral);
      let s = q.s;
      if (prev !== null) {
        const d = ((((s - prev) % L) + L * 1.5) % L) - L / 2;
        s = prev + Math.max(0, d);
      }
      this.mainS[j] = s;
      this.mainI[j] = main.wrap(Math.round((s % L) / main.ds));
      prev = s;
    }
    // the lane is level with the bit of track beside it: the road's height at the lane's
    // lateral offset (the edge of a tilted road once clear of it), which is also where the
    // physics puts a car in the lane (heightAt(s, lateral))
    this.py = new Float64Array(N);
    for (let j = 0; j < N; j++) this.py[j] = main.heightAt(this.mainS[j], this.mainLat[j]);
    // Where the lane sweeps past the inside of a tight bend its nearest point on the track jumps
    // tens of metres of lap in a metre of lane, and the height with it (#351: Istanbul 2.9 m at
    // once). Ease it: the heights nearest the raw ones that never climb more than PIT.maxGrade, the
    // mean of the lowest and highest such curves (the two ends stay where the track puts them).
    {
      const G = PIT.maxGrade * this.ds, raw = Float64Array.from(this.py);
      const up = Float64Array.from(raw), lo = Float64Array.from(raw);
      for (let j = 1; j < N; j++) { up[j] = Math.min(up[j], up[j - 1] + G); lo[j] = Math.max(lo[j], lo[j - 1] - G); }
      for (let j = N - 2; j >= 0; j--) { up[j] = Math.min(up[j], up[j + 1] + G); lo[j] = Math.max(lo[j], lo[j + 1] - G); }
      for (let j = 0; j < N; j++) this.py[j] = (up[j] + lo[j]) / 2;
    }
    this.grade = new Float64Array(N);
    for (let j = 0; j < N; j++) this.grade[j] = (this.py[Math.min(N - 1, j + 1)] - this.py[Math.max(0, j - 1)]) / (this.ds * (j > 0 && j < N - 1 ? 2 : 1));
    this.side = sideSum >= 0 ? 1 : -1; // +1: the lane is on the driver's left of the track
    this.outer = this.side; // the garages are on the side of the lane away from the track
    this.entryS = this.mainS[0] % L;
    this.exitS = this.mainS[N - 1] % L;

    // speed limit: from where the lane is clear of the track to where it meets it again
    const clear = (j) => Math.abs(this.mainLat[j]) >= hw + PIT.hw + 0.5;
    let a = 0, b = N - 1;
    while (a < N - 1 && !clear(a)) a++;
    while (b > a && !clear(b)) b--;
    this.limitStart = a * this.ds;
    this.limitEnd = b * this.ds;

    // garages: on the longest straight part of the lane beside the track,
    // centred on the start line when it is alongside
    const k = new Float64Array(N);
    for (let j = 2; j < N - 2; j++) k[j] = Math.abs(angleDiff(this.heading[j + 2], this.heading[j - 2])) / (4 * this.ds);
    // (a hugged lane follows the track's own gentle bends, e.g. Monaco's start straight)
    const straightK = def.hug ? 1 / 120 : 1 / 250;
    const straight = Array.from({ length: N }, (_, j) => j >= 2 && j < N - 2 && k[j] < straightK && clear(j));
    let run = null;
    for (const [j0, count] of flagRuns(straight, false)) if (!run || count > run[1]) run = [j0, count];
    if (!run || run[1] * this.ds <= 80) {
      // a lane that curves all the way (e.g. inside an oval): use the longest stretch clear of the track
      const clearFlags = Array.from({ length: N }, (_, j) => clear(j));
      for (const [j0, count] of flagRuns(clearFlags, false)) if (!run || count > run[1]) run = [j0, count];
    }
    this.garageStart = this.garageEnd = -1;
    if (run && run[1] * this.ds > 80) {
      const margin = 15;
      const lo = (run[0] + margin / this.ds) * this.ds, hi = (run[0] + run[1] - 1 - margin / this.ds) * this.ds;
      const want = Math.min(PIT.garages * PIT.garagePitch, hi - lo);
      let jLine = -1;
      for (let j = run[0]; j < run[0] + run[1]; j++) {
        const s = this.mainS[j] % L;
        if (s < 30 || s > L - 30) jLine = j;
      }
      let mid = jLine >= 0 ? jLine * this.ds : (lo + hi) / 2;
      mid = Math.min(Math.max(mid, lo + want / 2), hi - want / 2);
      this.garageStart = mid - want / 2;
      this.garageEnd = mid + want / 2;
    }
    this.garageCount = this.garageStart >= 0 ? PIT.garages : 0;
    this.garagePitch = this.garageCount ? (this.garageEnd - this.garageStart) / this.garageCount : 0;
    this.apron = new Float64Array(N);
    // the apron tapers in over 12 m before the first garage, and out over a longer run
    // after the last one so a car leaving the last box has room to pull back across
    const rampIn = 12, rampOut = 30;
    for (let j = 0; j < N; j++) {
      const s = j * this.ds;
      if (this.garageStart < 0) break;
      const t = Math.min(smoothstep(this.garageStart - rampIn, this.garageStart, s), 1 - smoothstep(this.garageEnd, this.garageEnd + rampOut, s));
      this.apron[j] = PIT.apron * Math.max(0, t);
    }
  }

  leftX(j) {
    return this.tz[j];
  }
  leftZ(j) {
    return -this.tx[j];
  }

  /** Vertices across the lane's surface: the same count at every sample, at most PIT.rowStep apart. */
  get rowCols() {
    if (this._rowCols === undefined) {
      let wide = 0;
      for (let j = 0; j < this.N; j++) wide = Math.max(wide, PIT.hw + this.outerHw(j));
      this._rowCols = Math.max(1, Math.ceil(wide / PIT.rowStep));
    }
    return this._rowCols;
  }

  /**
   * The lane's surface across sample j, as built: { lat, y } per vertex, from the track side (-PIT.hw)
   * to the garage side (outerHw), heights before the layer offset. The ribbon (Track.buildPitLane),
   * laneHeight and the road-report check all use this row and interpolate it linearly between vertices.
   */
  row(j) {
    this._rows ??= new Array(this.N);
    let r = this._rows[j];
    if (!r) {
      const n = this.rowCols, a = -PIT.hw, b = this.outerHw(j);
      r = this._rows[j] = { lat: new Float64Array(n + 1), y: new Float64Array(n + 1) };
      for (let m = 0; m <= n; m++) {
        r.lat[m] = a + ((b - a) * m) / n;
        r.y[m] = this.surfaceY(j, r.lat[m]);
      }
    }
    return r;
  }

  /** The row's height at lateral `lat` (towards the garages), linear between its vertices like the mesh. */
  rowY(j, lat) {
    const r = this.row(j), n = r.lat.length - 1;
    const f = Math.min(n, Math.max(0, ((lat - r.lat[0]) / (r.lat[n] - r.lat[0])) * n)), m = Math.min(n - 1, Math.floor(f));
    return r.y[m] + (r.y[m + 1] - r.y[m]) * (f - m);
  }

  /**
   * Height of the lane's surface (before its layer offset) at lane sample j, `lat` metres from the
   * lane centre towards the garages. The lane is flat across its width at the height of the track
   * beside it (`py`), except where it overlaps the track's asphalt at the merges: there it takes
   * the track's own drawn surface (roadMeshY), so the two never cross (a tilted road under a flat lane did, by up to
   * 6 cm), and blends back to its own flat profile over PIT.drapeBlend m of lateral distance beyond
   * the road's edge (#146).
   */
  surfaceY(j, lat) {
    const main = this.main, x = this.px[j] + this.leftX(j) * this.outer * lat, z = this.pz[j] + this.leftZ(j) * this.outer * lat;
    const q = main.query(x, z, this.mainI[j], 60);
    const edge = Math.min(main.hwI[q.i], q.lateral > 0 ? main.wallL[q.i] : main.wallR[q.i]);
    const over = Math.abs(q.lateral) - edge;
    if (over >= PIT.drapeBlend) return this.py[j];
    const t = Math.max(0, over) / PIT.drapeBlend, w = 1 - t * t * (3 - 2 * t);
    return this.py[j] + (main.roadMeshY(q.s, q.lateral) - this.py[j]) * w;
  }

  /** Half width of the lane on its garage side (fast lane + working lane). */
  outerHw(j) {
    return PIT.hw + this.apron[j];
  }

  /**
   * Pit box k (0 = the garage nearest the pit entry): centred on the working lane in
   * front of garage k. Returns { k, s, lat, x, y, z, yaw, grade, j } or null.
   * `lat` is the lateral offset from the lane centre (left +).
   */
  box(k) {
    if (!(k >= 0 && k < this.garageCount)) return null;
    const s = this.garageStart + (k + 0.5) * this.garagePitch;
    const lat = this.outer * (PIT.hw + PIT.apron / 2);
    return { k, s, lat, ...this.poseAt(s, lat) };
  }

  /**
   * Is the point (x, z) behind the garage block clear of the rest of the circuit: beyond the barrier
   * (wall + tyres) of any other section, and the margin past it that the lane's grass also keeps (#141)?
   */
  clearOfTrack(x, z) {
    const main = this.main, q = main.query(x, z);
    const reach = q.lateral > 0 ? main.wallL[q.i] + main.tyreL[q.i] : main.wallR[q.i] + main.tyreR[q.i];
    return Math.abs(q.lateral) > Math.max(main.hwI[q.i] + 1, reach + PIT.garageMargin);
  }

  /**
   * How deep the garage block is at sample j (m from its facade): PIT.garageDepth, less where another
   * bit of track runs behind it, so the back wall stays outside that section's barrier (#141: Zandvoort's
   * runs 25 m behind the pit straight at s 800-825, with its barrier 11 m from the centre). Where it is
   * trimmed the wall is a straight line at the shallowest depth needed, easing back to full depth at 1 m
   * per 4 m along (that ramp is as long as the trim is deep), not a sawtooth.
   */
  garageDepthAt(j) {
    if (!this._garageDepth) {
      const full = PIT.garageDepth, N = this.N, d = new Float64Array(N).fill(full);
      const raw = new Float64Array(N).fill(full);
      for (let i = Math.ceil(this.garageStart / this.ds); this.garageStart >= 0 && i <= this.garageEnd / this.ds; i++) {
        const f = this.outerHw(i) + PIT.wallClear;
        let r = full;
        for (; r > 1; r -= 0.5) {
          const lat = this.outer * (f + r);
          if (this.clearOfTrack(this.px[i] + this.leftX(i) * lat, this.pz[i] + this.leftZ(i) * lat)) break;
        }
        raw[i] = r;
      }
      let lo = -1, min = full;
      for (let i = 0; i <= N; i++) {
        if (i < N && raw[i] < full) { if (lo < 0) lo = i; min = Math.min(min, raw[i]); continue; }
        if (lo >= 0) {
          const ramp = Math.ceil(((full - min) * 4) / this.ds);
          for (let k = Math.max(0, lo - ramp); k < Math.min(N, i + ramp); k++) {
            const away = k < lo ? lo - k : k >= i ? k - i + 1 : 0;
            d[k] = Math.min(d[k], Math.min(full, min + (away * this.ds) / 4));
          }
          lo = -1; min = full;
        }
      }
      this._garageDepth = d;
    }
    return this._garageDepth[j];
  }

  inGarage(j) {
    const s = j * this.ds;
    return this.garageStart >= 0 && s >= this.garageStart && s <= this.garageEnd;
  }

  /** Is the point at lateral offset `lat` (left +) from sample j on the lane's asphalt? */
  onLane(j, lat) {
    return lat * this.outer >= 0 ? Math.abs(lat) <= this.outerHw(j) : Math.abs(lat) <= PIT.hw;
  }

  /** Nearest lane sample. Returns { j, s, lateral } (lateral > 0 is left of the lane centre). */
  query(x, z, hint = -1) {
    const lo = hint < 0 ? 0 : Math.max(0, hint - 30), hi = hint < 0 ? this.N - 1 : Math.min(this.N - 1, hint + 30);
    let best = lo, bestD = Infinity;
    for (let j = lo; j <= hi; j++) {
      const dx = x - this.px[j], dz = z - this.pz[j];
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    const j = best;
    const dx = x - this.px[j], dz = z - this.pz[j];
    const s = Math.min(Math.max(j * this.ds + dx * this.tx[j] + dz * this.tz[j], 0), this.length);
    return { j, s, lateral: dx * this.leftX(j) + dz * this.leftZ(j) };
  }

  /** Lap distance (wrapped) for a lane distance s. */
  lapS(s) {
    const f = Math.min(Math.max(s / this.ds, 0), this.N - 1);
    const j = Math.min(Math.floor(f), this.N - 2);
    const v = this.mainS[j] + (this.mainS[j + 1] - this.mainS[j]) * (f - j);
    return v % this.main.length;
  }

  poseAt(s, lateral = 0) {
    const f = Math.min(Math.max(s / this.ds, 0), this.N - 1);
    const j = Math.min(Math.floor(f), this.N - 2);
    const t = f - j;
    const x = this.px[j] + (this.px[j + 1] - this.px[j]) * t + this.leftX(j) * lateral;
    const z = this.pz[j] + (this.pz[j + 1] - this.pz[j]) * t + this.leftZ(j) * lateral;
    const y = this.py[j] + (this.py[j + 1] - this.py[j]) * t;
    return { x, z, y, yaw: this.heading[j], grade: this.grade[j], j };
  }

  svgPath(step = 3) {
    let d = '';
    for (let j = 0; j < this.N; j += step) d += `${j ? 'L' : 'M'}${this.px[j].toFixed(1)} ${this.pz[j].toFixed(1)}`;
    return d + `L${this.px[this.N - 1].toFixed(1)} ${this.pz[this.N - 1].toFixed(1)}`;
  }
}

/** Runs of set flags: [[start, count], ...]. wrap = treat the array as a loop. */
export function flagRuns(flags, wrap = true) {
  const N = flags.length;
  const out = [];
  if (!wrap) {
    let start = -1;
    for (let i = 0; i <= N; i++) {
      if (i < N && flags[i]) {
        if (start < 0) start = i;
      } else if (start >= 0) {
        out.push([start, i - start]);
        start = -1;
      }
    }
    return out;
  }
  if (flags.every(Boolean)) return [[0, N]];
  const gap = Array.prototype.findIndex.call(flags, (f) => !f);
  let start = -1;
  for (let k = 1; k <= N; k++) {
    const i = (gap + k) % N;
    if (flags[i] && start < 0) start = i;
    if ((!flags[i] || k === N) && start >= 0) {
      out.push([start, (((i - start) % N) + N) % N + (flags[i] ? 1 : 0)]);
      start = -1;
    }
  }
  return out;
}

/**
 * A car box against a wall segment a→b, in plan view.
 * box: world box { cx, cz, fx, fz, hx, hy } as carBoxes() in carShape.js makes it: centre,
 * unit forward axis, left axis (fz, −fx), half length and half width.
 * r: the segment's half thickness (the wall is a capsule round it; 0 = a bare line).
 * side: which side of the segment's line the box belongs on (+1 = left of a→b, −1 = right,
 * 0 = the side its centre is on). A box whose centre is on the other side went through
 * the wall, and is pushed straight back across it.
 * Returns { depth, nx, nz, px, pz } or null when they don't touch: (nx, nz) is the unit
 * normal from the box into the wall (move the box by −n·depth to clear it) and (px, pz)
 * the contact point.
 */
export function boxSegment(box, ax, az, bx, bz, r = 0, side = 0) {
  const { cx, cz, fx, fz, hx, hy } = box;
  const lx = fz, lz = -fx;
  const ex = bx - ax, ez = bz - az;
  const len = Math.hypot(ex, ez);
  // the segment's left normal m, and the box centre's signed distance from its line
  const mx = len > 1e-9 ? -ez / len : 0, mz = len > 1e-9 ? ex / len : 0;
  const d0 = (cx - ax) * mx + (cz - az) * mz;
  const sd = side || (d0 >= 0 ? 1 : -1);
  const world = (depth, nu, nv, pu, pv) => ({
    depth,
    nx: fx * nu + lx * nv,
    nz: fz * nu + lz * nv,
    px: cx + fx * pu + lx * pv,
    pz: cz + fz * pu + lz * pv,
  });
  // the segment in the box frame: u forward, v left, box = [−hx, hx] × [−hy, hy]
  const au = (ax - cx) * fx + (az - cz) * fz, av = (ax - cx) * lx + (az - cz) * lz;
  const bu = (bx - cx) * fx + (bz - cz) * fz, bv = (bx - cx) * lx + (bz - cz) * lz;
  const mu = mx * fx + mz * fz, mv = mx * lx + mz * lz; // m in the box frame
  const radM = hx * Math.abs(mu) + hy * Math.abs(mv); // the box's half extent along m
  if (len > 1e-9 && d0 * sd < 0) {
    // the centre went through: back across the line, clear of the wall's far face
    const t = Math.max(0, Math.min(1, ((cx - ax) * ex + (cz - az) * ez) / (len * len)));
    return world(r + radM - d0 * sd, -sd * mu, -sd * mv, au + (bu - au) * t, av + (bv - av) * t);
  }
  // clip the segment to the box (Liang–Barsky): the part of the wall line inside it
  let t0 = 0, t1 = 1;
  const eu = bu - au, ev = bv - av;
  for (const [p, d, h] of [[au, eu, hx], [av, ev, hy]]) {
    if (Math.abs(d) < 1e-12) {
      if (Math.abs(p) > h) t0 = 2; // parallel to this slab and outside it
    } else {
      const ta = (-h - p) / d, tb = (h - p) / d;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
  }
  if (t0 > t1) {
    // apart: the closest points of the box and the segment, from each end and each corner
    let best = Infinity, bpu = 0, bpv = 0, spu = 0, spv = 0;
    const tryPair = (pu, pv, qu, qv) => {
      const d = (qu - pu) ** 2 + (qv - pv) ** 2;
      if (d < best) [best, bpu, bpv, spu, spv] = [d, pu, pv, qu, qv];
    };
    for (const [qu, qv] of [[au, av], [bu, bv]]) tryPair(clamp(qu, -hx, hx), clamp(qv, -hy, hy), qu, qv);
    const e2 = eu * eu + ev * ev;
    for (const su of [-hx, hx]) {
      for (const sv of [-hy, hy]) {
        const t = e2 > 1e-18 ? clamp(((su - au) * eu + (sv - av) * ev) / e2, 0, 1) : 0;
        tryPair(su, sv, au + eu * t, av + ev * t);
      }
    }
    const dist = Math.sqrt(best);
    if (dist >= r) return null;
    if (dist > 1e-9) return world(r - dist, (spu - bpu) / dist, (spv - bpv) / dist, bpu, bpv);
  }
  // overlapping: the shallowest way out over the separating axes (box forward, box left
  // and the wall normal, which only pushes the box towards its own side)
  let depth = Infinity, nu = 0, nv = 0;
  const axis = (ku, kv, rad, sides) => {
    const pa = au * ku + av * kv, pb = bu * ku + bv * kv;
    const lo = Math.min(pa, pb) - r, hi = Math.max(pa, pb) + r;
    if (sides >= 0 && hi + rad < depth) [depth, nu, nv] = [hi + rad, -ku, -kv]; // box out to +k
    if (sides <= 0 && rad - lo < depth) [depth, nu, nv] = [rad - lo, ku, kv]; // box out to −k
  };
  axis(1, 0, hx, 0);
  axis(0, 1, hy, 0);
  if (len > 1e-9) axis(mu, mv, radM, sd);
  const tm = t0 <= t1 ? (t0 + t1) / 2 : 0; // contact: middle of the wall inside the box
  return world(depth, nu, nv, au + eu * tm, av + ev * tm);
}

function clamp(x, a, b) {
  return Math.max(a, Math.min(b, x));
}

function segmentsCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const o = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const d1 = o(ax, az, bx, bz, cx, cz), d2 = o(ax, az, bx, bz, dx, dz);
  const d3 = o(cx, cz, dx, dz, ax, az), d4 = o(cx, cz, dx, dz, bx, bz);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Fraction t along p→e where segment p-e crosses segment a-b, or null. */
function segmentHit(px, pz, ex, ez, ax, az, bx, bz) {
  const rx = ex - px, rz = ez - pz, sx = bx - ax, sz = bz - az;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((ax - px) * sz - (az - pz) * sx) / den;
  const u = ((ax - px) * rz - (az - pz) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

export function cellKey(x, z) {
  return (x + 32768) * 65536 + (z + 32768);
}

function smoothstep(a, b, x) {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

export function angleDiff(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

export function boxFilter(arr, r) {
  const N = arr.length, out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += arr[(i + k + N) % N];
    out[i] = s / (2 * r + 1);
  }
  return out;
}

export function minFilter(arr, r) {
  const N = arr.length, out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let m = Infinity;
    for (let k = -r; k <= r; k++) m = Math.min(m, arr[(i + k + N) % N]);
    out[i] = m;
  }
  return out;
}
