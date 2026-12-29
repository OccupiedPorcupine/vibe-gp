// Trackside furniture (#187), the plan: where the braking-distance boards, the marshal posts and
// the pit-lane signs stand. Pure maths on the TrackPath and the AI's racing line, no rendering,
// so scripts/furniture-check.mjs can check every circuit in Node; src/furniture.js draws it.
//
// The braking boards stand beside the track (#234), as on a real circuit: on the verge or the
// run-off between the kerb and the barrier, a few metres past the kerb, where a car that runs
// wide can hit one (src/boards.js breaks it). Where the wall is right at the kerb (the street
// circuits) they are mounted on top of the barrier instead, overhanging its track face above
// the cars. They keep off every section's asphalt and kerbs, the pit lane, the strip between
// it and the track and its entry and exit, and every barrier but the one they are mounted on.
// The marshal posts and the pit-lane signs stand beyond the barriers, behind the concrete (or
// against its back face where there's no room), clear of every section's road, run-off and
// barrier and of the pit lane and its garages. None of those are physical.
//
// Braking boards. A real circuit puts 300 / 200 / 100 / 50 m boards on the approach to its big
// stops, numbered with the distance left to the corner (drivers brake "at the 100"), on the
// outside of the approach where the cars are, and leaves out the far ones where the braking is
// short or the straight before it is. Here the corners come from the AI's speed plan
// (racingLine in src/ai.js): the speed the plan's limits allow, raised only as fast as the car
// can accelerate, so a stop counts by the speed actually carried into it. A stop is major when
// it sheds more than MAJOR_DROP. Its corner (the point the boards count down to) is where the
// braking is all but done: CORNER_SHARE of the drop left, about where a driver turns in.
import { PIT, WALL_THICKNESS, KERB_WIDTH, cellKey } from './trackPath.js';
import { PARAMS, ENGINE } from './physics.js';
import { sectorBounds } from './sectors.js';

const MAJOR_DROP = 80 / 3.6; // m/s: a stop that sheds more than this gets boards (#187: "a speed drop of over ~80 km/h")
const CORNER_SHARE = 0.08; // the corner starts where all but this share of the stop's speed drop is shed
const CHICANE_RISE = 10 / 3.6; // m/s: a stop after a rise smaller than this is the same stop (a chicane's second part)
export const BOARD_DISTS = [300, 200, 100, 50]; // m before the corner
// the far boards only before the big stops (drop in m/s): a real circuit shows 300 and 200 at the end
// of its long straights, and only 100 / 50 before a shorter stop
const FAR_BOARD = { 300: 150 / 3.6, 200: 110 / 3.6 };
const APPROACH_CLEAR = 60; // m: boards stand this far past the corner before at least (the car is still turning out of it there)
// Sizes (m). A little bigger than the ~1.2 x 0.9 m of a real board, so the numbers read at the
// game's resolution from where a driver needs them (100-200 m out).
// bottom: the face's lower edge over the ground on the run-off (real boards stand low on two
// posts, about 0.5-1 m up), and over the road on top of a barrier: just over the 1.1 m wall
export const BOARD = { w: 1.8, h: 1.2, depth: 0.12, bottom: 0.8, wallBottom: 1.25 };
export const BOARD_HD = BOARD.depth / 2 + 0.05; // half its depth with the posts behind the face (m)
const TOE = (12 * Math.PI) / 180; // boards turn this far from square towards the track, as real ones do
// On the run-off: the board's near edge this far past the kerb's outer edge (m), a third of the
// room there is up to OFF_MAX, never nearer than OFF_MIN, and its far edge WALL_KEEP short of the
// barrier's track face. Narrower than that (a street circuit), it goes on top of the barrier.
const OFF_MIN = 1.2, OFF_MAX = 4, WALL_KEEP = 0.6;
// What a run-off board keeps from any road or kerb, and from a barrier (m)
export const ROAD_KEEP = 0.5;
// On top of a barrier: turned further towards the track where its width would otherwise
// overhang the kerb (a face square to the cars would reach 1.8 m out over a 1.2 m verge)
const WALL_TOES = [TOE, (30 * Math.PI) / 180, (45 * Math.PI) / 180];
export const WALL_STEP = 1; // m: a barrier within a board's reach nearer than this much to the track than its own one rules the wall out
export const WALL_TOP = 1.1; // m: the barriers' height (src/barriers.js WALL_HEIGHT)
// Marshal posts: real circuits have one every 200-400 m, each in sight of the next
export const POST_EVERY = 320; // m
export const POST = { along: 1.9, deep: 1.5 }; // the cabin's footprint (roof overhang included)
// Fire-extinguisher posts and medical points beside the marshal posts: an extinguisher at each post (a few metres
// along from it), a medical point at every MEDICAL_EVERY'th (the marshals' first aid: a real circuit has them at
// intervals, not at every post)
export const EXTINGUISHER = { along: 0.7, deep: 0.5 }; // footprint (m)
export const MEDICAL = { along: 1.5, deep: 1.2 };
export const MEDICAL_EVERY = 3;
// The pit-entry warning boards: this far before the pit lane's entry (m), "PIT" and the distance left
export const PIT_WARN_DISTS = [300, 200, 100];
// Clearance (m) every item keeps beyond the back face of any barrier and the edge of the pit lane
export const MARGIN = 0.3;
// the sector and timing-line markers (#187): boards at the lap metres src/sectors.js times S1, S2 and the line, moved along
// up to MARKER_SHIFTS' furthest where there's no room
// the markers are bigger than a braking board (a driver reads them at racing speed) and stand taller on their posts
export const MARKER = { ks: [2, 1.6, 1.3, 1], bottom: 1.5 };
export const MARKER_SHIFTS = [0, 6, -6, 12, -12, 20, -20, 30, -30, 45, -45];
// Where an item may stand, metres beyond the barrier's back face: back on the verge first, then
// against the wall (street circuits, where a facade or another road is just behind it)
const SETBACK = [0.8, 2.0, 0.08];
const NUDGE = [0, 4, -4, 8, -8];
// m from a corner's apex a turn board may stand: the apex, then on towards the exit, then back
const TURN_SHIFTS = [0, 10, 20, -10, 30, -20, 45, 60]; // m a board may stand off its distance where its own spot has no room

// The car's acceleration (m/s²) at speed v, for the speed carried into each stop: the power
// (ICE + MGU-K, through the drivetrain), capped by traction at low speed, less the drag. An
// estimate for placing boards only; the races never see it.
const POWER = (ENGINE.icePower + ENGINE.ersPower) * PARAMS.drivetrainEff;
const TRACTION = 12; // m/s²: what the rear tyres put down out of a slow corner (about 1.2 g)
const RHO = 1.2; // kg/m³: air
const accel = (v) => Math.min(TRACTION, POWER / (PARAMS.mass * Math.max(v, 5))) - (0.5 * RHO * PARAMS.CdA * v * v) / PARAMS.mass;

/**
 * The speed the AI plans to carry round the lap (m/s per sample): the line's limits (vlim),
 * but rising out of each corner only as fast as the car accelerates.
 */
export function carriedSpeed(P, line) {
  const N = P.N, v = Float64Array.from(line.vlim);
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 1; k <= N; k++) {
      const i = P.wrap(k), h = P.wrap(k - 1);
      v[i] = Math.min(line.vlim[i], Math.sqrt(v[h] ** 2 + 2 * Math.max(0, accel(v[h])) * P.ds));
    }
  }
  return v;
}

/**
 * The major braking zones: [{ top, corner, low, vTop, vLow, turn }] in samples: where the braking
 * starts, the corner the boards count down to, the slowest point, the speeds at the top and the
 * bottom (m/s), and the way the corner turns (+1 left).
 */
export function brakingZones(P, line) {
  const N = P.N, v = carriedSpeed(P, line);
  // runs of falling speed, from a local top to the next local bottom, starting just after a bottom
  let start = 0;
  for (let i = 0; i < N; i++) if (v[i] <= v[P.wrap(i - 1)] && v[i] < v[P.wrap(i + 1)]) { start = i; break; }
  const stops = [];
  let top = -1;
  for (let k = 0; k < N; k++) {
    const i = P.wrap(start + k), j = P.wrap(i + 1);
    if (v[j] < v[i] - 1e-6) { if (top < 0) top = i; continue; }
    if (top >= 0 && v[j] > v[i] + 1e-6) { stops.push({ top, low: i }); top = -1; }
  }
  if (top >= 0) stops.push({ top, low: P.wrap(start + N - 1) });
  // a stop after a rise of only a few km/h belongs to the one before (a chicane's second part)
  const merged = [];
  for (const s of stops) {
    const prev = merged[merged.length - 1];
    if (prev && v[s.top] - v[prev.low] < CHICANE_RISE) { if (v[s.low] < v[prev.low]) prev.low = s.low; continue; }
    merged.push({ ...s });
  }
  if (merged.length > 1) {
    const a = merged[0], z = merged[merged.length - 1];
    if (v[a.top] - v[z.low] < CHICANE_RISE) { if (v[a.low] < v[z.low]) z.low = a.low; merged.shift(); }
  }
  const out = [];
  for (const s of merged) {
    const drop = v[s.top] - v[s.low];
    if (drop <= MAJOR_DROP) continue;
    let c = s.top;
    for (let n = 0; n < N && v[c] > v[s.low] + CORNER_SHARE * drop; n++) c = P.wrap(c + 1);
    // which way it turns: the sharpest bend within 40 m of the corner (a chicane's first part, not
    // the net turn of both, which can be the other way)
    let k = 0;
    for (let d = -Math.round(10 / P.ds); d < Math.round(40 / P.ds); d++) {
      const kk = P.curvature[P.wrap(c + d)];
      if (Math.abs(kk) > Math.abs(k)) k = kk;
    }
    out.push({ top: s.top, corner: c, low: s.low, vTop: v[s.top], vLow: v[s.low], turn: k >= 0 ? 1 : -1 });
  }
  return out.sort((a, b) => a.corner - b.corner); // in lap order from the line
}

/**
 * What's in the way at a point: the least distance (m) beyond any barrier's back face (any
 * section of the lap, either side) and beyond the pit lane's walls and garages. Negative: on a
 * road, kerb, run-off, barrier or the pit lane.
 */
export class Clearance {
  constructor(P) {
    this.P = P;
    this.cell = 30;
    this.grid = new Map();
    const add = (x, z, v) => {
      const k = `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
      if (!this.grid.has(k)) this.grid.set(k, []);
      this.grid.get(k).push(v);
    };
    for (let i = 0; i < P.N; i++) add(P.px[i], P.pz[i], i);
    const pit = P.pit;
    if (pit) for (let j = 0; j < pit.N; j++) add(pit.px[j], pit.pz[j], -1 - j);
    // how far out any section reaches: the widest barrier (and the pit lane's garage block)
    let r = 0;
    for (let i = 0; i < P.N; i++) r = Math.max(r, P.wallL[i] + P.tyreL[i], P.wallR[i] + P.tyreR[i]);
    this.reach = Math.max(r, PIT.hw + PIT.apron + PIT.garageDepth + 2) + WALL_THICKNESS;
  }

  /** Least distance beyond a barrier's back face or the pit lane (negative: inside one). */
  gap(x, z) {
    const c = this.cell, n = Math.ceil(this.reach / c);
    const gx = Math.floor(x / c), gz = Math.floor(z / c);
    let best = Infinity;
    for (let a = gx - n; a <= gx + n; a++) {
      for (let b = gz - n; b <= gz + n; b++) {
        for (const v of this.grid.get(`${a},${b}`) ?? []) {
          best = Math.min(best, v >= 0 ? this.trackGap(v, x, z) : this.laneGap(-1 - v, x, z));
        }
      }
    }
    return best;
  }

  /**
   * Beyond sample i's barrier on the point's side (only for a point abeam of it, or within its
   * reach). Where the barrier is open for the pit lane's merge, the asphalt and kerb: the lane
   * (laneGap) and the walls closing the run-off to it (wallGap) bound the rest.
   */
  trackGap(i, x, z) {
    const P = this.P, dx = x - P.px[i], dz = z - P.pz[i];
    const along = dx * P.tx[i] + dz * P.tz[i], lat = dx * P.leftX(i) + dz * P.leftZ(i);
    const open = (lat > 0 ? P.openL : P.openR)[i];
    const reach = open ? P.hwI[i] + KERB_WIDTH : (lat > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i]) + WALL_THICKNESS / 2;
    // abeam (1.5 samples either way, so the strips overlap on the outside of a bend), or in
    // the disc of the barrier's reach round the sample (past the end of a hairpin)
    if (Math.abs(along) <= P.ds * 1.5) return Math.abs(lat) - reach;
    return Math.hypot(dx, dz) - reach;
  }

  /** Beyond the pit lane at sample j: its walls on the garage side (the garage block's back where
   * there is one), and everything between the lane and the track on the other. */
  laneGap(j, x, z) {
    const pit = this.P.pit, dx = x - pit.px[j], dz = z - pit.pz[j];
    const along = dx * pit.tx[j] + dz * pit.tz[j], lat = (dx * pit.leftX(j) + dz * pit.leftZ(j)) * pit.outer;
    if (Math.abs(along) > pit.ds * 1.5) return Infinity; // (the lane's ends are on the track, covered there)
    if (lat >= 0) {
      const back = pit.outerHw(j) + PIT.wallClear + WALL_THICKNESS + (pit.inGarage(j) ? pit.garageDepthAt(j) : 0);
      return lat - back;
    }
    return -lat - Math.max(PIT.hw, Math.abs(pit.mainLat[j])); // the track side: all of it, up to the track
  }

  /**
   * For a braking board (#234), which stands inside the barriers: the least distance (m) off
   * every section's asphalt and kerbs, off the pit lane (its walls, its garages and the strip
   * between it and the track) and, with `walls`, off every barrier. Negative: on one of them.
   */
  boardGap(x, z, walls = true) {
    const P = this.P, c = this.cell, n = Math.ceil(this.reach / c);
    const gx = Math.floor(x / c), gz = Math.floor(z / c);
    let best = Infinity;
    for (let a = gx - n; a <= gx + n; a++) {
      for (let b = gz - n; b <= gz + n; b++) {
        for (const v of this.grid.get(`${a},${b}`) ?? []) {
          if (v < 0) { best = Math.min(best, this.laneGap(-1 - v, x, z)); continue; }
          // the road out to the kerb's outer edge, abeam of the sample or in its disc
          const dx = x - P.px[v], dz = z - P.pz[v];
          const along = dx * P.tx[v] + dz * P.tz[v], edge = P.hwI[v] + KERB_WIDTH;
          best = Math.min(best, Math.abs(along) <= P.ds * 1.5 ? Math.abs(dx * P.leftX(v) + dz * P.leftZ(v)) - edge : Math.hypot(dx, dz) - edge);
        }
      }
    }
    if (walls) {
      // every barrier segment near it (the track's, the pit lane's, the walls closing the run-off)
      const S = P.seg, sc = P.segCell, r = 4;
      for (let a = Math.floor((x - r) / sc); a <= Math.floor((x + r) / sc); a++) {
        for (let b = Math.floor((z - r) / sc); b <= Math.floor((z + r) / sc); b++) {
          for (const k of P.segGrid.get(cellKey(a, b)) ?? []) {
            const ex = S.bx[k] - S.ax[k], ez = S.bz[k] - S.az[k], l2 = ex * ex + ez * ez || 1;
            const t = Math.min(1, Math.max(0, ((x - S.ax[k]) * ex + (z - S.az[k]) * ez) / l2));
            best = Math.min(best, Math.hypot(x - S.ax[k] - ex * t, z - S.az[k] - ez * t) - WALL_THICKNESS / 2);
          }
        }
      }
    }
    return best;
  }

  /** The least gap over a footprint: centre (x, z), facing (fx, fz), half sizes across (hw) and along the facing (hd). */
  footprint(x, z, fx, fz, hw, hd, gap = (px, pz) => this.gap(px, pz)) {
    const rx = fz, rz = -fx;
    let g = gap(x, z);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, 0], [1, 0]]) g = Math.min(g, gap(x + rx * hw * a + fx * hd * b, z + rz * hw * a + fz * hd * b));
    return g;
  }
}

/**
 * What a corner's board says: its turn number where the name gives one ("Turn 4", "T3",
 * "Senna S (T1)") and its name (without the number) where it has one besides.
 */
export function turnLabel(text) {
  const m = /\(?\bT(?:urn\s*)?(\d+)\b\)?/i.exec(text);
  const number = m ? +m[1] : null;
  const name = (m ? text.replace(m[0], '') : text).replace(/\s*[-–:]\s*$|^\s*[-–:]\s*/g, '').replace(/\s+/g, ' ').trim();
  return { number, name: name || null };
}

/**
 * Everything to place on a circuit: { zones, boards, posts, signs, aids, turns }. Each item: { kind, x, z, fx,
 * fz (the way it faces, unit), hw, hd (half sizes across and along that, m), ground: { i, lat }
 * on the lap or { j, lat } on the pit lane (for its height) } plus, for boards and signs, `face`
 * (the atlas cell), and for posts `n` (its number). A braking board also has `mount` ('runoff' or
 * 'wall': on top of the barrier), `outer` (+1 or -1: which way along its width, the drawing
 * frame's R, is away from the track) and `id` (its index in boards). A turn board (`turn`: its index in `turns`, which has each one's `number`, `name` and `corner`) is the same sort of board. `postEvery`: m between
 * marshal posts. `blocked(x, z, r)`: anything else in the way of the posts and signs (buildings,
 * stands, masts: src/track.js), all beyond the barriers; the boards stand in front of them.
 */
export function planFurniture(P, line, { postEvery = POST_EVERY, blocked = () => false } = {}) {
  const C = new Clearance(P);
  const placed = []; // [x, z, r]: keep items apart
  const free = (x, z, r) => !placed.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < pr + r + 0.5) && !blocked(x, z, r);
  const nearBridge = (i) => {
    for (let k = -15; k <= 15; k++) if (P.bridge[P.wrap(i + k)]) return true;
    return false;
  };
  const inTunnel = (i) => P.tunnels.some(([a, b]) => i * P.ds >= a - 20 && i * P.ds <= b + 20);
  const spans = (P.def.land?.bridges ?? []).map((e) => P.anchorIndex(Array.isArray(e) ? e[0] : e)).filter((i) => i >= 0);
  const underSpan = (i) => spans.some((k) => Math.abs(((i - k + P.N * 1.5) % P.N) - P.N / 2) * P.ds < 12);
  // the start gantry's posts stand on the wall lines at the grid's start line (src/track.js gantry)
  const gi = P.gridAt / P.ds;
  const atGantry = (i) => { const d = Math.abs(i - gi) % P.N; return Math.min(d, P.N - d) * P.ds < 6; };
  const unusable = (i) => nearBridge(i) || inTunnel(i) || underSpan(i) || atGantry(i);

  /** An item at lap sample i on `side`, its near edge `back` m beyond the barrier's back face. */
  const atLap = (i, side, back, hw, hd, face) => {
    const wall = (side > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i]) + WALL_THICKNESS / 2;
    // (a board faces along the lap, so its width is what reaches out from the wall; a post faces the track)
    const lat = side * (wall + back + (face ? hw : hd));
    const x = P.px[i] + P.leftX(i) * lat, z = P.pz[i] + P.leftZ(i) * lat;
    // facing: back down the lap towards the cars coming (face), or across at the track
    const inX = -P.leftX(i) * side, inZ = -P.leftZ(i) * side;
    let fx = face ? -P.tx[i] * Math.cos(TOE) + inX * Math.sin(TOE) : inX;
    let fz = face ? -P.tz[i] * Math.cos(TOE) + inZ * Math.sin(TOE) : inZ;
    const l = Math.hypot(fx, fz);
    fx /= l; fz /= l;
    return { x, z, fx, fz, hw, hd, ground: { i, lat } };
  };
  const fits = (it) => C.footprint(it.x, it.z, it.fx, it.fz, it.hw, it.hd) >= MARGIN && free(it.x, it.z, Math.hypot(it.hw, it.hd));
  const keep = (it) => {
    placed.push([it.x, it.z, Math.hypot(it.hw, it.hd)]);
    return it;
  };

  // braking boards: beside the track (#234), on the run-off or on top of the barrier. They keep
  // apart from each other only: the posts and signs stand beyond the barriers, so neither is in
  // the other's way, and the boards come out the same whatever the posts' spacing (Low)
  const zones = brakingZones(P, line);
  const boards = [];
  const boardSpots = [];
  const boardFree = (x, z, r) => !boardSpots.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < pr + r + 0.5);
  /** A board at lap sample i on `side`, its centre `lat` m from the centreline, turned `toe` towards the track. */
  const boardItem = (i, side, lat, toe, mount, k = 1) => {
    const x = P.px[i] + P.leftX(i) * lat, z = P.pz[i] + P.leftZ(i) * lat;
    const inX = -P.leftX(i) * side, inZ = -P.leftZ(i) * side;
    let fx = -P.tx[i] * Math.cos(toe) + inX * Math.sin(toe), fz = -P.tz[i] * Math.cos(toe) + inZ * Math.sin(toe);
    const l = Math.hypot(fx, fz);
    fx /= l; fz /= l;
    // outer: which way along its width (the frame's R, src/furniture.js) is away from the track
    const outer = fz * -inX + -fx * -inZ > 0 ? 1 : -1;
    return { x, z, fx, fz, hw: (BOARD.w * k) / 2, hd: BOARD_HD, mount, outer, ground: { i, lat } };
  };
  const span = (toe, k = 1) => 2 * (((BOARD.w * k) / 2) * Math.cos(toe) + BOARD_HD * Math.sin(toe)); // how far it reaches across
  const boardFits = (c, walls, keep) => C.footprint(c.x, c.z, c.fx, c.fz, c.hw, c.hd, (x, z) => C.boardGap(x, z, walls)) >= keep &&
    boardFree(c.x, c.z, Math.hypot(c.hw, c.hd));
  /** Where a board at lap sample i on `side` stands: on the run-off if there's room, else on the barrier, else nowhere. */
  const boardAt = (i, side, k = 1) => {
    const L = side > 0;
    if ((L ? P.openL : P.openR)[i]) return null; // the barrier opens for the pit lane there
    const wall = L ? P.wallL[i] : P.wallR[i], tyre = L ? P.tyreL[i] : P.tyreR[i];
    const kerb = P.hwI[i] + KERB_WIDTH; // the kerb's outer edge (or where it would be)
    const face = wall - WALL_THICKNESS / 2; // the barrier's track face (the tyres' where there are some)
    const E = span(TOE, k);
    const room = face - WALL_KEEP - E - kerb; // the most its near edge can stand past the kerb
    if (room >= OFF_MIN) {
      const off = Math.min(OFF_MAX, Math.max(OFF_MIN, room / 3));
      for (const o of [off, off + 1, off - 0.6, off + 2]) {
        if (o < OFF_MIN || o > room) continue;
        const c = boardItem(i, side, side * (kerb + o + E / 2), TOE, 'runoff', k);
        if (boardFits(c, true, ROAD_KEEP)) return c;
      }
    }
    // on top of the barrier: its outer end over the concrete (behind the tyres where there are
    // some) or flush with its back, its inner end over the verge, short of the kerb
    const top = wall + tyre;
    // a barrier that steps back within the board's reach (a wall opening out for the pit entry, a run-off bay) leaves a nearer
    // barrier of the next section beside it: the board would then stand behind that one, not on its own (#232)
    const reach = Math.ceil(2.5 / P.ds);
    for (let k = -reach; k <= reach; k++) {
      const j = P.wrap(i + k);
      if (((L ? P.wallL : P.wallR)[j] + (L ? P.tyreL : P.tyreR)[j]) < top - WALL_STEP) return null;
    }
    for (const toe of WALL_TOES) {
      for (const out of [top, top + WALL_THICKNESS / 2]) {
        const e = span(toe, k);
        if (out - e < kerb + 0.05) continue;
        const c = boardItem(i, side, side * (out - e / 2), toe, 'wall', k);
        if (boardFits(c, false, 0.05)) return c;
      }
    }
    return null;
  };
  zones.forEach((z, n) => {
    const prev = zones[(n + zones.length - 1) % zones.length];
    const approach = zones.length > 1 ? (((z.corner - prev.low) % P.N) + P.N) % P.N * P.ds : P.length;
    z.boards = [];
    z.missed = [];
    for (const d of BOARD_DISTS) {
      if (z.vTop - z.vLow <= (FAR_BOARD[d] ?? 0) || d > approach - APPROACH_CLEAR) continue;
      // the outside of the approach first (where the cars are), the inside if there's no room;
      // a few metres off the mark rather than none (a footbridge's pier, a gap in the verge)
      let it = null;
      for (const side of [-z.turn, z.turn]) {
        for (const shift of NUDGE) {
          const i = P.wrap(z.corner - Math.round((d + shift) / P.ds));
          if (unusable(i)) continue;
          it = boardAt(i, side);
          if (it) break;
        }
        if (it) break;
      }
      if (!it) { z.missed.push(d); continue; }
      boardSpots.push([it.x, it.z, Math.hypot(it.hw, it.hd)]);
      boards.push({ kind: 'board', face: String(d), d, ...it });
      z.boards.push(d);
    }
  });

  // turn boards: each named corner's number and name on the outside of it, at the apex or a
  // little way on towards the exit, placed like a braking board (after them, so those stay
  // where they were) and breaking the same way
  const turns = [];
  const corners = P.def.corners ?? [];
  corners.forEach((c, n) => {
    const i0 = P.anchorIndex(c.name);
    if (i0 < 0) return;
    const label = turnLabel(c.name);
    let k = 0;
    for (let d = -Math.round(40 / P.ds); d <= Math.round(40 / P.ds); d++) k += P.curvature[P.wrap(i0 + d)];
    const side = k > 0 ? -1 : 1; // the outside: right of a left-hander
    for (const shift of TURN_SHIFTS) {
      const i = P.wrap(i0 + Math.round(shift / P.ds));
      if (unusable(i)) continue;
      const it = boardAt(i, side);
      if (!it) continue;
      boardSpots.push([it.x, it.z, Math.hypot(it.hw, it.hd)]);
      boards.push({ kind: 'board', face: `turn${turns.length}`, turn: turns.length, ...it });
      turns.push({ ...label, corner: c.name });
      break;
    }
  });
  // pit-entry warning boards: "PIT 300 / 200 / 100 m" before the lane leaves the track, on the lane's side, placed
  // and breaking like a braking board (after the others, so those stay where they were)
  if (P.pit) {
    const entryI = Math.round(P.pit.entryS / P.ds);
    for (const d of PIT_WARN_DISTS) {
      let it = null;
      for (const shift of NUDGE) {
        const i = P.wrap(entryI - Math.round((d + shift) / P.ds));
        if (unusable(i)) continue;
        it = boardAt(i, P.pit.side);
        if (it) break;
      }
      if (!it) continue;
      boardSpots.push([it.x, it.z, Math.hypot(it.hw, it.hd)]);
      boards.push({ kind: 'board', face: `pitW${d}`, pitWarn: d, ...it });
    }
  }
  boards.forEach((b, k) => { b.id = k; });

  // pit-lane signs: the entry board on the track before the lane leaves it, the speed limit
  // and its end where the limit lines are, and the exit sign where the lane rejoins
  const signs = [];
  const pit = P.pit;
  if (pit) {
    const entryI = Math.round(pit.entryS / P.ds);
    for (let back = 80; back <= 240; back += 10) {
      const i = P.wrap(entryI - Math.round(back / P.ds));
      if (unusable(i)) continue;
      let it = null;
      for (const sb of SETBACK) {
        const c = atLap(i, pit.side, sb, BOARD.w / 2, BOARD.depth / 2 + 0.05, true);
        if (fits(c)) { it = c; break; }
      }
      if (it) { signs.push(keep({ kind: 'sign', face: pit.side > 0 ? 'pitInL' : 'pitInR', ...it })); break; }
    }
    // on the lane: beyond its outer wall, facing the cars in it
    // (from `s`, 5 m at a time: on down the lane, then back up it)
    const onLane = (s, face, hw) => {
      for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8, -1, -2, -3, -4, -5, -6]) {
        const j = Math.round(Math.min(pit.length, Math.max(0, s + k * 5)) / pit.ds);
        if (pit.inGarage(j)) continue;
        for (const sb of [0.6, 0.08]) {
          const hd = BOARD.depth / 2 + 0.05;
          const lat = pit.outer * (pit.outerHw(j) + PIT.wallClear + WALL_THICKNESS + sb + hw);
          const x = pit.px[j] + pit.leftX(j) * lat, z = pit.pz[j] + pit.leftZ(j) * lat;
          const inX = -pit.leftX(j) * pit.outer, inZ = -pit.leftZ(j) * pit.outer;
          let fx = -pit.tx[j] * Math.cos(TOE) + inX * Math.sin(TOE), fz = -pit.tz[j] * Math.cos(TOE) + inZ * Math.sin(TOE);
          const l = Math.hypot(fx, fz);
          fx /= l; fz /= l;
          const c = { x, z, fx, fz, hw, hd, ground: { j, lat } };
          if (fits(c)) return keep({ kind: 'sign', face, ...c });
        }
      }
      return null;
    };
    const SQUARE = BOARD.h / 2; // the round signs sit on a square panel as tall as a board
    for (const it of [
      onLane(pit.limitStart, 'limit', SQUARE),
      onLane(pit.limitEnd, 'limitEnd', SQUARE),
      onLane(pit.limitEnd + 15, 'pitExit', BOARD.w / 2),
    ]) if (it) signs.push(it);
  }

  // marshal posts: every postEvery metres, the outside of the coming bend first, set back on
  // the verge (never against the wall: a marshal needs room), moved up to 40 m along to find room
  const posts = [];
  if (postEvery > 0) {
    const step = Math.round(postEvery / P.ds);
    for (let i0 = Math.round(postEvery / 2 / P.ds); i0 < P.N - step / 2; i0 += step) {
      let it = null;
      for (const shift of [0, 10, -10, 20, -20, 40, -40]) {
        const i = P.wrap(i0 + Math.round(shift / P.ds));
        if (unusable(i)) continue;
        let k = 0;
        for (let d = 0; d < Math.round(80 / P.ds); d++) k += P.curvature[P.wrap(i + d)];
        for (const side of [k >= 0 ? -1 : 1, k >= 0 ? 1 : -1]) {
          for (const back of [0.6, 1.6]) {
            const c = atLap(i, side, back, POST.along / 2, POST.deep / 2, false);
            if (fits(c)) { it = c; break; }
          }
          if (it) break;
        }
        if (it) break;
      }
      if (it) posts.push(keep({ kind: 'post', n: posts.length + 1, ...it }));
    }
  }
  // first aid beside the posts: an extinguisher post a few metres along from each, a medical point at every
  // MEDICAL_EVERY'th, on the post's side, beyond the barrier like the post
  const aids = [];
  posts.forEach((post, k) => {
    const i0 = post.ground.i, side = Math.sign(post.ground.lat);
    const tryAid = (kind, hw, hd, shifts) => {
      for (const shift of shifts) {
        const i = P.wrap(i0 + Math.round(shift / P.ds));
        if (unusable(i)) continue;
        for (const back of [0.6, 1.6]) {
          const c = atLap(i, side, back, hw, hd, false);
          if (fits(c)) { aids.push(keep({ kind, n: post.n, ...c })); return; }
        }
      }
    };
    tryAid('extinguisher', EXTINGUISHER.along / 2, EXTINGUISHER.deep / 2, [4, -4, 6, -6, 9]);
    if (k % MEDICAL_EVERY === 1) tryAid('medical', MEDICAL.along / 2, MEDICAL.deep / 2, [8, -8, 12, -12, 16]);
  });
  // sector and timing-line markers: boards like the braking boards (beside the track, on the run-off or on top of the barrier, never
  // on the road or kerb: boardAt), on the pit wall's side first, facing the cars; after everything else, so nothing placed before
  // moves. Unlike the braking boards they are not physical (not in `boards`: nothing breaks them).
  const markers = [];
  {
    const [b1, b2] = sectorBounds(P.def?.id, P.length);
    const first = P.pit ? P.pit.side : 1;
    for (const [face, at] of [['timing', 0], ['sector1', b1], ['sector2', b2]]) {
      let it = null;
      // the biggest that fits within the shifts, down to a braking board's size
      for (const k of MARKER.ks) {
        for (const shift of MARKER_SHIFTS) {
          const i = P.wrap(Math.round((at + shift) / P.ds));
          if (unusable(i)) continue;
          for (const side of [first, -first]) {
            it = boardAt(i, side, k);
            if (it) { it = { ...it, shift, h: BOARD.h * k, bottom: k > 1 ? MARKER.bottom : undefined }; break; }
          }
          if (it) break;
        }
        if (it) break;
      }
      if (it) {
        boardSpots.push([it.x, it.z, Math.hypot(it.hw, it.hd)]);
        markers.push({ kind: 'sign', marker: true, face, at, ...it });
      }
    }
  }
  return { zones, boards, signs, posts, aids, turns, markers };
}
