// AI opponents: computer-driven cars that race the player on the same physics.
//
// - racingLine(): a minimum-curvature line inside the track edges (iterative smoothing of
//   a lateral offset per centreline sample) and the speed profile along it (corner speed
//   from the tyre grip summary in PARAMS, then braking zones worked backwards).
// - AIDriver: steers at a point ahead on that line (pure pursuit), holds the profile speed
//   scaled by its own pace, and reacts to traffic: it follows a slower car, pulls out to
//   pass it on the side with more room, and keeps clear of a car alongside.
// - collideCars(): car-to-car contact, every pair of cars once per physics step. A cheap
//   test first (within two car lengths, not one on a bridge above the other, hulls
//   overlapping), then every part box of one car against every part box of the other
//   (carShape.js: 2.5D boxes, so a nose can pass under a rear wing and meet the gearbox).
//   Solid parts (body, gearbox, nose, wheels) push the cars apart along their deepest
//   overlap and exchange the closing speed (equal masses; a bounce, CONTACT.e, only above
//   a walking pace; some side friction), turning them about the middle of the contacts.
//   Wings give way: a small capped shove until crushed past CONTACT.fragileCrush, then
//   driven in faster than wingSnap they snap off, slower they bend and the structure behind
//   them takes the push. A front tyre running into the back of another car's rear tyre
//   rides up it and launches the car (LAUNCH, CarPhysics.launch: in the air until it lands,
//   physics.js). If damage is on, each part that touched takes damage from the closing speed
//   at its own contact (CarDamage.hitPart: a hard hit on a tyre punctures it or tears the
//   wheel off). CONTACTS counts touches, hard contacts (> 5 m/s) and launches.
// - Damage: a car with a puncture slows to nurse it round and pits for new tyres; a car
//   wrecked (CarDamage.undrivable: broken suspension, a lost wheel, a dead engine) is put
//   back on the line repaired, or, without resets, pulls over and retires (and if it stops
//   in the way, marshals lift it off: MARSHAL). The others find a way round a stopped car
//   (squeezePlan).
// - STYLES: every AI driver races in a style (aggressive, balanced, smooth or rookie): how
//   late it brakes, how fast it takes corners, the gaps it leaves, how keen it is to pass,
//   how often it makes a mistake and how it looks after its tyres. Each starts on its own
//   tyre compound and drives to the grip it has (softs quick early, fading as they wear).
// - Pit stops: each AI driver watches its tyres. Once they won't last to the flag and
//   won't last another lap, it picks the compound for the rest of the race, pulls into
//   the pit lane, stops in its team's box for a new set (its crew does the stop) and
//   rejoins. A badly damaged front wing or a puncture brings it in too.
// - Race: the whole field (player + AI): grid, progress along the lap, positions, laps and
//   the chequered flag.
import { racerOf } from './drivers.js';
import { CarPhysics, PARAMS, BRAKE_FIT, raceFuel } from './physics.js';
import { TYRE, COMPOUNDS, COMPOUND_LIST, tempGrip, wearGrip } from './tyres.js';
import { PIT, KERB_WIDTH, angleDiff } from './trackPath.js';
import { PitStop } from './pitStop.js';
import { AI_PACE } from './tracks/aipace.js';
import { AI_PACE_MC } from './tracks/aipaceMc.js';
import { LEARN_TEMP } from './tracks/learnTemp.js';
import { minCurvatureLine } from './lineSolve.js';
import { BOXES, HULL, GT_SHAPE, carBoxes, carHull, boxOverlap, boxGone } from './carShape.js';
import { roadCarLine } from './safetyCar.js';
import { DAMAGE, probe } from './damage.js';
import { Flags, SC, YELLOW } from './flags.js';
import { SectorBoard, SectorClock, sectorBounds } from './sectors.js';

const LINE_MARGIN = 1.5; // m between the racing line and the edge of the asphalt (car half width + a bit)
const WALL_MARGIN = 2.2; // m between the racing line and a wall face
const CROWD_BLEND = 0.6, CROWD_ALONG = 6, CROWD_SIDE = 4; // s, m, m: see AIDriver.crowd
// a car alongside is judged where it will be PREDICT s from now as well as where it is (#287): its sideways speed
const PREDICT = 0.5;
const PREDICT_YAW = 0.5; // rad/s: a car yawing faster than this is sliding, not driving its line
// conceding a corner (#287, #280): squeezed against the edge by a car alongside that is ahead or level, the outside car lifts to this
// much (m/s) under its speed and tucks in behind; squeezed = the gap it asks for would put us more than 1 m past the road's edge ahead (the road runs out); the outside car lifts only then, and only when the other is clearly ahead (its nose half a car past our front axle)
const CONCEDE = { slower: 3, edge: -1, level: 2.5 };
const NARROW_REF = 14; // m: racing cars take corners on a road narrower than this (or the track's default width) slower, see narrow
const RETIRE_TRIES = 6; // no-resets mode: recoveries that fail in a row before a car retires
const REC_CLOSE = 3; // no-resets mode: m a forward move must close on the road to count as going, when it can only crawl (gravel)
const REC_CRAWL_T = 12; // s a forward move that keeps closing on the road may last (4 s otherwise)
const REC_SWING = 0.8; // rad a forward move off the road must swing the nose towards the road's way to count as going
const REC_BACK = 3; // m a recovering car backs off (from a wall, a car) before it drives away
const STAMP = 20, STAMP_OFFSET = 400; // timing loops every 20 m, from 400 m behind the line
/**
 * Marshals (no-resets mode): a retired car stopped where it's in the way (on the asphalt or
 * its kerbs, within `reach` m of the edge, or in the pit lane) is craned away. After `wait`
 * s standing there it stops colliding (a ghost: nobody steers round it or hits it any more),
 * rises `height` m over `lift` s and is gone. It stays in the standings as retired (OUT).
 * A car that stopped further out, clear of the track, is left where it is.
 */
export const MARSHAL = { wait: 2, lift: 2, height: 6, reach: 2.5 };
const MASS = PARAMS.mass, INERTIA = PARAMS.yawInertia;

/**
 * Squeezing past stopped cars (a wreck, a car the marshals haven't reached, one getting
 * itself going): the AI finds the widest gap beside them, between the walls (or a little
 * past the kerbs where there's no wall), and creeps through it rather than driving into the
 * back of them. A car counts as stopped going backwards, or forwards slower than still m/s
 * (a car getting itself going shuffles back and forth), or slower than crawl m/s and turned
 * more than askew rad from the track's heading (its width across the road isn't a car's
 * width any more, which ordinary traffic assumes); but not in the first `start` s of the race
 * (the grid pulling away); stillFor: s a car in the pit lane's mouth must have stood there
 * before a pit-bound car calls its stop off (Race keeps the time); range: m ahead it plans for;
 * cluster: m along the track that stopped cars count as one blockage; edge: m it keeps from
 * a wall face; open: m past the kerbs it uses where there's no wall; margin: m of clearance
 * beside its own width; v0 / perM: its speed through the gap, m/s, and the extra per m of
 * room to spare; wait: s it waits, stopped, behind a blockage with no gap before trying its
 * own way out (recover).
 */
const GIVE_ROOM = 0.5; // m: a car giving a place back keeps this far inside the line's limits
const GIVE_SWAP = 1.5; // m: ... and changes to the line's other side once the line is this far past it (see driveNormal)
const SQUEEZE = { still: 3, askew: 0.5, crawl: 8, start: 8, stillFor: 1, range: 160, cluster: 9, edge: 0.35, open: 1.5, margin: 0.5, v0: 4, perM: 7, wait: 20, sticky: { apart: 1.5, cost: 3 }, walled: 0.8 };
const HALF_W = Math.max(HULL.y1, -HULL.y0); // the car's half width (m)

/**
 * Where a car (its HULL) is across the track at sample i: { lo, hi } lateral (m), and
 * { back, front }: m along the track from its centre.
 */
function extentOn(P, i, op, out = {}) {
  const lx = P.leftX(i), lz = P.leftZ(i), h = P.heading[i];
  const tx = Math.sin(h), tz = Math.cos(h);
  const fx = Math.sin(op.yaw), fz = Math.cos(op.yaw), cx = Math.cos(op.yaw), cz = -Math.sin(op.yaw);
  out.lo = out.back = Infinity;
  out.hi = out.front = -Infinity;
  for (const x of [HULL.x0, HULL.x1]) {
    for (const y of [HULL.y0, HULL.y1]) {
      const wx = fx * x + cx * y, wz = fz * x + cz * y;
      const a = wx * lx + wz * lz, b = wx * tx + wz * tz;
      out.lo = Math.min(out.lo, a); out.hi = Math.max(out.hi, a);
      out.back = Math.min(out.back, b); out.front = Math.max(out.front, b);
    }
  }
  out.lo += op.lateral; out.hi += op.lateral;
  return out;
}

/** Minimum-curvature racing line and its speed profile for a TrackPath. */
export const AI_SEG = 20; // m: the learned speed profile (scripts/ai-learn.mjs) scales corner speeds per segment of this length

/**
 * `learned`: { brake, seg: [scale per AI_SEG m], edges?: [where each segment starts, true m] } from src/tracks/aipace.js (made by
 * scripts/ai-learn.mjs; brake = the share of the physics' full-pedal deceleration the plan uses; seg per AI_SEG true metres, or per `edges` segment); by default the track's own entry, or the plain estimate.
 */
/**
 * The racing line (#206): `minCurv` builds it as the minimum-curvature line (src/lineSolve.js) rather than by smoothing, with the
 * profiles learned on that line (src/tracks/aipaceMc.js). On by default; `?line=old` (or OLDLINE=1 in the scripts) is the old
 * smoothed line and its profiles (src/tracks/aipace.js), kept for one release.
 */
export const LINE = { minCurv: !/[?&]line=old\b/.test(globalThis.location?.search ?? '') && !globalThis.process?.env?.OLDLINE };

export function racingLine(P, { gripUse = 1.15, learned = (LINE.minCurv ? AI_PACE_MC : AI_PACE)[P.def?.id] } = {}) {
  const N = P.N;
  const lat = new Float64Array(N);
  const lo = new Float64Array(N), hi = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    // inside the asphalt, and clear of walls that squeeze into it (street circuits)
    hi[i] = Math.max(0, Math.min(P.hwI[i] - LINE_MARGIN, P.wallL[i] - WALL_MARGIN)); // left (+)
    lo[i] = -Math.max(0, Math.min(P.hwI[i] - LINE_MARGIN, P.wallR[i] - WALL_MARGIN));
  }
  // the walls' limits, smoothed a little so they don't twitch the line
  const minAround = (arr, w) => Float64Array.from(arr, (_, i) => {
    let m = Infinity;
    for (let k = -w; k <= w; k++) m = Math.min(m, Math.abs(arr[P.wrap(i + k)]));
    return m;
  });
  const win = Math.max(1, Math.round(6 / P.ds));
  const hiS = minAround(hi, win), loS = minAround(lo, win);
  for (let i = 0; i < N; i++) { hi[i] = hiS[i]; lo[i] = -loS[i]; }
  // smoothing over a span of ~12 m, many passes: converges towards the line of least curvature
  const k = Math.max(1, Math.round(12 / P.ds));
  const lx = (i) => P.leftX(i), lz = (i) => P.leftZ(i);
  const qx = (i) => P.px[i] + lx(i) * lat[i], qz = (i) => P.pz[i] + lz(i) * lat[i];
  if (LINE.minCurv) lat.set(minCurvatureLine(P, hi, lo)); else
  for (let it = 0; it < 600; it++) {
    for (let i = 0; i < N; i++) {
      const a = P.wrap(i - k), b = P.wrap(i + k);
      const mx = (qx(a) + qx(b)) / 2, mz = (qz(a) + qz(b)) / 2;
      const want = (mx - P.px[i]) * lx(i) + (mz - P.pz[i]) * lz(i);
      lat[i] = Math.min(hi[i], Math.max(lo[i], lat[i] + (want - lat[i]) * 0.6));
    }
  }
  // curvature of the line and the length of each step along it
  const X = new Float64Array(N), Z = new Float64Array(N), seg = new Float64Array(N), head = new Float64Array(N);
  for (let i = 0; i < N; i++) { X[i] = qx(i); Z[i] = qz(i); }
  for (let i = 0; i < N; i++) {
    const j = P.wrap(i + 1);
    seg[i] = Math.hypot(X[j] - X[i], Z[j] - Z[i]) || P.ds;
    head[i] = Math.atan2(X[j] - X[i], Z[j] - Z[i]);
  }
  // corner speed from the tyre grip summary (cold tyres, so on the safe side) and crests;
  // the learned per-segment scales go on top of this
  const g = (v) => PARAMS.baseGrip + PARAMS.downforceGrip * v * v;
  const vc = new Float64Array(N), vcap = new Float64Array(N), curv = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = P.wrap(i - 3), c = P.wrap(i + 3);
    let span = 0;
    for (let m = -3; m < 3; m++) span += seg[P.wrap(i + m)];
    const dh = Math.atan2(Math.sin(head[c] - head[a]), Math.cos(head[c] - head[a]));
    const kk = Math.max(Math.abs(dh) / span, 1e-5);
    curv[i] = kk;
    let v = 10;
    for (let n = 0; n < 25; n++) v = Math.sqrt((g(v) * gripUse) / kk);
    vc[i] = v;
    // crests unload the car: keep v²·κ well under g there
    const crest = -P.vcurv[i];
    vcap[i] = Math.min(95, crest > 0 ? Math.sqrt((9.81 * 0.7) / crest) : 95);
  }
  // a narrow road leaves less room for a slide: racing cars (not the lone learner, whose profile is
  // fitted to a clean lap) take its corners slower, by how much narrower it is than the track's
  // default width or NARROW_REF, whichever is wider. The room a slide needs is in metres, so a
  // track whose default is its narrowest stretch (Bahrain: 11 m) still gets a margin there.
  // Only a track with its own widths (P.widthKnots) has any.
  const NP = 0.45; // exponent: a road 0.6 times the default width takes corners 0.79 times as fast (measured: Nordschleife)
  const refHw = Math.max(P.width, NARROW_REF) / 2;
  const narrow = P.widthKnots ? Float64Array.from(P.hwI, (h) => Math.min(1, (h / refHw) ** NP)) : null;
  // in clear air (no car close ahead or alongside, see AIDriver.crowd) only the track's own default width is the
  // reference: the margin is for a pack, where a slide has a neighbour to hit (#242)
  const narrowClear = narrow ? Float64Array.from(P.hwI, (h) => Math.min(1, (h / (P.width / 2)) ** NP)) : null;
  // The learned segments: AI_SEG true metres each, or where the entry has `edges` (true metres from the line
  // where each segment starts, in order: the profile of a track converted from the old uneven sampling's
  // lap metres, whose 20 m segments are not 20 true metres long) those.
  const edges = learned?.edges ?? null;
  const K = edges ? edges.length : Math.ceil(P.length / AI_SEG);
  const segIdx = new Int32Array(N);
  for (let i = 0, k = 0; i < N; i++) {
    if (edges) { while (k + 1 < K && edges[k + 1] <= i * P.ds + 0.01) k++; segIdx[i] = k; } else segIdx[i] = Math.min(K - 1, Math.floor((i * P.ds) / AI_SEG));
  }
  const segOf = (i) => segIdx[i];
  const vlim = new Float64Array(N);
  /**
   * (Re)build the speed profile: corner speeds × scale[segment], then braking zones worked
   * backwards. The braking uses the grip there is at each speed (downforce: about three
   * times as much at 300 km/h as at walking pace), planned at the share `brake` of what the physics' full pedal does (BRAKE_FIT).
   */
  const variants = new Map(); // per-style / per-grip copies of the profile (see variant)
  let current = null; // the scales and braking the profile was last built with
  function profile(scale = null, brake = 0.6, out = null, corner = 1, clear = false) {
    if (!out) {
      // the copies follow a rebuilt profile (scripts/ai-learn.mjs tries out new scales)
      variants.clear();
      current = { scale, brake };
    }
    const v = out ?? vlim;
    for (let i = 0; i < N; i++) v[i] = Math.min(vcap[i], vc[i] * corner * (out && narrow ? (clear ? narrowClear : narrow)[i] : 1) * (scale ? scale[segOf(i)] : 1));
    // the slowest point of a corner governs the few metres around it (hairpin apexes are
    // sharper than a few samples can measure)
    const w = Math.max(1, Math.round(8 / P.ds));
    const src = Float64Array.from(v);
    for (let i = 0; i < N; i++) {
      let m = src[i];
      for (let k = -w; k <= w; k++) m = Math.min(m, src[P.wrap(i + k)]);
      v[i] = m;
    }
    const decel = (v) => brake * (BRAKE_FIT.a0 + BRAKE_FIT.a2 * v * v);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        const j = P.wrap(i + 1);
        v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * decel(v[j]) * seg[i]));
      }
    }
  }
  profile(learned?.seg, learned?.brake ?? 0.6);
  const at = (arr, s) => {
    const f = (((s % P.length) + P.length) % P.length) / P.ds;
    const i = Math.floor(f) % N;
    return arr[i];
  };
  const vAtIn = (arr, s) => {
    const f = (((s % P.length) + P.length) % P.length) / P.ds;
    const i = Math.floor(f) % N, j = P.wrap(i + 1), t = f - Math.floor(f);
    return arr[i] + (arr[j] - arr[i]) * t;
  };
  const line = {
    lat,
    vlim,
    /** The deceleration (m/s^2) the profile's braking zones are planned with at speed v (variants: their own). */
    decel: (v) => current.brake * (BRAKE_FIT.a0 + BRAKE_FIT.a2 * v * v),
    segments: K,
    segOf,
    profile,
    /**
     * The same line with its own speed profile for a driving style: corner speeds × corner,
     * braking × brake (a late braker's > 1). Shared by every driver with the same numbers.
     */
    variant(corner = 1, brake = 1) {
      const key = `${corner}|${brake}`;
      if (!variants.has(key)) {
        if (variants.size > 300) variants.clear(); // the chaos slider makes many; rebuilt as needed
        const arr = new Float64Array(N);
        profile(current.scale, current.brake * brake, arr, corner);
        const b = current.brake * brake;
        let vAtClear = null; // the same profile without the narrow-road margin (clear air); null where there is none
        if (narrow) {
          const clr = new Float64Array(N);
          profile(current.scale, current.brake * brake, clr, corner, true);
          vAtClear = (s) => vAtIn(clr, s);
        }
        variants.set(key, { ...line, vlim: arr, vAt: (s) => vAtIn(arr, s), vAtClear, decel: (v) => b * (BRAKE_FIT.a0 + BRAKE_FIT.a2 * v * v) });
      }
      return variants.get(key);
    },
    /** Room for a car at s: { left, right } lateral limits (right is negative). */
    limits: (s) => ({ left: at(hi, s) + 0.3, right: at(lo, s) - 0.3 }),
    /** |curvature| of the line at s (1/m), the tightest within `ahead` metres. */
    curvAt(s, ahead = 0) {
      let m = 0;
      for (let d = 0; d <= ahead; d += P.ds * 2) m = Math.max(m, at(curv, s + d));
      return m;
    },
    latAt(s) {
      const f = (((s % P.length) + P.length) % P.length) / P.ds;
      const i = Math.floor(f) % N, j = P.wrap(i + 1), t = f - Math.floor(f);
      return lat[i] + (lat[j] - lat[i]) * t;
    },
    vAt(s) {
      return vAtIn(vlim, s);
    },
  };
  return line;
}

/** Signed distance from s0 to s1 along the lap, in (-L/2, L/2]. */
function lapDelta(s1, s0, L) {
  let d = s1 - s0;
  if (d > L / 2) d -= L;
  if (d <= -L / 2) d += L;
  return d;
}

/**
 * Driving styles. corner / brake: corner speeds and braking on the speed profile (a late
 * braker's brake > 1: it brakes harder, so later); gap: following distance; room: extra
 * (or less) side clearance, m; pass: how much quicker it must be closing (m/s) before it
 * goes for a pass; mistakes: corners got wrong per km, and snap: the share of those that
 * are a snap of oversteer on the way out rather than running wide (see drive), and catch: how many of the snaps the driver
 * catches (see SNAP); late: how
 * close it leaves an emergency stop; tyreCare: how much of its tyres' wear it allows for (1:
 * all of it; less: it keeps pushing on worn tyres and slides); wobble: pace variation;
 * tyres: chances of starting on soft / medium / hard; pitWear: tyre wear it pits at, and
 * endWear: how worn it will let them get when that gets it to the flag without a stop.
 */
export const STYLES = {
  aggressive: { name: 'Aggressive', corner: 1.015, brake: 1.1, gap: 0.65, room: -0.25, pass: 0.6, mistakes: 0.3, snap: 0.4, catch: 0.55, tyreCare: 0.4, wobble: 1.2, late: 0.85, tyres: [0.55, 0.4, 0.05], pitWear: 0.8, endWear: 0.92 },
  balanced: { name: 'Balanced', corner: 1, brake: 1, gap: 1, room: 0, pass: 1.5, mistakes: 0.07, snap: 0.25, catch: 0.7, tyreCare: 0.8, wobble: 1, late: 1, tyres: [0.3, 0.55, 0.15], pitWear: 0.72, endWear: 0.82 },
  smooth: { name: 'Smooth', corner: 0.99, brake: 0.95, gap: 1.3, room: 0.3, pass: 2.5, mistakes: 0.02, snap: 0.2, catch: 0.85, tyreCare: 1, wobble: 0.6, late: 1.1, tyres: [0.15, 0.55, 0.3], pitWear: 0.66, endWear: 0.76 },
  rookie: { name: 'Rookie', corner: 1.005, brake: 1.06, gap: 0.85, room: 0, pass: 1, mistakes: 0.45, snap: 0.5, catch: 0.45, tyreCare: 0.5, wobble: 2.5, late: 0.95, tyres: [0.4, 0.5, 0.1], pitWear: 0.76, endWear: 0.9 },
};
const TYRE_CARE_FROM = 0.6; // tyre wear from which every driver allows for the wear in full (see tyreGrip), by the cliff
// How far ahead of the car (m) the speed target is read: base + perSpeed * v. The pedal's lag is
// about 0.04 s (it goes from 0 to 95% in 0.07 s), so SHORT_LOOK has the car look ahead by that: the
// target ramp into a corner is followed where it is. LONG_LOOK (3 m + 0.08 s: 9.6 m ahead at 300 km/h)
// had the car braking 6-10 m early all through every zone (#135, scripts/brake-check.mjs). Normal, Hard and
// Expert read short (LEVELS.look); Easy stays long because its hits rose with the short read (main 382, short 521,
// 6 tracks x 4 seeds; #143 c: no braking margin tried made it as clean). The long read had been the margin that
// kept Hard and Expert off the walls (their plan's ramp asks for more than the car can brake); they now have
// it explicitly, LEVELS.brake: the share of the plan's braking they use (Hard 0.8, Expert 0.85).
export const SHORT_LOOK = { base: 1.5, perSpeed: 0.04 };
export const LONG_LOOK = { base: 3, perSpeed: 0.08 };
export const TIGHT_LOOK = { k: 1.2, base: 2, perSpeed: 0.3, vmax: 15 }; // m: the steering aim point's cap in a tight corner (see drive)
const LOCK_LIFT = { steer: 0.5, slide: 0.9, off: 2, brake: 0.3 }; // full lock, front slide and metres off the line past which the throttle is lifted, and the most brake then (see drive)
const COLD_CAUTION = 0.2; // grip the AI gives up on a fresh set still short of its window (see tyreGrip)
const COLD_TIME = 75, COLD_BELOW = 20; // TYRETEMP's out-lap caution: s after a stop in which it fades out, and C under the compound's window centre at which it starts (its span is COLD_SPAN)
const COLD_FROM = 85, COLD_SPAN = 13; // tread (C) below which the caution starts, and how far under it reaches in full
/**
 * The AI's grip allowance for the tread temperature is taken against the temperature the profile was learned at (LEARN_TEMP: the
 * learner car's coldest wheel per 100 m, src/tracks/learnTemp.js, written by ai-learn), not against a medium that is always at its best:
 * race cars run cooler than the lone learner on the first lap, in traffic and after a stop, and the profile's corner speeds assume
 * its warmer grip. On; `?tyretemp=0` (TYRETEMP=0 in the scripts) is the old allowance, as is a circuit with no table. `cap`
 * (TYRETEMP_CAP=1): a tread hotter than the learner's gives no extra speed. `caution`: the pit-set cold caution (a set fitted at a stop,
 * still short of its window) is kept on top of the temperature term, as its crashes at Miami and COTA were fewer with it;
 * `?tyretempcaution=0` (TYRETEMP_CAUTION=0) drops it; TYRETEMP_CAUTION=0.5 halves it. It fades out over the first lap after the stop (COLD_TIME).
 */
const tt = (k) => globalThis.process?.env?.[k];
export const TYRE_TEMP = { on: !(tt('TYRETEMP') === '0' || /[?&]tyretemp=0\b/.test(globalThis.location?.search ?? '')), cap: !!tt('TYRETEMP_CAP'), caution: tt('TYRETEMP_CAUTION') !== undefined ? +tt('TYRETEMP_CAUTION') : /[?&]tyretempcaution=0\b/.test(globalThis.location?.search ?? '') ? 0 : 1 };
// The speed the tyres allow for the path the driver is asking for (#476). The profile is for the racing line; in company the offsets and the
// swings between overtaking and defending ask for a path that turns harder (up to 5x the line's curvature at COTA s1040-1090 on
// a cold tread, the fronts past the limit and the car off the road). The curvature asked of the steering (pure pursuit to the aim point,
// 2 sin(err) / distance, smoothed over tau s) is held to the line's at most by slowing the profile speed by sqrt(line / asked), down to
// floor of it. Only a car whose fronts are holding (a car already sliding keeps the lift/brake it has); opt-out ?pathcap=0 / PATHCAP=0.
export const PATH_CAP = { on: !(tt('PATHCAP') === '0' || /[?&]pathcap=0\b/.test(globalThis.location?.search ?? '')), tau: 0.25, margin: tt('PATHCAP_MARGIN') !== undefined ? +tt('PATHCAP_MARGIN') : 2, floor: tt('PATHCAP_FLOOR') !== undefined ? +tt('PATHCAP_FLOOR') : 0.75, slide: 1, crowd: tt('PATHCAP_CROWD') !== '0' };
// The side a car takes to pass another is kept until it is past (#476): it was picked again every frame from the room either side of the blocker, and
// swung the path across the road as that changed (and the blocker, through the COTA esses, with it). Given up when the room that side drops below 3 m.
// Opt-out ?passhold=0 / PASSHOLD=0.
export const PASS_HOLD = { on: !(tt('PASSHOLD') === '0' || /[?&]passhold=0\b/.test(globalThis.location?.search ?? '')), room: 3, gone: 1 };
const SOFT_USE = 0.4; // share of a grippier compound's extra grip the AI drives to (see tyreGrip)
// a field's mix of styles, dealt in a shuffled order
/**
 * The teams of the AI cars: the other teams first (the first `opponents` of them, as ever), then, for a bigger field, a
 * second car from every team in turn, the player's own team included (a teammate of the player). Up to 10 AI cars this
 * is what Race always built, and the grid order too; Race lines a bigger field up in pace order (a team's second car
 * behind its lead).
 */
export function fieldTeams(teams, playerTeam, opponents, pick = 'first', seed = 1) {
  const others = teams.filter((t) => t.id !== playerTeam.id);
  const out = opponents >= others.length ? others.slice() : pickTeams(others, opponents, pick, seed);
  for (let i = 0; out.length < opponents && teams.length; i++) out.push(teams[i % teams.length]);
  return out;
}
/**
 * `k` of the other teams (k < their number), in their own order: 'first' the first k (the front of the field: what
 * `?ai=n` always took), 'spread' evenly through the whole list (front, middle and back), 'random' any k (from `seed`).
 */
function pickTeams(others, k, pick, seed) {
  const n = others.length;
  let idx;
  if (pick === 'spread') idx = Array.from({ length: k }, (_, i) => (k === 1 ? Math.floor(n / 2) : Math.round((i * (n - 1)) / (k - 1))));
  else if (pick === 'random') {
    const rand = mulberry32((seed ^ 0x2545f491) >>> 0), all = others.map((_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    idx = all.slice(0, k).sort((a, b) => a - b);
  } else idx = Array.from({ length: k }, (_, i) => i);
  return idx.map((i) => others[i]);
}
// Up to 10 cars the first ten (3 aggressive, 4 balanced, 2 smooth, 1 rookie), as ever; a bigger field deals from the rest
// as well (#152), so 21 AI cars are 5 aggressive, 8 balanced, 6 smooth and 2 rookies rather than the ten dealt round again
// (7 aggressive): a crowd with a quarter of its drivers aggressive, not a third, and the rookies at a tenth still
export const STYLE_DECK = ['aggressive', 'balanced', 'smooth', 'aggressive', 'balanced', 'rookie', 'balanced', 'smooth', 'aggressive', 'balanced',
  'smooth', 'balanced', 'aggressive', 'smooth', 'balanced', 'rookie', 'smooth', 'balanced', 'aggressive', 'smooth', 'balanced'];

/**
 * AI chaos (the Settings slider, 0..1): how far apart the drivers race. CHAOS_DEFAULT is the
 * styles exactly as above; lower narrows them to about 60% (tidier, fewer mistakes), higher
 * widens them up to 4.2x: late brakers brake later still, aggressive drivers leave less room
 * and close up more, mistakes come several times as often, and each driver gets a personal
 * twist on corner speed, braking and pace. The top end means crashes.
 */
export const CHAOS_DEFAULT = 0.4;
export function chaosSpread(c = CHAOS_DEFAULT) {
  if (c <= CHAOS_DEFAULT) return 0.6 + 0.4 * (c / CHAOS_DEFAULT);
  const t = (c - CHAOS_DEFAULT) / (1 - CHAOS_DEFAULT);
  return 1 + 2 * t + 1.2 * t ** 3; // steepest at the top: 4.2x at 100
}

/** A style with its differences from a middle-of-the-road driver scaled by spread v; quirk: this driver's own [-1, 1] x3. */
function spreadStyle(st, v, quirk = [0, 0, 0]) {
  const dev = (x, mid = 1) => mid + (x - mid) * v;
  const extra = Math.max(0, v - 1);
  return {
    ...st,
    corner: dev(st.corner) + quirk[0] * 0.012 * extra,
    brake: Math.max(0.7, dev(st.brake) + quirk[1] * 0.06 * extra),
    gap: Math.max(0.25, dev(st.gap)),
    room: st.room * v - 0.15 * extra,
    pass: st.pass / Math.max(1, v) ** 0.8,
    mistakes: st.mistakes * v ** 1.3,
    catch: Math.max(0.05, Math.min(1, 1 - (1 - st.catch) * v)), // a wilder field catches fewer
    late: Math.max(0.35, dev(st.late)),
    wobble: st.wobble * v,
  };
}

// --- driving states: normal / overtake / defend (see AIDriver.drive) ---
/**
 * Overtake (#154), per style: what a driver does differently while it is in the overtake state
 * behind a car it is catching. (Each is a knob to tune; the style scales how brave it is.)
 *  gap:    the following gap behind the car ahead as a share of the normal one (7 m + 0.15 s of
 *          speed, times the style's own gap). Without it the faster car sits ~30 m back, matches
 *          the leader's speed and never closes enough to go for a pass.
 *  commit: how close (m) it must be, with more speed in hand than the car ahead, before it picks
 *          a side and moves out for a pass (normally 20).
 *  margin: m/s it must want to go faster than the car ahead (its target, tow included, over that car's speed) to go for it (normally 2)
 *  pass:   share of the style's closing speed (st.pass) at which a catching car is a pass to make.
 * Not used for the player's car: the extra room around it (+3 m) and the normal rules stay.
 */
export const OVERTAKE = {
  aggressive: { gap: 0.5, commit: 34, margin: 0.4, pass: 0.5 },
  balanced: { gap: 0.65, commit: 28, margin: 0.8, pass: 0.7 },
  smooth: { gap: 0.8, commit: 24, margin: 1.5, pass: 0.9 },
  rookie: { gap: 0.65, commit: 28, margin: 0.8, pass: 0.7 },
};
/**
 * Pickier, not less racecraft: the higher levels attempt less often but make more of what they attempt. Per level: share
 * added to the style's following gap (a little less close), its commit distance times, and m/s added to the margin it
 * must want over the car ahead, and `enter`: the closing speed (m/s, counting what it wants) it needs for the overtake state at all
 * (rarer attempts); `off`: the state does nothing at this level (it is still scored). Normal (and Easy) are the style table as it stands.
 */
const knobCache = new Map();
/** The OVERTAKE knobs of a style at a level (the table and the level's pickiness together; cached, not rebuilt per step). */
function overtakeKnobs(style, level) {
  const key = `${style}|${level}`;
  let k = knobCache.get(key);
  if (!k) {
    const base = OVERTAKE[style] ?? OVERTAKE.balanced, lvl = OVERTAKE_LEVEL[level] ?? OVERTAKE_LEVEL.normal;
    if (lvl.off) k = null;
    else knobCache.set(key, (k = { gap: base.gap + lvl.gap, commit: base.commit * lvl.commit, margin: base.margin + lvl.margin, pass: base.pass }));
  }
  return k;
}
export const OVERTAKE_LEVEL = {
  easy: { off: true, gap: 0, commit: 1, margin: 0, enter: 0 }, // (not measured at Easy: off)
  normal: { gap: 0, commit: 1, margin: 0, enter: 0 },
  hard: { off: true, gap: 0, commit: 1, margin: 0, enter: 0 }, // off: scenarios 'contact (no pass)' 1% -> 3% (z 3.0) with round-2 values (+0.05 gap, x0.9 commit, +0.4 margin), races failed-with-contact +21%
  expert: { off: true, gap: 0, commit: 1, margin: 0, enter: 0 }, // off: two rounds (margin +0.8, then +1.8 with 1.5 m/s to enter) did not get Expert contact-flat (failed-with-contact +32% / +38%): it keeps the tow, the state is scored and does nothing
};
export const STATE = {
  look: 0.1, // s between scorings
  normal: 0.3, // utility of normal driving: overtake and defend need more than this (STATE.base + closing speed) to win
  stay: 0.15, // bonus on the score of the state it is in, so it doesn't flip with the gap
  base: 0.4, // utility of a car just closing, before its closing speed adds
  closing: 20, // m/s of closing that takes the utility from base to full
  want: 3, // m/s: how much faster than it is going it counts itself as wanting to go (held behind a car at its speed)
  gap: 1.5, // s: only a car within this (at this car's speed, or the other's) counts as ahead or behind
  range: 120, // m: nor one further than this
  width: 6, // m across: nor one further than this from its line
};

// --- pit lane ---
const PIT_DECIDE = 700; // m before the lane leaves the track: the driver decides whether to stop this lap
const PIT_STOP_DECEL = 3; // m/s² rolling into the box, so it stops on the marks
const PIT_TURN_IN = { maxAngle: 0.7, minSpeed: 6, maxGap: 9 }; // rad, m/s, m: past the turn-off and not on the lane, the stop is off if the lane is further round than this and further away (#257)
const SNAP = { slide: 1.5, delay: 0.12, hold: 0.6, settle: 1.2, gain: 3 }; // a snap's catch: the rear slide that starts the reaction, its delay (s), how long it lasts at least (s), the slide that keeps it up, the countersteer gain
const PIT_IN = 2.5; // m inside the track edge where the lane counts as having left the track
const PIT_ROOM = HULL.y1 + 0.5; // m: the car's aim in the lane stays this far inside its garage-side edge
const PIT_BRAKE_EARLY = 12; // m: the approach's braking is worked back from this far before the turn-off, so a car that brakes late or understeers on the kerb is slow enough to stay on the asphalt and off the gore where the lane's wall begins (Miami's entry, #279)
const PIT_MISS = 15; // m past where the lane should have taken the car (it never got onto it): the stop is off
// share of the tyres' grip the lane's own speed profile counts on in its bends (laneGuide). 0.8 had cars arrive at
// Las Vegas's tight entry bend too fast to hold it with a full field's slipstream and run into the wall (#152)
const PIT_LANE_GRIP = 0.6;
const PIT_CORNER = 1; // share of the tyres' cornering grip a pit-bound car counts on through a bend on the pit side
const PIT_QUEUE = 30; // s a car may wait in the lane behind another before the stuck timer counts it (a wedged car still gets out)
// a car pinned on a wall (touching, under speed m/s for after s) backs off for back s (#312)
// a car spun round (pointing more than slip rad from where it is going, or facing back along the road) above minSpeed m/s: no throttle, brake (#312)
const SPIN = { minSpeed: 8, slip: 0.9, brake: 0.6 };
const PINNED = { speed: 1, after: 0.4, back: 1.2 };
const WEAR_RATIO_MIN = 0.1, WEAR_RATIO_MAX = 1.6; // the set worn this far before its ratio of real wear to wearDist is read, and the most it scales pit planning by
const PIT_TURN = { start: 1.25, end: 0.25, min: 16, wide: 23.5 }; // the turn-in across to the box, in box spacings before it (and its least length, m)
const PIT_OFFLANE = { window: 2, dist: 10 }; // off the lane before the box: less than dist m along it in window s is a lost stop too
const PIT_LOST = 2; // s off the lane before reaching the box (knocked back onto the track): the stop is off
const PIT_MARKS_WAIT = 3; // s stopped at the box but off its marks (the crew never comes): give up the stop
const MEDIUM_LIFE = 0.6; // share of the race distance a set of mediums lasts (see Race)
// Pit exit: the lane's last REJOIN_SEEN m (past the limit line) count as already on the track,
// at the merge point (rejoinLat), so traffic sees a car coming out before it is in the way.
// The car rejoining holds that side of the track until it's up to speed (REJOIN_PACE of the
// line's), for at most REJOIN_HOLD m, instead of cutting across to the line in front of
// cars arriving at full speed
const REJOIN_SEEN = 80, REJOIN_PACE = 0.85, REJOIN_HOLD = 500;
/** Where a car leaving the pit lane rejoins the track: its pit-side edge (lateral, m). */
const rejoinLat = (P) => P.pit.side * (P.hwAt(P.pit.exitS) - LINE_MARGIN);
/** A car on the last stretch of the pit lane, about to rejoin: true. */
const rejoining = (op) => op.onPitLane && op.pitS > op.track.pit.length - REJOIN_SEEN;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// A car in the lane is in the way (pitDrive follows it) when it comes within PIT_CLEAR m of the
// car's own width either side of where the car means to be. Below PIT_CRAWL m/s (stopped behind another, waiting for
// its team's box, pulling into or out of one) it is taken at its corners, as it sits askew: by its
// centre alone a car waiting half across the fast lane was 'out of the way' of one pulling out of
// a box behind it, which ran into it at the limiter's speed (#246)
const PIT_CLEAR = 0.6, PIT_CRAWL = 4;
/** How far a car's HULL reaches across the pit lane, angled as it sits (q: its pit.query): { lo, hi } lateral (m). */
function laneReach(pit, q, op, out) {
  const j = q.j, lx = pit.leftX(j), lz = pit.leftZ(j);
  const fx = Math.sin(op.yaw), fz = Math.cos(op.yaw), cx = Math.cos(op.yaw), cz = -Math.sin(op.yaw);
  out.lo = Infinity;
  out.hi = -Infinity;
  for (const x of [HULL.x0, HULL.x1]) {
    for (const y of [HULL.y0, HULL.y1]) {
      const a = (fx * x + cx * y) * lx + (fz * x + cz * y) * lz;
      out.lo = Math.min(out.lo, a);
      out.hi = Math.max(out.hi, a);
    }
  }
  out.lo += q.lateral;
  out.hi += q.lateral;
  return out;
}
const REACH = {}; // laneReach's scratch

/** m before the lane's turn-off a pit-bound car at v m/s stops racing and crosses over to it. */
const pitRun = (v) => 120 + v * 2.5;

/** Braking a pit-bound car can count on at speed v (with the downforce), m/s². */
const pitDecel = (v) => 0.7 * (BRAKE_FIT.a0 + BRAKE_FIT.a2 * v * v);

const lanes = new WeakMap();
/**
 * How to drive a pit lane (cached per lane): v, the speed along it (its bends at
 * low-speed grip, under the limiter in the limit zone, braking worked backwards); off,
 * the lane distance where it leaves the track (before that it runs over the asphalt from
 * the middle of the track); and approach[m]: the speed to be at m metres of track before
 * that point.
 */
function laneGuide(pit) {
  let g = lanes.get(pit);
  if (g) return g;
  const N = pit.N, hwAtJ = (j) => pit.main.hwI[pit.mainI[j]]; // the track's half width abeam lane sample j
  const v = new Float64Array(N);
  const grip = (u) => (PARAMS.baseGrip + PARAMS.downforceGrip * u * u) * PIT_LANE_GRIP;
  for (let j = 0; j < N; j++) {
    const a = Math.max(0, j - 4), b = Math.min(N - 1, j + 4);
    const k = Math.max(Math.abs(angleDiff(pit.heading[b], pit.heading[a])) / ((b - a) * pit.ds), 1e-5);
    let u = 10;
    for (let n = 0; n < 20; n++) u = Math.sqrt(grip(u) / k);
    v[j] = Math.min(u, 90);
    const s = j * pit.ds;
    if (s >= pit.limitStart - 3 && s <= pit.limitEnd) v[j] = Math.min(v[j], PIT.speedLimit - 0.6);
  }
  for (let j = N - 2; j >= 0; j--) v[j] = Math.min(v[j], Math.sqrt(v[j + 1] ** 2 + 2 * pitDecel(v[j + 1]) * pit.ds));
  let jOff = 0;
  while (jOff < N - 1 && Math.abs(pit.mainLat[jOff]) < hwAtJ(jOff) - PIT_IN) jOff++;
  const approach = new Float64Array(1200);
  approach[0] = v[jOff];
  for (let m = 1; m < approach.length; m++) approach[m] = Math.sqrt(approach[m - 1] ** 2 + 2 * pitDecel(approach[m - 1]));
  const L = pit.main.length;
  // where a car on the lane is clear of the track and kerbs, so physics has it on the lane
  let jIn = jOff;
  while (jIn < N - 1 && Math.abs(pit.mainLat[jIn]) < hwAtJ(jIn) + KERB_WIDTH + 1) jIn++;
  g = {
    off: jOff * pit.ds,
    offLap: ((pit.mainS[jOff] % L) + L) % L,
    inLap: pit.mainS[jIn] - pit.mainS[jOff], // lap m from there until the car is on the lane
    offLat: pit.side * (hwAtJ(jOff) - PIT_IN), // where on the track to be when the lane turns off
    vAt: (s) => v[Math.min(N - 1, Math.max(0, Math.round(s / pit.ds)))],
    approach: (m) => approach[Math.min(approach.length - 1, Math.max(0, Math.round(m)))],
  };
  lanes.set(pit, g);
  return g;
}

/** Computer driver for one car. */
export class AIDriver {
  constructor(entry, line, { pace = 0.95, reaction = 0.25, seed = 1, style = STYLES.balanced, look = LONG_LOOK, margin = 1 } = {}) {
    this.entry = entry;
    this.baseStyle = style; // the style as dealt; this.style: spread by the chaos setting
    this.style = style;
    this.base = line; // the race's line; this.line: its speed profile for this driver and tyres
    this.margin = margin; // the level's braking margin: the share of the plan's braking the driver uses (LEVELS.brake)
    this.line = line.variant ? line.variant(style.corner, style.brake * margin) : line;
    this.crowdW = 1; // 0 in clear air, 1 with company: how much of the narrow-road margin applies (see crowd)
    this.state = 'normal'; // 'normal' | 'overtake' | 'defend' (see drive)
    this.stateT = 0;
    this.mistake = null; // { from, len, boost }: a braking point missed (see drive)
    this.look = look; // where the speed target is read: { base, perSpeed } (LEVELS)
    this.pace = pace; // share of the line's profile speed this driver carries
    this.reaction = reaction; // s from green to the throttle
    this.offset = 0; // extra lateral offset for traffic (m, + = left)
    this.offsetTarget = 0;
    this.kAsk = 0; // the curvature the steering asks for, smoothed (PATH_CAP)
    this.stuck = 0;
    this.resets = true; // false: no-resets mode, a stuck car gets itself out or retires
    this.rec = null; // no-resets recovery in progress: { phase, t }
    this.tries = 0; // recoveries since the car last got properly going
    this.rand = mulberry32(seed);
    this.wobble = 0; // slow-varying small pace variation, so they don't drive like trains
    this.wobbleT = 0;
    this.race = null; // the Race (set by it): what pit stop plans are made against
    this.pit = null; // pit stop under way: { phase: 'enter' | 'lane', compound, wing, served }
    this.planLap = null; // the lap the last stop-or-not decision was made on
    this.wearRatio = 1; // real wear over wearDist on this set, read as each lap starts (>= 1: a car hard on its tyres)
    this.ratioLap = null;
    this.stintFrom = 0; // race progress (m) when the tyres on the car went on
    this.pitSet = false; // the set on the car was fitted at a stop (it started on blankets: see tyreGrip)
    this.tyreBias0 = (this.rand() - 0.5) * 0.14; // this driver's own idea of how far tyres go
    this.tyreBias = this.tyreBias0;
    this.basePace = pace;
    this.quirk = [this.rand() * 2 - 1, this.rand() * 2 - 1, this.rand() * 2 - 1]; // corner, brake, pace
  }

  /**
   * Take over again after the player has been driving this car: forget plans made before
   * (a stop under way, a mistake, a recovery) and carry on from where the car is.
   */
  resume() {
    const car = this.entry.physics;
    this.pit = null;
    this.planLap = null;
    this.mistake = null;
    this.rejoin = null;
    this.rec = null;
    this.stuck = 0;
    this.tries = 0;
    this.brakeNow = false;
    const s = car.trackS, lim = this.line.limits(s);
    this.offset = this.offsetTarget = Math.max(lim.right, Math.min(lim.left, car.lateral)) - this.line.latAt(s);
  }

  /**
   * Really on the way into the pit lane: in it, or near enough the turn-off to be crossing
   * over to it (a stop is planned PIT_DECIDE m out, but the car races on until pitDrive's run).
   */
  pitBound() {
    const pt = this.pit;
    if (!pt) return false;
    const car = this.entry.physics;
    if (pt.phase !== 'enter' || car.onPitLane) return true;
    const dOff = lapDelta(laneGuide(car.track.pit).offLap, car.trackS, car.track.length);
    return dOff <= pitRun(Math.max(0, car.speed));
  }

  /** How fast to go while letting car `to` by: a place it's owed under yellow, it close behind. */
  giveBackSpeed(to) {
    return Math.max(4, to.physics.speed - 4);
  }

  /** Apply the chaos setting (spread v from chaosSpread): style, tyre gambles and pace. */
  setSpread(v) {
    this.style = spreadStyle(this.baseStyle, v, this.quirk);
    this.tyreBias = this.tyreBias0 * v;
    this.pace = this.basePace * (1 + this.quirk[2] * 0.01 * Math.max(0, v - 1));
  }

  /**
   * Controls for this step. field: every entry in the race. The driver is in one of three states
   * (STATE): `normal` is everything the AI did before there were states (the line, traffic, pit
   * stops, recovery, the yellow-flag rules); `overtake` and `defend` are scored every STATE.look
   * seconds but do nothing yet: they fall through to `normal` (so the racecraft in them, #154 and
   * #158, can be added one at a time without touching today's behaviour).
   */
  drive(field, sinceGreen, dt) {
    this.stateT -= dt;
    if (this.stateT <= 0) {
      this.stateT += STATE.look;
      this.updateState(field);
    }
    switch (this.state) {
      case 'overtake': return this.driveOvertake(field, sinceGreen, dt);
      case 'defend': return this.driveDefend(field, sinceGreen, dt);
      default: return this.driveNormal(field, sinceGreen, dt);
    }
  }

  /** Overtake (#154): driveNormal with the OVERTAKE knobs for this style (see driveNormal's traffic loop). */
  driveOvertake(field, sinceGreen, dt) {
    return this.driveNormal(field, sinceGreen, dt);
  }

  /** Defend: no behaviour of its own yet (#158). */
  driveDefend(field, sinceGreen, dt) {
    return this.driveNormal(field, sinceGreen, dt);
  }

  /**
   * Score the three states and move to the best one. The current state gets STATE.stay on its score, so it
   * doesn't flip back and forth on a changing gap (hysteresis). Reads the race; changes nothing but this.state.
   */
  updateState(field) {
    const u = this.stateScores(field);
    const bonus = (name) => u[name] + (name === this.state ? STATE.stay : 0);
    let best = this.state;
    for (const name of ['normal', 'overtake', 'defend']) if (bonus(name) > bonus(best)) best = name;
    this.state = best;
    this.entry.state = best;
  }

  /**
   * The utility of each state, 0..1: normal always STATE.normal; overtake rises with how fast this car closes on a
   * car ahead in its way; defend with how fast a faster car closes from behind. Neither applies (0) where the
   * racing is off: under a yellow or the safety car (Flags.restricted: the flag rules are the flags' own, and
   * `Flags.passable` / `owesTo` stay where they are), in the pit lane or bound for it, in recovery or off the track,
   * and for defend: when lapped (a blue flag) or when the car behind is owed a place.
   */
  stateScores(field) {
    const out = { normal: STATE.normal, overtake: 0, defend: 0 };
    const e = this.entry, car = e.physics, race = this.race;
    if (!race || e.finished || e.retired || car.onPitLane || this.pit || this.rec || this.rejoin || this.parking) return out;
    const P = car.track, L = P.length, flags = race.flags;
    if (Math.abs(car.lateral) > P.hwNear(car.trackIndex) || flags.restricted(car.trackS)) return out;
    const v = Math.max(1, car.speed);
    const enter = (OVERTAKE_LEVEL[race.level] ?? OVERTAKE_LEVEL.normal).enter; // (the closing speed it needs to go for a car: higher levels are pickier)
    for (const o of field) {
      if (o === e || o.finished || o.retired || o.physics.ghost || o.physics.onPitLane) continue;
      const op = o.physics, d = lapDelta(op.trackS, car.trackS, L);
      if (Math.abs(op.lateral - car.lateral) > STATE.width || Math.abs(d) > STATE.range) continue;
      if (d > 0) {
        if (this.holdsForMate(o)) continue; // (a teammate on lap 1: not one to go for)
        // ahead: closing on it?
        // (a car held at the speed of the one ahead has no closing speed: count what it would drive, up to STATE.want faster)
        const closing = Math.min(this.vWant ?? v, v + STATE.want) - op.speed;
        if (closing > enter && d / v < STATE.gap) out.overtake = Math.max(out.overtake, Math.min(1, STATE.base + closing / STATE.closing));
      } else {
        // behind: a faster car closing (not one this car is lapping, nor owed a place by us)
        const closing = op.speed - v, behind = -d;
        const lapped = Math.abs(o.progress - e.progress) > L / 2 || o.lap > e.lap;
        if (closing > 0 && behind / Math.max(1, op.speed) < STATE.gap && !lapped && !flags.owesTo(e, o)) out.defend = Math.max(out.defend, Math.min(1, STATE.base + closing / STATE.closing));
      }
    }
    return out;
  }

  /**
   * On the first lap a team's cars don't race each other (#152): behind its teammate a car follows it rather than go
   * for a pass, unless the teammate is in trouble (crawling, under 60% of the line's speed where it is).
   */
  holdsForMate(o) {
    const e = this.entry;
    return o === e.mate && e.lap <= 1 && o.physics.speed > 0.6 * this.line.vAt(o.physics.trackS);
  }

  /** The AI as it drove before it had states: see `drive`. */
  driveNormal(field, sinceGreen, dt) {
    const car = this.entry.physics;
    const P = car.track;
    const L = P.length;
    if (sinceGreen < this.reaction) return { steer: 0, throttle: 0, brake: 1 };
    // in the air nothing the driver does reaches the road: off the pedals, wheel straight,
    // and no plans made or timers run (stuck, mistakes, respawns, pit stops) until it lands.
    // Then it carries on as after a spin: whatever it was in the middle of is over, and the
    // recovery below gets it going again if it landed backwards or stopped
    if (car.airborne) {
      this.flew = true;
      return { steer: 0, throttle: 0, brake: 0 };
    }
    if (this.flew) {
      this.flew = false;
      this.mistake = null;
      this.brakeNow = false;
    }
    // wrecked, too badly damaged to race (CarDamage.undrivable: it can't pit for it): with
    // resets it's put back on the line repaired; in no-resets mode it pulls over and retires
    if (this.resets && car.damage.undrivable) {
      this.respawn(field);
      return { steer: 0, throttle: 0, brake: 0 };
    }
    if (!this.resets && (this.parking || car.damage.undrivable)) return this.pullOver();

    this.wobbleT -= dt;
    if (this.wobbleT <= 0) {
      this.wobbleT = 2 + this.rand() * 4;
      this.wobbleGoal = (this.rand() - 0.5) * 0.02 * this.style.wobble;
    }
    this.wobble += ((this.wobbleGoal ?? 0) - this.wobble) * Math.min(1, dt * 0.5);

    const s = car.trackS;
    const v = Math.max(0, car.speed);
    const lineLat = this.line.latAt(s);
    const st = this.style;
    // the speed profile for this style on the grip its tyres have now (compound, temperature,
    // wear), in 2% steps: corners and braking both scale with grip. (Scaling the speeds
    // alone isn't enough: at speed the braking comes mostly from downforce, which a lower
    // target speed doesn't take away, so low-grip cars braked too late and slid off.)
    if (this.base.variant) {
      const g = Math.round(this.tyreGrip(car) * 50) / 50;
      const q = (x, step) => Math.round(x / step) * step;
      this.line = this.base.variant(q(st.corner * Math.sqrt(g), 0.0025), q(st.brake * g * this.margin, 0.01));
    }
    // the narrow-road margin only with company (#242): blended in and out over about CROWD_BLEND s
    if (this.line.vAtClear) {
      const want = this.crowd(field, s) ? 1 : 0;
      this.crowdW += Math.max(-dt / CROWD_BLEND, Math.min(dt / CROWD_BLEND, want - this.crowdW));
      const base = this.line;
      if (this.wrapFor !== base) {
        this.wrapFor = base;
        const w = (this.wrap = Object.create(base));
        w.vAt = (x) => { const c = base.vAt(x); return this.crowdW >= 1 ? c : base.vAtClear(x) * (1 - this.crowdW) + c * this.crowdW; };
      }
      this.line = this.wrap;
    }
    // pit stops: decided on the way to the pit entry; then the lane is driven on its own
    if (this.race && this.entry.pitStop?.box) {
      if (!this.pit && !this.entry.finished) this.considerPit(s, sinceGreen);
      // on the lane with no stop planned (the stop was called off as it got there, or it was
      // pushed in): drive through it, not for the racing line on the far side of the pit wall
      if (!this.pit && car.onPitLane) this.pit = { phase: 'lane', compound: car.compound, wing: false, served: true };
      if (this.pit) {
        const c = this.pitDrive(field, dt);
        if (c) return c;
      }
    }
    // the target a little ahead: the brake pedal takes a moment to come on
    const vLine = this.line.vAt(s + this.look.base + v * this.look.perSpeed);
    let vt = vLine * (this.pace + this.wobble) * massSpeed(car.mass, vLine);
    // in a slipstream the car can go faster than its plan (the plan's straight speed is a share of the line's
    // top, not what the car can do: it is held at pace * top). Aim for the speed the less drag gives: v ~ drag^(-1/3)
    // The braking is planned for the plan's speed, so the extra speed must be shed by braking earlier, with the plan's own
    // deceleration (it is not braked harder than the level's margin allows): walk the plan's speed ahead, node by node,
    // each node allowed the plan's speed (plus the extra where the plan is still flat, on the straight) or the speed
    // from which the plan's braking gets to the next node's. At the first node that is the plan's braking curve carried
    // on up the straight: the towed car joins it where its extra speed meets it, i.e. earlier by the braking distance
    // of the extra speed.
    if (car.tow < 1 && vLine > 1) {
      const r = vt / vLine, extra = vt * (TOW.plan * (car.tow ** (-1 / 3) - 1)); // r: the plan's share of the line's speed (pace, mass)
      const s0 = s + this.look.base + v * this.look.perSpeed, n = Math.round(TOW.lookD / TOW.stepD), seg = TOW.stepD;
      let next = Infinity;
      for (let k = n; k >= 1; k--) {
        const plan = this.line.vAt(s0 + k * seg) * r;
        let allow = plan + (plan >= vt - 1 ? extra : 0);
        if (next < Infinity) allow = Math.min(allow, Math.sqrt(next * next + 2 * r * r * this.line.decel(next / r) * seg));
        next = allow;
      }
      vt = Math.max(vt, Math.min(vt + extra, Math.sqrt(next * next + 2 * r * r * this.line.decel(next / r) * seg)));
    }
    // mistakes: now and then, heading into a braking zone, the driver gets the corner wrong.
    // 'wide': misses the braking point, carries too much speed in and misses the apex
    // (less steering through the corner), running wide, often across the grass or into the
    // gravel. 'snap': too much throttle too early on the way out, traction control off: the
    // rear steps out, sometimes all the way round.
    if (this.mistake) {
      if (lapDelta(s, this.mistake.from, L) > this.mistake.len) this.mistake = null;
    } else if (v > 30 && sinceGreen > 10 && !this.pit && this.line.vAt(s + 30 + v * 0.6) < v - 12) {
      // about a third of a lap is braking zones, hence the 3
      if (this.rand() < st.mistakes * 3 * (v * dt) / 1000) {
        // from here through the braking zone to the slowest point of the corner
        let len = 0, vmin = Infinity;
        for (let d = 0; d < 350; d += 5) {
          const vd = this.line.vAt(s + d);
          if (vd < vmin) { vmin = vd; len = d; }
        }
        const snap = this.rand() < st.snap;
        const u = snap ? this.rand() : 0;
        this.mistake = snap
          ? { kind: 'snap', from: s, apex: len, len: len + 30 + u * 25, catches: (u * 997) % 1 < st.catch, react: 0, caught: 0 }
          : { kind: 'wide', from: s, apex: len, len: len + 70, boost: 1.04 + this.rand() * 0.09, under: 0.35 + this.rand() * 0.25 };
        this.mistakes = (this.mistakes ?? 0) + 1;
        if (snap) { this.snaps = (this.snaps ?? 0) + 1; if (this.mistake.catches) this.snapsDrawn = (this.snapsDrawn ?? 0) + 1; }
      }
    }
    // past the car's real limit (the profile is about it) whatever its pace: on Easy too
    const m = this.mistake;
    const into = m ? lapDelta(s, m.from, L) : 0;
    if (m?.kind === 'wide' && into < m.apex) vt = Math.max(vt, this.line.vAt(s + this.look.base + v * this.look.perSpeed) * m.boost);
    // the car's own damage: no point charging at the limit with half a front wing
    vt *= 1 - 0.12 * Math.min(1, car.damage.wing[0] + car.damage.wing[1]);
    vt *= 1 - 0.2 * Math.max(0, ...car.damage.air.map((a) => 1 - a)); // nursing a flat tyre round to the pits
    // the rest of the car's damage costs grip the profile was learned with (#353 stage 6): a bent arm, a torn floor, a bent rear
    // wing. Modest, and only on a hurt car. (A flat tyre is the line above, not counted twice here: the tyres' own damage is left out.)
    const dm = car.damage;
    vt *= 1 - 0.1 * Math.max(0, ...dm.suspension) - 0.06 * Math.max(0, ...dm.floor) - 0.06 * dm.rearWing; // (all zero with damage off)
    // an engine running hot: lift and coast, lifting earlier before the braking zone (as a driver saving the engine), not slower round
    // the corners; the power is already de-rated by the heat (physics.js)
    const heat = !car.damageOn ? 0 : Math.min(1, Math.max(0, (car.engineTemp - (DAMAGE.tDerate - 10)) / (DAMAGE.tCritical - DAMAGE.tDerate + 10)));
    if (heat > 0) vt = Math.min(vt, this.line.vAt(s + this.look.base + v * this.look.perSpeed + 15 * heat));
    // a yellow here or just ahead, or the safety car: slow to the flag's speed, and no
    // passing (src/flags.js). The safety car is in the traffic like any other car
    const flags = this.race?.flags;
    const yellow = !!flags && flags.restricted(s);
    if (this.race?.sc && field === this.race.entries) field = this.race.scField;
    // (taking back a place owed: at the line's full speed at least, and in a yellow up to
    // YELLOW.retakePace of it, a margin over the flag's cap, to catch the car that's letting
    // us by and get past it)
    const retaking = !!flags?.owedAhead(this.entry);
    if (retaking) vt *= Math.max(1, 1 / (this.pace + this.wobble));
    if (yellow) vt = Math.min(vt, flags.capAt(s + 3 + v * 0.08, retaking));
    // places taken under yellow: let those cars back past (slow while one's close behind, and
    // off the line, below, so it can keep to the line and go by)
    let givingTo = null;
    if (flags) for (const owed of flags.debtsOf(this.entry)) {
      if (owed.pit) continue; // (taken on the way into the pits: see Flags.watchPasses)
      const d = lapDelta(owed.to.physics.trackS, s, L);
      if (d < 0 && d > -80) {
        vt = Math.min(vt, this.giveBackSpeed(owed.to));
        givingTo ??= owed.to;
      }
    }
    if (!givingTo) this.giveSide = 0;

    // --- traffic ---
    const { left: limL, right: limR } = this.line.limits(s);
    const clampLat = (x) => Math.max(limR, Math.min(limL, x));
    let follow = Infinity;
    let urgent = false; // something is closing fast: move across quicker
    this.closeBehind = null; // { d, lat } of a car we're about to hit
    const range = 40 + v * 2.2; // look further up the road the faster we go
    let blocker = null, blockerLat = 0, blockerD = Infinity, blockerLine = 0, blockerExtra = 0, beside = null, besideLat = 0, besideDl = 0, besideExtra = 0;
    let nextL = null, nextR = null; // the nearest car alongside on each side: { op, lat, dl, extra } (#287)
    // the first seconds after the start the pack is bunched: give everyone more room
    const startGap = sinceGreen < 8 ? 4 : 0;
    const ov = this.state === 'overtake' ? overtakeKnobs(this.baseStyle.name.toLowerCase(), this.race?.level) : null;
    // stopped cars in the way: a way round them (they're left out of the traffic below)
    const sq = (this.squeeze = this.pitBound() ? null : this.squeezePlan(field, s, range, sinceGreen));
    for (const o of field) {
      if (o === this.entry || o.physics.ghost) continue;
      if (sq && !sq.blocked && sq.cars.has(o)) continue;
      const op = o.physics;
      const d = lapDelta(op.trackS, s, L);
      if (d <= -6 || d >= range) continue;
      const opLat = rejoining(op) && !car.onPitLane ? rejoinLat(P) : op.lateral;
      const dl = opLat - car.lateral;
      // a human driver can brake or swerve without warning: more room around the player
      const extra = (o.isPlayer ? 0.4 : 0) + st.room;
      // where our (offset) line will be when we get to it: the line can swing across the
      // road between here and there (Eau Rouge), so judge it there, not here
      const planned = this.line.latAt(s + d) + this.offset;
      const width = 2.6 + extra; // centre to centre: closer than this and we'd touch
      // under a yellow (or the safety car), a car we may not pass is in our way wherever it is
      // across the road: follow it, don't run up on it expecting to go round
      const held = yellow && !flags.passable(o, this.entry);
      const inPath = (d < 15 && Math.abs(dl) < width) || Math.abs(opLat - planned) < width || held;
      if (d > 4 && inPath) {
        // the speed it's about to slow to: a car ahead brakes for the corner too, and
        // following its present speed is how you run into the back of it
        // (and how hard it's braking already: its speed a moment from now)
        // (off the start, how fast it's pulling away too: the car ahead in our column launches
        // as hard as we do, and taking it for one about to stop held every car behind it off
        // the throttle, 2-3 s each in the first 10 s: #110)
        const opNow = Math.max(0, op.speed + (sinceGreen < 8 ? op.longAccel ?? 0 : Math.min(0, op.longAccel ?? 0)) * 0.6);
        // (looking 1.2 s down the road, not 0.4: cars brake at 3-4 g into a corner, and a follower
        // that only sees the car ahead's speed 0.4 s on is going too fast to stop behind it:
        // the first corner at Suzuka, #85)
        const opV = Math.min(opNow, this.line.vAt(op.trackS + 5 + Math.max(0, op.speed) * 1.2));
        const closing = v - opV;
        if (closing > 15 && d < closing * 3) urgent = true; // a slow or stopped car ahead
        // about to hit it: closer than a car's length plus the distance to shed the closing
        // speed (at ~2 g) and a moment to react. Brake, and swerve to the side with room.
        if (Math.abs(dl) < 2.4 && closing > 2 && d < (5.5 + (closing * closing) / 40 + closing * 0.15) * st.late && (!this.closeBehind || d < this.closeBehind.d)) {
          this.closeBehind = { d, lat: opLat };
        }
        // don't run into it: be at its speed by the time we're a following gap behind,
        // unless we'll already be clear of it by the time we get there
        const ovo = ov && !o.isPlayer ? ov : null; // (never closer behind the player than before)
        const gap = d - ((7 + v * 0.15) * st.gap * (ovo ? ovo.gap : 1) + startGap + (o.isPlayer ? 3 : 0));
        const safe = Math.sqrt(opV ** 2 + 2 * PARAMS.brakeDecel * 0.6 * Math.max(0, gap));
        // (a car that owes us a place under yellow: go and take it back, alongside if need be)
        const owesUs = !!flags && flags.owesTo(o, this.entry);
        if (Math.abs(opLat - planned) < width || (d < 12 && !owesUs)) follow = Math.min(follow, gap <= 0 ? opV - 2 : safe);
        // the nearest car we're catching is the one to pass
        const needPass = (closing > st.pass * (ovo ? ovo.pass : 1) || (vt > opV + (ovo ? ovo.margin : 2) && d < (ovo ? ovo.commit : 20)) || (owesUs && d < YELLOW.passFrom)) && !(yellow && !flags.passable(o, this.entry)) && !this.holdsForMate(o);
        if (needPass && d < blockerD) {
          blocker = op;
          blockerLat = opLat;
          blockerD = d;
          blockerLine = planned - this.offset;
          blockerExtra = extra;
        }
      } else if (Math.abs(d) <= 6 + startGap) {
        // where it will be in PREDICT s, by its sideways speed (the road's own lateral axis at the car): a neighbour
        // cutting in to an apex closes the gap faster than we'd move away, so the nearer of now and then counts (#287)
        const i = op.trackIndex < 0 ? 0 : P.wrap(op.trackIndex);
        // (not for one that's sliding, spinning or against a wall: its sideways speed isn't where it's going; and never
        // past the road's edge)
        const lim = this.line.limits(s + d);
        const steady = !op.wallTouch && Math.abs(op.yawRate) < PREDICT_YAW && opLat >= lim.right - 1 && opLat <= lim.left + 1;
        const opLatNext = steady
          ? Math.max(lim.right, Math.min(lim.left, opLat + (op.vel.x * P.leftX(i) + op.vel.z * P.leftZ(i)) * PREDICT))
          : opLat;
        const dlNext = opLatNext - car.lateral;
        const near = Math.abs(dlNext) < Math.abs(dl);
        const dlEff = near ? dlNext : dl, opLatEff = near ? opLatNext : opLat;
        if (!(Math.abs(dlEff) < 3.5 + extra || held)) continue;
        // alongside under a yellow: whoever's ahead stays ahead, however far across the road
        if (held && d > 0.5) follow = Math.min(follow, Math.max(0, op.speed - 1));
        if (Math.abs(dlEff) >= 3.5 + extra) continue;
        const slot = dlEff > 0 ? nextL : nextR;
        if (slot && Math.abs(dlEff) >= Math.abs(slot.dl)) continue;
        const rec = { op, lat: opLatEff, dl: dlEff, extra, d };
        if (dlEff > 0) nextL = rec; else nextR = rec;
      }
    }
    // the nearest one is the car alongside the rest of this works with; one on the other side too: we're between two
    const near = nextL && nextR ? (Math.abs(nextL.dl) <= Math.abs(nextR.dl) ? nextL : nextR) : nextL ?? nextR;
    if (near) { beside = near.op; besideLat = near.lat; besideDl = near.dl; besideExtra = near.extra; }
    const sandwich = nextL && nextR ? nextL === near ? nextR : nextL : null;
    let want = 0; // offset from the line we'd like (m)
    // off the start: keep to our own side of the grid for the first seconds, blending onto
    // the line, rather than every car converging on it at once
    if (this.gridLat === undefined && sinceGreen > 0) {
      this.gridLat = car.lateral;
      // (and the line it steers for starts there, in its column: from 0 it aimed for the racing
      // line at the green, across into the other column, until the lane hold caught up: #110)
      this.offset = this.offsetTarget = clampLat(car.lateral) - lineLat;
    }
    const laneHold = sinceGreen < 3 ? 1 : sinceGreen < 8 ? (8 - sinceGreen) / 5 : 0;
    if (laneHold > 0 && this.gridLat !== undefined) want = clampLat(this.gridLat) - lineLat;
    want *= laneHold;
    // in trouble (getting going again, stuck, off the track or crawling) with a much faster
    // car coming up behind: keep out of its way on the side we're on, rather than rejoin
    // across it. (A car merely accelerating out of a corner doesn't count.)
    let yieldTo = null;
    const offTrack = Math.abs(car.lateral) > P.hwNear(car.trackIndex) + 0.5;
    if (this.rec || this.stuck > 0.5 || offTrack || (v < 15 && v < this.line.vAt(s) * 0.4)) {
      for (const o of field) {
        if (o === this.entry || o.physics.ghost) continue;
        const d = lapDelta(o.physics.trackS, s, L);
        if (d < -3 && d > -90 && o.physics.speed > v + 8) yieldTo = o;
      }
    }
    if (yieldTo && !blocker) {
      const side = car.lateral >= lineLat ? 1 : -1;
      want = (side > 0 ? limL : limR) - lineLat;
    } else if (givingTo && !blocker && !beside) {
      // giving a place back: over to one side, off the line, and the car owed it goes by on the
      // line rather than off it, round us (#96). The side the car is on already, kept until the
      // line has swung GIVE_SWAP m past it: the roomier side picked once had it cross the line
      // in front of the car owed the place, or sit on the line where it swung across to that
      // side (the minimum-curvature line crosses the road two or three times as often, #216)
      const off = car.lateral - lineLat;
      if (!this.giveSide || off * this.giveSide < -GIVE_SWAP) this.giveSide = off >= 0 ? 1 : -1;
      want = (this.giveSide > 0 ? limL - GIVE_ROOM : limR + GIVE_ROOM) - lineLat;
      urgent = true;
    } else if (laneHold > 0.5) {
      // still sorting out after the start: no dives for a gap, just keep a car's width from
      // anyone alongside
      if (beside) {
        const side = besideDl > 0 ? -1 : 1;
        const apart = clampLat(besideLat + side * (3.3 + besideExtra)) - lineLat;
        if (side > 0 ? apart > want : apart < want) want = apart;
      }
    } else if (blocker && !(beside && this.entry.lap <= 1)) {
      // pass on the side with more room, but never across a car alongside us (and on the first lap, in the pack, not
      // with a car alongside at all: it holds its side, below, #152)
      // (room and offsets measured where the other car is)
      const there = this.line.limits(s + blockerD);
      const roomL = there.left - blockerLat, roomR = blockerLat - there.right;
      let side = roomL > roomR ? 1 : -1;
      if (beside) side = besideDl > 0 ? -1 : 1;
      const hold = PASS_HOLD.on && this.passHold && this.passHold.op === blocker && (this.race?.time ?? 0) - this.passHold.t < PASS_HOLD.gone ? this.passHold.side : 0;
      if (hold && !beside && (hold > 0 ? roomL : roomR) >= PASS_HOLD.room) side = hold;
      if ((side > 0 ? roomL : roomR) < 3 && !beside) side = -side; // no room that side after all (with a car alongside the other side is its: it stays behind)
      this.passHold = { op: blocker, side, t: this.race?.time ?? 0 };
      want = Math.max(there.right, Math.min(there.left, blockerLat + side * (3.2 + blockerExtra))) - blockerLine;
    } else if (beside) {
      // alongside: hold our side, give each other a car's width
      const side = besideDl > 0 ? -1 : 1; // the other car is left of us: lean right
      want = clampLat(besideLat + side * (3.3 + besideExtra)) - lineLat;
      // the road runs out where we're heading (a corner exit): the gap would put us on the edge or past it. If the other
      // car is ahead or level, give way: lift, and drop in behind it rather than both holding our side
      const reach = this.line.limits(s + Math.max(10, v * PREDICT));
      const target = besideLat + side * (3.3 + besideExtra);
      if (near.d > CONCEDE.level && (side < 0 ? target < reach.right + CONCEDE.edge : target > reach.left - CONCEDE.edge)) {
        follow = Math.min(follow, Math.max(0, near.op.speed - CONCEDE.slower));
      }
      if (sandwich) {
        // a car on the other side too: keep a car's width from both, as near the first one's gap as the other lets us;
        // with no room for both, the middle
        const lo = (side < 0 ? sandwich : near).lat + 3.3 + (side < 0 ? sandwich : near).extra;
        const hi = (side < 0 ? near : sandwich).lat - 3.3 - (side < 0 ? near : sandwich).extra;
        const at = lineLat + want;
        want = (lo <= hi ? clampLat(Math.max(lo, Math.min(hi, at))) : clampLat((lo + hi) / 2)) - lineLat;
      }
    }
    // just out of the pit lane: keep to the pit side of the track until up to speed
    if (this.rejoin) {
      this.rejoin.dist += v * dt;
      if (this.rejoin.dist > REJOIN_HOLD || v > this.line.vAt(s) * this.pace * REJOIN_PACE) this.rejoin = null;
      else want = clampLat(rejoinLat(P)) - lineLat;
    }
    // squeezing past: across to the gap, slowing to creep through it, quicker the more room
    // there is; still moving across with the blockage close: slower still
    let squeezing = false;
    if (sq && !sq.blocked) {
      squeezing = true;
      urgent = true;
      want = sq.lat - this.line.latAt(s + Math.max(0, sq.d));
      const vSq = SQUEEZE.v0 + SQUEEZE.perM * sq.slack;
      vt = Math.min(vt, Math.sqrt(vSq ** 2 + 2 * PARAMS.brakeDecel * 0.5 * Math.max(0, sq.d - 4)));
      const across = Math.abs(car.lateral - sq.lat);
      if (sq.d < 12 && across > 0.6 + sq.slack / 2) vt = Math.min(vt, 1.5 + Math.max(0, sq.d) * 0.3);
    }
    // no way through: wait behind it for the marshals (it doesn't count as being stuck)
    this.waiting = sq?.blocked && sq.d > 3 && sq.d < 30 ? (this.waiting ?? 0) + dt : 0;
    this.vWant = vt; // what it would drive with the road clear (the overtake state reads it: a car held up has no closing speed)
    vt = Math.min(vt, follow);
    // emergency: about to run into the back of someone, whatever the plan
    if (this.closeBehind) {
      // brake hard, keep steering for the line (swerving at speed under full braking spun
      // cars into the next one more often than it saved a hit)
      this.brakeNow = true;
    }
    // the profile is for the racing line: off it (passing, giving room) a corner is tighter,
    // so slow down by about what the smaller radius costs: v ~ sqrt(R)
    const off = Math.max(Math.abs(this.offset), Math.abs(want));
    if (off > 0.3) vt *= Math.sqrt(Math.max(0.5, 1 - off * this.line.curvAt(s, 25 + v * 0.6)));
    this.offsetTarget = want;
    const rate = (urgent ? 7 : 2.5) * dt; // m per step the line can move sideways
    this.offset += Math.max(-rate, Math.min(rate, this.offsetTarget - this.offset));

    // --- steering: pure pursuit on the (offset) line ---
    // The aim point is steered for with a gain that is right for the line's own arc, so the car settles inside the line by
    // about 0.13 L^2 / R: a metre at R 15 and 10 m (#199). In a tight corner the point is nearer: L <= TIGHT_LOOK.k sqrt(R), at least
    // base + perSpeed v (the cut is then under 0.3 m). Only below vmax (54 km/h): above it the cut shortens the line (lone laps 0.4-2.8% slower with the cap at any speed) and was within 0.5 m anyway.
    let look = 7 + v * 0.28;
    if (v < TIGHT_LOOK.vmax) {
      const kmax = this.line.curvAt(s, look);
      if (kmax > 1e-3) look = Math.min(look, Math.max(TIGHT_LOOK.k / Math.sqrt(kmax), TIGHT_LOOK.base + TIGHT_LOOK.perSpeed * v));
    }
    const ahead = squeezing ? { right: sq.lo + HALF_W, left: sq.hi - HALF_W } : this.line.limits(s + look);
    const tLat = Math.max(ahead.right, Math.min(ahead.left, this.line.latAt(s + look) + this.offset));
    const tgt = P.poseAt(s + look, tLat);
    const aim = Math.atan2(tgt.x - car.position.x, tgt.z - car.position.z);
    const err = Math.atan2(Math.sin(aim - car.yaw), Math.cos(aim - car.yaw));
    if (PATH_CAP.on) {
      const kAsk = Math.abs((2 * Math.sin(err)) / Math.max(5, Math.hypot(tgt.x - car.position.x, tgt.z - car.position.z)));
      this.kAsk += (kAsk - this.kAsk) * Math.min(1, dt / PATH_CAP.tau);
      const kLine = Math.max(1e-3, this.line.curvAt(s, look));
      if (this.kAsk > kLine * PATH_CAP.margin && (this.crowdW > 0 || !PATH_CAP.crowd) && Math.max(car.wheels[0].slide, car.wheels[1].slide) <= PATH_CAP.slide) vt = Math.min(vt, Math.max(vt * PATH_CAP.floor, vt * Math.sqrt((kLine * PATH_CAP.margin) / this.kAsk)));
    }

    // --- recovery: stuck against something or facing the wrong way ---
    const heading = P.heading[P.wrap(car.trackIndex < 0 ? 0 : car.trackIndex)];
    const back = Math.abs(Math.atan2(Math.sin(heading - car.yaw), Math.cos(heading - car.yaw))) > 1.8;
    if (back) this.mistake = null; // spun round: whatever went wrong is over
    if ((v < 2 || back) && !(this.waiting > 0 && this.waiting < SQUEEZE.wait && !back)) this.stuck += dt;
    else if (!car.wallTouch) this.stuck = Math.max(0, this.stuck - dt * 2); // (a wall touch flickering above 2 m/s is not getting going: it kept the pin alive, #312)
    // pinned against a wall (touching, barely moving): off the throttle and back off it, the
    // nose swinging away, before it's driving into it again. With the resets on this is the
    // only recovery before the respawn, which a pin waited out at full throttle (#312)
    this.pinT = car.wallTouch && Math.abs(car.speed) < PINNED.speed ? (this.pinT ?? 0) + dt : Math.max(0, (this.pinT ?? 0) - dt * 2);
    if (this.pinT > PINNED.after && !back && !(this.backing > 0)) { this.backing = PINNED.back; this.pinT = 0; }
    if (this.backing > 0) {
      this.backing -= dt;
      if (this.backing <= 0 || (car.speed < -PINNED.speed * 2 && !car.wallTouch)) this.backing = 0;
      else return { steer: -Math.max(-1, Math.min(1, err * 3.5)), throttle: 0, brake: car.speed > -2.5 ? 1 : 0 };
    }
    if (this.resets) {
      this.rec = null;
      if (this.stuck > 3.5) {
        this.stuck = 0;
        this.respawn(field);
        return { steer: 0, throttle: 0, brake: 0 };
      }
    } else {
      if (!this.rec && v > 15 && !back) {
        this.tries = 0; // properly going again
        this.turnDir = null; // the next recovery picks its way round afresh
      }
      const r = this.recover(err, back, dt);
      if (r) return r;
    }

    // traction control goes back on after a snap
    const tc = this.tcOff ? (this.tcOff = false, { tc: true }) : {};
    if (this.brakeNow) {
      this.brakeNow = false;
      return { steer: Math.max(-1, Math.min(1, err * 3.5)), throttle: 0, brake: 1, ...tc };
    }
    if (m?.kind === 'snap' && into > m.apex - 5) {
      // the kick: full throttle with the traction control off. A driver who catches it (a draw per snap, by style) reacts once the
      // rear has stepped out past SNAP.slide, after SNAP.delay s: off the throttle, the nose pointed where the car is going
      // (countersteer), until the rear grips again; the others ride it round (the README's "sometimes all the way round").
      const rear = Math.max(car.wheels[2].slide, car.wheels[3].slide);
      if (m.catches && !m.caught && rear > SNAP.slide) m.react += dt;
      if (m.react > SNAP.delay && !m.caught) m.caught = SNAP.hold;
      if (m.caught > 0 && rear > SNAP.settle) m.caught = SNAP.hold; // still sliding: keep at it
      if (m.caught > 0) {
        m.caught -= dt;
        const heading = Math.atan2(car.vel.x, car.vel.z);
        const counter = angleDiff(heading, car.yaw);
        if (m.caught <= 0) { this.mistake = null; this.snapsCaught = (this.snapsCaught ?? 0) + 1; } // caught: back to driving
        return { steer: Math.max(-1, Math.min(1, counter * SNAP.gain)), throttle: 0, brake: 0, tc: true };
      }
      this.tcOff = true;
      return { steer: Math.max(-1, Math.min(1, err * 3.5)), throttle: 1, brake: 0, tc: false };
    }
    const gain = m?.kind === 'wide' && into > m.apex * 0.6 ? 3.5 * m.under : 3.5;
    const steer = Math.max(-1, Math.min(1, err * gain));
    // at full lock with the fronts past their peak, and well off the line, the car is
    // understeering across the road: more throttle only pushes it wider (out of the pit exit at
    // a heading to the track: #94), and full braking uses up the grip the fronts need to turn.
    // Lift, and ease off the brakes, until the fronts bite again. (Not for the corners where the
    // car sits at full lock on the line: the lone lap slowed 1-2% for it. But not 8 m off it
    // either, as it was: by then a car on the Nordschleife's narrow road is in the barrier.
    // Most of its exits there were this, at 0.8-1.0 of its planned speed, mostly by tight
    // corners going downhill: #88)
    // spun (facing away from the way it travels, or the wrong way round) at speed: off the throttle, and braking (#312). The
    // line's speed is for a car on the road, pointing along it: one below that on the throttle drove on sideways or backwards
    // into the wall at 100 km/h
    const spd = Math.hypot(car.vel.x, car.vel.z);
    if (spd > SPIN.minSpeed && (back || Math.abs(angleDiff(Math.atan2(car.vel.x, car.vel.z), car.yaw)) > SPIN.slip)) {
      return { steer, throttle: 0, brake: SPIN.brake * Math.min(1, spd / 20), ...tc };
    }
    const pinned = Math.abs(steer) > LOCK_LIFT.steer && Math.max(car.wheels[0].slide, car.wheels[1].slide) > LOCK_LIFT.slide && Math.abs(car.lateral - lineLat - this.offset) > LOCK_LIFT.off;
    return {
      steer,
      throttle: v < vt && !pinned ? 1 : 0,
      brake: v > vt + 0.3 ? Math.min(pinned ? LOCK_LIFT.brake : 1, (v - vt) / 1.5) : 0,
      ...tc,
    };
  }

  /**
   * Stopped cars ahead in our path: plan a way past them (see SQUEEZE). Returns null (none
   * in the way), or { d, end, cars, lat, lo, hi, slack } (d: m to the blockage, end: m to
   * its far end; the gap from lo to hi, lat where to aim in it, slack: m to spare), or the
   * same with blocked: true and no gap (no way through: wait behind it).
   */
  squeezePlan(field, s, range, sinceGreen) {
    const car = this.entry.physics, P = car.track, L = P.length;
    if (sinceGreen < SQUEEZE.start) return null;
    const stopped = (this.sqStopped ??= []);
    stopped.length = 0;
    for (const o of field) {
      if (o === this.entry) continue;
      const op = o.physics;
      if (op.ghost || op.onPitLane !== car.onPitLane || op.speed > SQUEEZE.crawl) continue;
      const d = lapDelta(op.trackS, s, L);
      if (d < -12 || d > Math.min(range, SQUEEZE.range)) continue;
      const oi = P.wrap(op.trackIndex < 0 ? 0 : op.trackIndex);
      if (op.speed > SQUEEZE.still && Math.abs(angleDiff(op.yaw, P.heading[oi])) < SQUEEZE.askew) continue; // just slow
      const ext = extentOn(P, oi, op);
      if (d + ext.front < HULL.x0) continue; // already behind us
      stopped.push({ o, d, ext });
    }
    if (!stopped.length) return null;
    // the nearest one our path runs into
    const pathLat = (d) => this.line.latAt(s + d) + this.offset;
    let first = null;
    for (const c of stopped) {
      const at = d => (d < 10 ? car.lateral + (pathLat(d) - car.lateral) * (Math.max(0, d) / 10) : pathLat(d));
      const l = at(c.d);
      // (held up beside it already: in our way as the traffic below judges it, centre to centre,
      // which stops us for a car our path clears, with no plan to get round it)
      const width = 2.6 + (c.o.isPlayer ? 0.4 : 0) + this.style.room;
      const held = car.speed < SQUEEZE.still && Math.abs(car.lateral - c.o.physics.lateral) < width;
      if (((l + HALF_W + SQUEEZE.margin / 2 > c.ext.lo && l - HALF_W - SQUEEZE.margin / 2 < c.ext.hi) || held) && (!first || c.d < first.d)) first = c;
    }
    if (!first) return null;
    // everything stopped around it, and the room between the walls there
    const from = first.d + first.ext.back - SQUEEZE.cluster, to = first.d + first.ext.front + SQUEEZE.cluster;
    const cars = new Set(), spans = [];
    let end = -Infinity;
    for (const c of stopped) {
      if (c.d + c.ext.front < from || c.d + c.ext.back > to) continue;
      cars.add(c.o);
      spans.push([c.ext.lo, c.ext.hi]);
      end = Math.max(end, c.d + c.ext.front);
    }
    let left = Infinity, right = Infinity;
    for (let d = from; d <= to; d += P.ds) {
      const i = P.wrap(Math.round((s + d) / P.ds));
      // (where there's a wall, room is the asphalt and a little over it, up to the wall: a wall some way out can have grass or
      // gravel in front of it, where a car wedges; #206)
      left = Math.min(left, P.openL[i] ? P.hwI[i] + KERB_WIDTH + SQUEEZE.open : Math.min(P.hwI[i] + SQUEEZE.walled, P.wallL[i] - SQUEEZE.edge));
      right = Math.min(right, P.openR[i] ? P.hwI[i] + KERB_WIDTH + SQUEEZE.open : Math.min(P.hwI[i] + SQUEEZE.walled, P.wallR[i] - SQUEEZE.edge));
    }
    spans.sort((a, b) => a[0] - b[0]);
    // the gaps between them, and the one that takes us least far off our path
    const need = 2 * HALF_W + SQUEEZE.margin;
    const want = pathLat(first.d);
    const prev = this.sqPrev && sinceGreen - this.sqPrev.t < 0.5 ? this.sqPrev : null;
    let best = null, lo = -right;
    for (let k = 0; k <= spans.length; k++) {
      const hi = k < spans.length ? spans[k][0] : left;
      if (hi - lo >= need) {
        const lat = Math.max(lo + need / 2, Math.min(hi - need / 2, want));
        // (keep to the gap taken a moment ago: the stopped cars creep and the line's side can flip, and a car that swings
        // from one gap to the other in front of one stopped car wedges against it; #206)
        const score = Math.abs(lat - want) + (prev && Math.abs(lat - prev.lat) > SQUEEZE.sticky.apart ? SQUEEZE.sticky.cost : 0);
        if (!best || score < best.score) best = { lat, lo, hi, slack: hi - lo - need, score };
      }
      if (k < spans.length) lo = Math.max(lo, spans[k][1]);
    }
    const retired = [...cars].some((o) => o.retired);
    this.sqPrev = best ? { lat: best.lat, t: sinceGreen } : null;
    return best ? { d: first.d + first.ext.back, end, cars, retired, ...best } : { d: first.d + first.ext.back, end, cars, retired, blocked: true };
  }

  /**
   * Once a lap, PIT_DECIDE m before the pit lane turns off the track: stop this time? Yes
   * if the tyres won't make the flag (as worn as this driver lets them get) and won't last
   * another lap before they're past the wear it pits at; or for a new front wing.
   */
  considerPit(s, sinceGreen) {
    const e = this.entry, car = e.physics, race = this.race;
    if (this.ratioLap !== e.lap) {
      // as the lap starts the real wear is what wearDist is on average, for a car that works its
      // tyres as hard as the track's average. One that works them harder (traffic, a wide line,
      // a lot of braking) is ahead of it: pitPlan scales by how far, so it stops a lap sooner
      // than the distance alone would say instead of running the set to the end
      this.ratioLap = e.lap;
      let real = 0, dist = 0;
      for (const w of car.wheels) { real = Math.max(real, w.wear); dist = Math.max(dist, w.wearDist); }
      this.wearRatio = dist > WEAR_RATIO_MIN ? Math.max(1, Math.min(WEAR_RATIO_MAX, real / dist)) : 1;
    }
    const g = laneGuide(car.track.pit);
    const dOff = lapDelta(g.offLap, s, car.track.length);
    if (dOff > PIT_DECIDE || dOff < PIT_DECIDE - 250 || this.planLap === e.lap) return;
    this.planLap = e.lap;
    if (sinceGreen < 15 || race.leaderDone || e.retired) return;
    const plan = this.pitPlan(dOff);
    if (!plan) return;
    this.pit = { phase: 'enter', ...plan, served: false };
    e.pitStop.nextCompound = plan.compound;
    e.pitStop.nextWing = plan.wing;
  }

  /** The teammate (sharing the pit box) is in the lane, or has a stop planned this lap. */
  mateBusy() {
    const m = this.entry.mate;
    if (!m || m.retired) return false;
    return !!m.driver?.pit || (m.pitStop && m.pitStop.state !== 'idle') || m.physics.onPitLane;
  }

  /** { compound, wing } for a stop this lap, or null to stay out. dOff: m to the pit lane. */
  pitPlan(dOff) {
    const e = this.entry, car = e.physics, st = this.style, L = car.track.length;
    const left = this.race.laps * L - e.progress - dOff; // m from the stop to the flag
    if (left < 0.4 * L) return null; // nearly there: bring it home
    // the set's wear as if it went evenly round the lap (wearDist, see updateTyreState): the
    // real wear bunches up in the braking and traction zones, so read here, short of the
    // lap's last stretch, it would mislead wherever that stretch is easier or harder on the
    // tyres than the rest. Over a whole lap the two agree.
    let wear = 0;
    for (const w of car.wheels) wear = Math.max(wear, w.wearDist);
    // wear per metre on this set: as measured once it has done a few km, else a guess
    const clean = car.wearRate() / 1000;
    const run = e.progress - this.stintFrom;
    let rate = run > 1500 ? Math.max(clean, wear / run) : clean * TYRE.racingScrub;
    const wing = car.damage.wing[0] + car.damage.wing[1] > 0.6 && left > L;
    const flat = car.damage.leak.some((r) => r > 0) && left > L * 0.4; // a puncture: change the set whatever the wear
    wear = Math.min(1, wear * this.wearRatio);
    rate *= this.wearRatio;
    const pitWear = st.pitWear + this.tyreBias, endWear = st.endWear + this.tyreBias;
    const tyres = wear + rate * (dOff + left) > endWear && wear + rate * (dOff + L) > pitWear;
    if (!tyres && !wing && !flat) return null;
    // the teammate is in, or just decided to come in, and the shared box has room for one: wait a lap
    // if these tyres will last one more before the wear it never goes past (the stops spread out)
    if (!wing && !flat && this.mateBusy() && wear + rate * (dOff + L) < endWear) return null;
    // the compound for the rest of the race: one that needs the fewest stops from here
    // (wear rates in proportion to the compounds' on this track), chosen between those by
    // the style's taste in tyres. A rookie sometimes gets it wrong.
    const per = rate / car.wearRate();
    const stops = (c) => {
      const need = per * car.wearRate(c) * left;
      return need <= endWear ? 0 : Math.ceil(need / pitWear) - 1;
    };
    const fewest = Math.min(...COMPOUND_LIST.map(stops));
    const w = COMPOUND_LIST.map((c, i) => (stops(c) === fewest ? st.tyres[i] + 0.05 : 0));
    let r = this.rand() * w.reduce((a, b) => a + b, 0), i = 0;
    while (i < 2 && (r -= w[i]) > 0) i++;
    let compound = COMPOUND_LIST[i];
    if (this.baseStyle === STYLES.rookie && this.rand() < 0.25) compound = COMPOUND_LIST[Math.floor(this.rand() * 3)];
    return { compound, wing };
  }

  /**
   * Drive a pit stop: across to the pit side and slow for the lane, along the lane under the
   * limiter, into the box and stopped on the marks (the crew holds it), out again and back
   * onto the track. Returns this step's controls, or null once back on the track (or still
   * racing towards the lane).
   */
  pitDrive(field, dt) {
    const e = this.entry, car = e.physics, P = car.track, pit = P.pit, ps = e.pitStop, pt = this.pit;
    const g = laneGuide(pit), L = P.length;
    const s = car.trackS, v = Math.max(0, car.speed);
    const lineLat = this.line.latAt(s);
    const ahead = (d, opV) => (d > 8 ? Math.sqrt(opV ** 2 + 2 * 4 * (d - 8)) : Math.max(0, opV - 2));
    let tgt, vt, look, stopping = false, onLane = false, queued = false; // queued: held up behind a car in the lane
    if (pt.phase === 'enter') {
      const dOff = lapDelta(g.offLap, s, L);
      // into the lane phase only once the car is on the lane: past the turn-off point but still
      // on the track (pushed wide, or turned in too late) it would drive the lane's line down
      // the track side of the pit wall and park level with its box for good
      // Past it and still on the track: the stop is off once the lane is out of reach, behind a
      // pit wall (where only paint separates them, the Nürburgring's last corner, it keeps
      // trying, as a car run wide can still cut back across), or the car is level with its box
      const i = P.wrap(car.trackIndex < 0 ? 0 : car.trackIndex);
      const walled = !(pit.side > 0 ? P.openL : P.openR)[i];
      if (car.onPitLane) pt.phase = 'lane';
      else if (dOff < -g.inLap - PIT_MISS && (walled || g.off - dOff > ps.box.s)) return this.abandonPit('missedEntry');
      else {
        const run = pitRun(v); // race on until this far out, then cross over and brake
        if (dOff > run) return null;
        const latAt = (d) => {
          const k = Math.min(1, Math.max(0, (run - d) / (run - 40)));
          const l = this.line.latAt(s + (dOff - d));
          return l + (g.offLat - l) * k * k * (3 - 2 * k);
        };
        look = 7 + v * 0.28;
        // the cross-over aims for the lane's offset (set by the road's width at the entry), but never
        // past the room the road has where the car is looking: on a stretch narrower than the entry's
        // the target would be over the edge (the width PRs: a wheel on the grass 190 m before the lane)
        const room = this.line.limits(s + look);
        tgt = look < dOff ? P.poseAt(s + look, Math.max(room.right, Math.min(room.left, latAt(dOff - look)))) : pit.poseAt(g.off + look - dOff, 0);
        if (dOff <= 0) {
          // past the turn-off, not on the lane yet: steer into it and slow for its bends as in
          // the lane phase (a long look and the approach speed cut the lane's first bend into
          // the nose of the pit wall: Las Vegas)
          look = 4 + v * 0.3;
          tgt = pit.poseAt(Math.min(pit.length, car.pitS + look), 0);
          onLane = true;
          // Too far round to turn in (off the road on the other side, or late with the lane already well away): at speed
          // it would cross the road at an angle and take the lane's far wall (Miami's entry, #257). Race on, stop next lap.
          const turn = angleDiff(Math.atan2(tgt.x - car.position.x, tgt.z - car.position.z), car.yaw);
          const here = pit.poseAt(Math.min(pit.length, Math.max(0, car.pitS)), 0);
          if (v > PIT_TURN_IN.minSpeed && Math.abs(turn) > PIT_TURN_IN.maxAngle && Math.hypot(here.x - car.position.x, here.z - car.position.z) > PIT_TURN_IN.maxGap) return this.abandonPit('offLine');
        }
        vt = Math.min(this.line.vAt(s + 3 + v * 0.08) * this.pace, g.approach(dOff - 3 - v * 0.08 - PIT_BRAKE_EARLY));
        // and the bends on the way, on the line it takes across to the pit side: tighter than
        // the racing line through a bend towards the lane (Suzuka's and the Nürburgring's
        // entries are on the inside of the last corner), so the line's speed would run it wide
        const grip = (u) => (PARAMS.baseGrip + PARAMS.downforceGrip * u * u) * PIT_CORNER;
        for (let d = 0; d <= Math.min(150, Math.max(0, dOff) + 40); d += 5) {
          const k0 = P.curvature[P.wrap(Math.round((s + d) / P.ds))];
          const l = d < dOff ? latAt(dOff - d) : g.offLat;
          const k = Math.abs(k0 / Math.max(0.2, 1 - k0 * l)); // the offset path's curvature
          if (k < 1e-4) continue;
          let u = 30;
          for (let n = 0; n < 8; n++) u = Math.sqrt(grip(u) / k);
          vt = Math.min(vt, Math.sqrt(u * u + 2 * pitDecel(u) * Math.max(0, d - 3 - v * 0.08)));
        }
        // with a damaged front wing (often what it's coming in for) the car has less grip at the front: slow as when
        // racing (driveNormal). At the full speed an undamaged car takes into the Hungaroring's last corner, the
        // lane's on its outside, a car missing half its wing understeered off onto the grass there, then cut back
        // across the road to the lane, into the cars on it and the lane's wall (#214)
        vt *= 1 - 0.12 * Math.min(1, car.damage.wing[0] + car.damage.wing[1]);
        if (dOff <= 0) vt = Math.min(vt, g.vAt(car.pitS + 2 + v * 0.08));
        // cars ahead in the way: don't run into them. One stopped there (a wreck in the lane's
        // mouth): the stop is off, and the car races on round it (squeezePlan)
        for (const o of field) {
          if (o === e || o.physics.ghost) continue;
          const d = lapDelta(o.physics.trackS, s, L);
          if (d > 3 && d < 70 && Math.abs(o.physics.lateral - latAt(Math.max(0, dOff - d))) < 2.6) {
            if ((o.still ?? 0) > SQUEEZE.stillFor && !o.physics.onPitLane) return this.abandonPit('blockedEntry');
            vt = Math.min(vt, ahead(d, Math.max(0, o.physics.speed)));
          }
        }
      }
    }
    if (pt.phase === 'lane') {
      onLane = true;
      const sl = car.pitS;
      // knocked back out onto the track before the box: the stop is off (see 'enter'). Only
      // on the track's asphalt, with a wall between it and the lane, and not while getting
      // going again: at the lane's mouth the car can be off the lane by the physics' measure
      // and still be at the lane, and where only paint separates them (the Nürburgring's last
      // corner, which a car on worn tyres can slide wide of) it can cut straight back
      const iT = P.wrap(car.trackIndex < 0 ? 0 : car.trackIndex);
      const walledHere = !(pit.side > 0 ? P.openL : P.openR)[iT];
      const onTrack = !car.onPitLane && Math.abs(car.lateral) < P.hwI[iT] + 1 && walledHere && !this.rec;
      pt.offLane = onTrack && !pt.served ? (pt.offLane ?? 0) + dt : 0;
      if (pt.offLane > PIT_LOST) return this.abandonPit('missedEntry');
      // off the lane before the box and going nowhere (dragged along or stopped against the wall between
      // the track and the lane, which the timer above never counts: it is only on the track by the margin):
      // under PIT_OFFLANE.dist m of progress in PIT_OFFLANE.window s is the same lost stop (served or not: past the box in lane terms is not the lane)
      if (!car.onPitLane && !this.rec) {
        const w = (pt.crawl ??= { t: 0, s: sl });
        w.t += dt;
        if (w.t >= PIT_OFFLANE.window) { const moved = sl - w.s; pt.crawl = { t: 0, s: sl }; if (moved < PIT_OFFLANE.dist) return this.abandonPit('missedEntry'); }
      } else pt.crawl = null;
      // back out on the track at the far end: race from here, holding the pit side of the
      // track until up to speed (see REJOIN_SEEN), then merging onto the line gently
      if (sl >= pit.length - 3 || (sl > pit.limitEnd && !car.onPitLane && Math.abs(car.lateral) < P.hwNear(car.trackIndex))) {
        this.pit = null;
        const { left, right } = this.line.limits(s);
        this.offset = this.offsetTarget = Math.max(right, Math.min(left, car.lateral)) - lineLat;
        this.rejoin = { dist: 0 };
        return null;
      }
      const box = ps.box;
      if (ps.state === 'service') return { steer: 0, throttle: 0, brake: 1 };
      if (!pt.served && (ps.state === 'done' || sl > box.s + 2.5)) {
        pt.served = true; // stopped and serviced (or overshot the box: no stop this time)
        if (ps.state === 'done') { this.stintFrom = e.progress; this.fitAt = this.race?.time; this.pitSet = true; }
        else this.missedBox = (this.missedBox ?? 0) + 1;
      }
      // across to the box late: on the fast lane's line until about a box spacing and a quarter before it, so the car drives
      // past the cars in the boxes before its own rather than queueing behind them (#305); the window scales with the
      // circuit's box spacing, and is at least PIT_TURN.min long so a tight lane's turn-in isn't steeper than the lane speed allows
      // (only where the boxes are 23.5 m apart or more: on a tighter lane (Baku 12.9, Zandvoort 17.7, Monaco 18.7, Las Vegas 22.5) a car
      // passing the boxes on the fast lane meets the ones pulling out, with more pit-lane contacts and unsafe releases than the
      // queueing it saves, so the early turn-in stays)
      const wide = pit.garagePitch >= PIT_TURN.wide;
      const turnIn = wide ? Math.max(PIT_TURN.start * pit.garagePitch, PIT_TURN.min) : 50, turnOut = wide ? Math.max(0, Math.min(PIT_TURN.end * pit.garagePitch, turnIn - PIT_TURN.min)) : 12;
      const latAt = (x) => box.lat * (pt.served ? 1 - smooth(box.s + 4, box.s + 40, x) : smooth(box.s - turnIn, box.s - turnOut, x));
      look = 4 + v * 0.3;
      const a = sl + look;
      // but no further across than the lane has room for, both where the car is and where it
      // aims: the working lane in front of the garages opens only 12 m before the first one,
      // so a car aiming for box 0 cut across into the fast lane's outer wall (#40)
      const room = (x) => pit.outerHw(Math.max(0, Math.min(pit.N - 1, Math.round(x / pit.ds)))) - PIT_ROOM;
      const aimLat = (x) => {
        const l = latAt(x);
        return l * pit.outer > 0 ? pit.outer * Math.min(Math.abs(l), room(sl), room(x)) : l;
      };
      tgt = a <= pit.length ? pit.poseAt(a, aimLat(a)) : P.poseAt(pit.exitS + a - pit.length, rejoinLat(P));
      vt = g.vAt(sl + 2 + v * 0.08);
      const dB = box.s - sl;
      if (!pt.served) {
        vt = Math.min(vt, Math.sqrt(2 * PIT_STOP_DECEL * Math.max(0, dB - 0.15)));
        stopping = dB < 25;
        // stopped at the box but not on its marks (a little past them, or crooked): the crew
        // never starts, and the stuck timer leaves a car that means to stop alone. Give up
        // the stop after a few seconds and drive on out (the next lap decides again).
        const waiting = dB < 3 && Math.abs(car.speed) < 0.5 && ps.state !== 'service' && ps.state !== 'done';
        pt.offMarks = waiting ? (pt.offMarks ?? 0) + dt : 0;
        if (pt.offMarks > PIT_MARKS_WAIT) {
          pt.served = true;
          this.missedBox = (this.missedBox ?? 0) + 1;
        }
      }
      // others in the lane: follow the one ahead, and don't pull out of the box in front of
      // one coming down the fast lane, or out of a box behind (still on the garages' side of the
      // fast lane, it was missed, and came up behind at the limiter's speed: #246)
      const me = pit.query(car.position.x, car.position.z, car.pitIndex);
      for (const o of field) {
        const op = o.physics;
        if (o === e || !op.onPitLane || op.ghost) continue;
        const q = pit.query(op.position.x, op.position.z, op.pitIndex);
        const d = q.s - sl;
        if (d > 0 && d < 45) {
          const at = latAt(q.s), r = op.speed < PIT_CRAWL ? laneReach(pit, q, op, REACH) : null;
          const inPath = r ? r.hi > at - HALF_W - PIT_CLEAR && r.lo < at + HALF_W + PIT_CLEAR : Math.abs(q.lateral - at) < 2 * HALF_W + PIT_CLEAR;
          if (inPath) {
            vt = Math.min(vt, ahead(d, Math.max(0, op.speed)));
            if (d < 25) queued = true;
          }
        }
        if (pt.served && dB > -8 && d < 0 && d > -45 && op.speed > 4 && Math.abs(q.lateral) < PIT.hw + PIT.apron && Math.abs(me.lateral) > PIT.hw - 1) {
          vt = 0;
          stopping = true;
        }
      }
    }
    const aim = Math.atan2(tgt.x - car.position.x, tgt.z - car.position.z);
    const err = Math.atan2(Math.sin(aim - car.yaw), Math.cos(aim - car.yaw));
    // stuck (not just stopped where it means to be)
    // (waiting in the queue for the car ahead to be served and gone is not being stuck: respawned, it kept its worn tyres)
    this.queueT = queued ? (this.queueT ?? 0) + dt : 0;
    if (v < 2 && !stopping && ps.state !== 'done' && !(queued && this.queueT < PIT_QUEUE)) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 2);
    if (this.resets && this.stuck > 5) {
      this.stuck = 0;
      this.respawn(field);
      return { steer: 0, throttle: 0, brake: 0 };
    }
    if (!this.resets) {
      const r = this.recover(err, false, dt);
      if (r) return r;
    }
    // stopped and meaning to stay stopped: hold it (the brake pedal at a standstill reverses)
    if (vt < 0.3 && Math.abs(car.speed) < 0.5) return { steer: 0, throttle: 0, brake: 0, hold: true };
    // rolling backwards (shoved back by the car it is held up behind): the brake pedal would
    // select reverse and back it into the lane's wall. Stop it with a little throttle instead (#246)
    if (vt < 0.3 && car.speed < -0.5) return { steer: 0, throttle: Math.min(1, -car.speed / 3), brake: 0 };
    // on the lane's line at full lock and still not turned in: off the throttle until it is, the
    // tyres' grip all going to the turn. Worn tyres coming in, a car opening the throttle on the
    // way out of one of Las Vegas's lane bends at full lock ran wide into the wall (#246)
    const steer = Math.max(-1, Math.min(1, err * 3.5));
    const turning = onLane && v > PIT_CRAWL * 2 && Math.abs(err * 3.5) > 1;
    return {
      steer,
      throttle: v < vt && !turning ? 1 : 0,
      brake: vt < 0.3 ? 1 : v > vt + 0.3 ? Math.min(1, (v - vt) / 1.5) : 0,
    };
  }

  /**
   * Call off the stop under way (it missed the lane, or couldn't stop on its marks): race on
   * from where the car is, merging back onto the line gently. The next lap decides again.
   * Returns null (drive on).
   */
  abandonPit(why) {
    const car = this.entry.physics;
    this[why] = (this[why] ?? 0) + 1;
    this.pit = null;
    this.stuck = 0;
    this.entry.pitStop?.reset();
    const { left, right } = this.line.limits(car.trackS);
    this.offset = this.offsetTarget = Math.max(right, Math.min(left, car.lateral)) - this.line.latAt(car.trackS);
    return null;
  }

  /**
   * The tyres' grip against the mediums the profile was learned on: the compound's, less
   * what the wear has cost as far as this driver allows for it.
   */
  tyreGrip(car) {
    const c = car.compound ?? COMPOUNDS.medium;
    let cold = Infinity;
    for (const w of car.wheels) cold = Math.min(cold, w.temp);
    // the worse axle's wear: braking wears the fronts and traction the rears, and the car
    // only has the grip of its more worn end (both the fade and the cliff below go by it)
    const W = car.wheels;
    const wear = Math.max((W[0].wear + W[1].wear) / 2, (W[2].wear + W[3].wear) / 2);
    // and their temperature, against what a medium would have at the same temperature
    // (hards take longer to come in, softs grip sooner). Below its window a compound with
    // less grip than the medium is driven with extra care: in the races, cold hards slid
    // off far more than that difference alone predicts.
    const lt = TYRE_TEMP.on ? LEARN_TEMP[car.track?.def?.id] : null;
    if (lt) {
      // against the temperature the profile was learned at here: a cooler tread costs its grip whatever the compound
      let r = tempGrip(cold, c.tOpt) / tempGrip(lt[Math.min(lt.length - 1, Math.max(0, Math.floor(car.trackS / 100)))], COMPOUNDS.medium.tOpt);
      if (TYRE_TEMP.cap && r > 1) r = 1;
      let g = c.grip * r;
      if (g > 1) g = 1 + (g - 1) * SOFT_USE;
      const [cl] = TYRE.cliff, u = Math.min(1, Math.max(0, (wear - TYRE_CARE_FROM) / (cl - TYRE_CARE_FROM)));
      // an out-lap caution: a set fitted at a stop starts on blankets (70 C) and the tread comes in over the first lap; until it has, the driver
      // leaves some margin (#249). It is against the compound's own window (the tread's axle that is colder, which is the one that limits the
      // car: the fronts heat under braking and the rears on the throttle, and a wheel's own reading jumps with the brake soak), and it fades
      // out with the time or distance since the stop, whichever runs out first: after that the temperature term above is all the tread's
      // temperature gets. (An absolute 85 C, a set fitted once and the whole race after it, drove every fitted set 10-20% down for good.)
      let caution = 0;
      if (this.pitSet && TYRE_TEMP.caution > 0) {
        const W = car.wheels, axle = Math.min((W[0].temp + W[1].temp) / 2, (W[2].temp + W[3].temp) / 2);
        const gone = Math.max(((this.race?.time ?? 0) - (this.fitAt ?? 0)) / COLD_TIME, (this.entry.progress - (this.stintFrom ?? 0)) / car.track.length);
        caution = TYRE_TEMP.caution * COLD_CAUTION * Math.min(1, Math.max(0, (c.tOpt - COLD_BELOW - axle) / COLD_SPAN)) * Math.max(0, 1 - gone);
      }
      return g * (1 - caution) * (1 - (1 - wearGrip(wear)) * (this.style.tyreCare + (1 - this.style.tyreCare) * u * u * (3 - 2 * u)));
    }
    let warm = tempGrip(cold, c.tOpt) / tempGrip(cold, COMPOUNDS.medium.tOpt);
    if (warm < 1) warm **= 1 + 2 * Math.min(1, Math.max(0, (c.tOpt - 10 - cold) / 25));
    // more grip than a medium: only some of it is used (all of it made the softs runaway
    // leaders, and traffic is where the extra speed hurts)
    if (warm * c.grip > 1) warm = (1 + (warm * c.grip - 1) * SOFT_USE) / c.grip;
    // a driver who doesn't look after their tyres still respects a dying set: the allowance for
    // wear goes to its full loss as the set reaches the cliff, so nobody drives to grip the
    // tyres no longer have (fresh and half-worn sets are unchanged)
    const [cliff] = TYRE.cliff;
    const t = Math.min(1, Math.max(0, (wear - TYRE_CARE_FROM) / (cliff - TYRE_CARE_FROM)));
    const care = this.style.tyreCare + (1 - this.style.tyreCare) * t * t * (3 - 2 * t);
    // a set fitted at a stop starts on blankets (70 C) and comes in over the out-lap: until the
    // tread is up the driver leaves some margin (#249; cold, the fronts wash wide, braking and
    // turning in, and the AI drove them to the grip of a warm set)
    const caution = this.pitSet ? COLD_CAUTION * Math.min(1, Math.max(0, (COLD_FROM - cold) / COLD_SPAN)) : 0;
    return c.grip * warm * (1 - caution) * (1 - (1 - wearGrip(wear)) * care);
  }

  /**
   * No-resets mode: a stuck or spun car gets itself going. It backs away from whatever it
   * is stuck on, steering so the nose swings towards the line, then drives off slowly at
   * up to full lock; facing the wrong way, the two together make a three-point turn and
   * repeat until it points down the track. Each move ends on how far the car has got, not on
   * the wall: a car backing off a wall it's still touching would otherwise stop after a
   * fraction of a metre. After RETIRE_TRIES tries in a row that get it nowhere, it retires
   * (Race parks it). Returns this step's controls, or null to drive.
   */
  recover(err, back, dt) {
    const car = this.entry.physics;
    if (!this.rec) {
      if (this.stuck < 1.5) return null;
      // turn the same way for the whole episode: near 180° the shorter way flips back and
      // forth, and the reverse and forward moves would undo each other. Facing the wrong way,
      // turn towards the side with more room (the nose sweeps away from the nearer wall);
      // and if two tries in a row get nowhere, try the other lock
      if (this.turnDir == null) {
        this.turnDir = back ? this.roomySide() : err >= 0 ? 1 : -1;
        this.recFrom = { x: car.position.x, z: car.position.z, n: 0 }; // where this episode began
      }
      else if (this.lastFailed && this.tries % 2 === 0) this.turnDir = -this.turnDir;
      // back away first only when it's against something or has to turn round
      // (off the road in the gravel, turning round forwards takes a few seconds' creep: backing off first
      // would undo it, so only a wall or a failed move sends it back)
      const reverse = (back && this.roadGap() === 0) || car.wallHit > 0 || this.lastFailed;
      this.rec = { phase: reverse ? 'reverse' : 'forward', t: 0, x: car.position.x, z: car.position.z, px: car.position.x, pz: car.position.z, blocked: 0, gap0: this.roadGap(), ha0: this.headingOff(), mark: 0, markT: 0, closing: false };
    }
    const r = this.rec;
    r.t += dt;
    // blocked: barely moving after the first moments of a move (into a wall, another car)
    r.blocked = r.t > 0.5 && Math.abs(car.speed) < 0.3 ? r.blocked + dt : 0;
    // facing the wrong way: full lock round; otherwise steer for the line (the other lock
    // once a try with it has failed twice)
    const towards = Math.max(-1, Math.min(1, err * 3.5));
    const steer = back ? this.turnDir : this.tries >= 2 && this.lastFailed ? this.turnDir : towards;
    if (r.phase === 'reverse') {
      const backed = Math.hypot(car.position.x - r.px, car.position.z - r.pz);
      if (backed > REC_BACK || r.t > 2.5 || r.blocked > 0.3) {
        r.phase = 'forward';
        r.t = 0;
        r.blocked = 0;
        r.ha0 = this.headingOff();
        r.gap0 = this.roadGap(); // the forward move is judged from here, not from before it backed off
        r.mark = r.gap0;
        r.markT = 0;
        r.closing = false;
      }
      // in reverse the nose swings the opposite way to the steering. The brake key backs
      // the car up once it has stopped; hold it under ~9 km/h backwards.
      return { steer: -steer, throttle: 0, brake: car.speed > -2.5 ? 1 : 0 };
    }
    // off the road in gravel or grass the car can only crawl (a metre or two a second): it counts as going
    // while it closes the gap to the road, by REC_CLOSE m over the move, and keeps its time (REC_CRAWL_T)
    // for as long as it gains a metre every 1.5 s. On the asphalt (gap 0) none of this applies
    const gap = this.roadGap();
    // (progress made while pushing on a wall is no progress: a touch starts the count again from here)
    if (car.wallTouch) {
      r.gap0 = gap;
      r.ha0 = this.headingOff();
      r.mark = gap;
      r.markT = r.t;
      r.closing = false;
    }
    const closed = r.gap0 - gap;
    if (r.t - r.markT >= 1.5) {
      r.closing = r.mark - gap >= 1;
      r.mark = gap;
      r.markT = r.t;
    }
    const swung = r.gap0 > 0 && gap > 0 && r.ha0 - this.headingOff() >= REC_SWING; // nose swung round towards the road's way
    const crawled = closed >= REC_CLOSE || swung;
    const creeping = gap > 0 && (r.closing || crawled || back);
    const going = (car.speed > 6 && !back) || crawled;
    if ((car.speed > 6 && !back) || r.t > (creeping ? REC_CRAWL_T : 4) || r.blocked > 0.4) {
      // a try counts against the car only if it got nowhere (a crawl through gravel is
      // progress, if slow)
      // ... nor shuttling back and forth: tries that each move it (or get it briefly going,
      // only to run into the same wreck again) but leave it where the episode began count as
      // getting nowhere too. The episode ends once it's properly racing again (drive)
      const moved = Math.hypot(car.position.x - r.x, car.position.z - r.z);
      const f = this.recFrom ?? { x: r.x, z: r.z, n: 0 };
      f.n++;
      const shuttling = f.n >= 3 && !crawled && Math.hypot(car.position.x - f.x, car.position.z - f.z) < 8;
      this.lastFailed = (!going && moved < 3) || shuttling;
      this.tries = this.lastFailed ? this.tries + 1 : going ? 0 : this.tries;
      this.rec = null;
      if (this.tries > RETIRE_TRIES) {
        this.entry.retire?.();
        return { steer: 0, throttle: 0, brake: 0 };
      }
      this.stuck = going ? 0 : 1.5; // not going yet: the next try starts at once
      return null;
    }
    return { steer, throttle: car.speed < 8 ? 1 : 0, brake: 0 };
  }

  /** The angle between the car's nose and the way the road runs here (rad, 0..pi). */
  headingOff() {
    const car = this.entry.physics, P = car.track, h = P.heading[P.wrap(car.trackIndex < 0 ? 0 : car.trackIndex)];
    return Math.abs(Math.atan2(Math.sin(h - car.yaw), Math.cos(h - car.yaw)));
  }

  /** How far the car is outside the asphalt (m, 0 on it): what a recovery off the road closes. */
  roadGap() {
    const car = this.entry.physics, P = car.track;
    return Math.max(0, Math.abs(car.lateral) - P.hwNear(P.wrap(car.trackIndex < 0 ? 0 : car.trackIndex)));
  }

  /**
   * Which way (+1 the car's left, -1 its right) has more room to turn the nose into: the
   * distance from the car to the walls on its left and right, in its own frame (track walls
   * either side of the centreline, so a car facing backwards has the track's left on its right).
   */
  roomySide() {
    const car = this.entry.physics, P = car.track, i = P.wrap(car.trackIndex < 0 ? 0 : car.trackIndex);
    const roomL = P.wallL[i] - car.lateral, roomR = P.wallR[i] + car.lateral; // track left / right
    const facing = Math.cos(car.yaw - P.heading[i]) >= 0 ? 1 : -1; // backwards: the sides swap
    return (roomL >= roomR ? 1 : -1) * facing;
  }

  /** Coast and brake to just off the asphalt on the nearer side, stop, and retire. */
  pullOver() {
    const car = this.entry.physics;
    const P = car.track;
    const v = Math.abs(car.speed);
    this.parking ??= { side: car.lateral >= 0 ? 1 : -1 };
    // stopped: or already going backwards (the brake pedal at a standstill selects reverse, and
    // a car only ever under 1 m/s by its signed speed backed off down the run-off for good)
    if (car.speed < 1) {
      this.entry.retire?.();
      return { steer: 0, throttle: 0, brake: 0 };
    }
    const look = 6 + v * 0.3;
    const lim = this.line.limits(car.trackS + look);
    const tgt = P.poseAt(car.trackS + look, this.parking.side > 0 ? lim.left + 1.5 : lim.right - 1.5);
    const aim = Math.atan2(tgt.x - car.position.x, tgt.z - car.position.z);
    const err = Math.atan2(Math.sin(aim - car.yaw), Math.cos(aim - car.yaw));
    return { steer: Math.max(-1, Math.min(1, err * 3)), throttle: 0, brake: v > 12 ? 0.6 : 0.3 };
  }

  /** Company: a car alongside, overlapping us within CROWD_ALONG metres along the road and CROWD_SIDE across it. */
  crowd(field, s) {
    const len = this.entry.physics.track.length;
    const lat = this.entry.physics.lateral;
    for (const o of field) {
      if (o === this.entry || o.physics.ghost || o.retired || o.physics.onPitLane) continue;
      if (Math.abs(lapDelta(o.physics.trackS, s, len)) <= CROWD_ALONG && Math.abs(o.physics.lateral - lat) < CROWD_SIDE) return true;
    }
    return false;
  }

  /** Put a stuck car back on the racing line, a little behind where it was, out of the way. */
  respawn(field) {
    putBack(this.entry.physics, this.line, field, this.entry);
    this.offset = this.offsetTarget = 0;
    this.rejoin = null;
    this.mistake = null; // or it's put back inside the same mistake and repeats it
    this.pit = null; // a stop under way is off; the next lap decides again
    this.planLap = null;
    this.entry.pitStop?.reset();
  }
}

/** How high the marshals' crane has lifted race entry e (m), for drawing it; 0 if it hasn't. */
export function marshalLift(e) {
  if (!e.physics.ghost) return 0;
  const k = Math.min(1, (e.marshal?.lift ?? 0) / MARSHAL.lift);
  return MARSHAL.height * k * k * (3 - 2 * k);
}

/**
 * Car-to-car contacts so far (for scripts/ai-check.mjs): new touches closing at over 1 m/s,
 * and hard ones (> 5 m/s); parts: new touches by the pair of boxes that closed fastest
 * ('wingL>wheelRR', names sorted). step: collideCars() calls so far; each car's touched[i]
 * is the step its box i last touched another car (for the debug overlay). timing: set it to
 * add up the time collideCars() takes in ms (scripts/collision-perf.mjs).
 */
/**
 * Slipstream (#153). A car close behind another on a straight, in its line, has less drag: the
 * leader makes a wake of slower air. The follower's ground drag is multiplied by (1 - cut), where
 * cut = max * exp(-gap / decay) * (lateral fade), the leader is not affected, and nothing else
 * (downforce: dirty air is #162; DRS: #161).
 *
 * The figures: wind-tunnel and CFD work on following Grand Prix cars (Newbon, Sims-Williams &
 * Dominy, SAE 2014-01-0600 / 2017-01-1546, and Newbon's Durham thesis) finds the follower's drag
 * falling by up to 29% at the shortest spacings, with the drag back to its isolated value once
 * the car is more than about half a car width off line; broadcast and fan sources put the tow at
 * 10-15 km/h at the end of a long straight from about a second back. With the car's top speed set
 * by power against drag (v ~ drag^(-1/3)), a 10-12% cut at 40-50 m gives about 3-4% (8-12 km/h
 * at 80 m/s) and a 25% cut at a car length (the draft of a close follow) about 9%.
 *  stepD, lookD: the braking-curve check below looks every stepD m up to lookD m ahead
 *  plan:   share of the speed the tow could give that the AI's target takes up (0: none, the AI cars then gain nothing)
 *  max:    drag cut at touching distance
 *  decay:  m over which the cut falls to 1/e
 *  range:  m behind the leader past which there is none
 *  lat0/lat1: sideways offset (m) up to which the cut is full, and from which there is none
 *  minSpeed: m/s below which there is none (it's for the straights; in a corner the wake isn't behind the car)
 *  align:  cos of the angle between the two cars' headings, at least
 */
export const TOW = { stepD: 20, lookD: 420, plan: 1, max: 0.25, decay: 55, range: 120, lat0: 0.8, lat1: 2.6, minSpeed: 35, align: 0.97 };

/** Set every car's `physics.tow` from the cars ahead of it (once per physics step, before they step). */
export function applyTow(field) {
  for (const f of field) f.physics.tow = 1;
  for (const f of field) {
    const pf = f.physics;
    if (pf.ghost || pf.onPitLane || pf.airborne || f.retired || pf.speed < TOW.minSpeed) continue;
    if (Math.abs(pf.lateral) > pf.track.hwNear(pf.trackIndex) + 0.5) continue; // off the track
    let cut = 0;
    for (const l of field) {
      if (l === f) continue;
      const pl = l.physics;
      if (pl.ghost || pl.onPitLane || pl.airborne || pl.speed < TOW.minSpeed) continue;
      const dx = pf.position.x - pl.position.x, dz = pf.position.z - pl.position.z;
      if (dx * dx + dz * dz > TOW.range * TOW.range) continue;
      const fx = Math.sin(pl.yaw), fz = Math.cos(pl.yaw);
      const back = -(dx * fx + dz * fz); // how far behind the leader's rear (centre to centre, minus nothing)
      if (back < 0 || back > TOW.range) continue;
      const lat = Math.abs(dx * fz - dz * fx);
      if (lat >= TOW.lat1) continue;
      if (Math.cos(pf.yaw - pl.yaw) < TOW.align) continue;
      const c = TOW.max * Math.exp(-Math.max(0, back - 4.5) / TOW.decay) * Math.min(1, (TOW.lat1 - lat) / (TOW.lat1 - TOW.lat0));
      if (c > cut) cut = c;
    }
    pf.tow = 1 - cut;
  }
}

export const CONTACTS = { touches: 0, hard: 0, involving: new Map(), parts: new Map(), launches: 0, rear: 0, rearHard: 0, step: 0, timing: false, ms: 0 };
let stepNo = 0;

/** Car-to-car contact for every pair in the field, once per physics step of dt seconds. */
export function collideCars(field, dt = 1 / 120) {
  CONTACTS.step = ++stepNo;
  const t0 = CONTACTS.timing ? performance.now() : 0;
  for (let a = 0; a < field.length; a++) {
    if (field[a].physics.ghost) continue; // being lifted away by the marshals (Race.marshal)
    for (let b = a + 1; b < field.length; b++) {
      if (field[b].physics.ghost) continue;
      const hit = collidePair(field[a].physics, field[b].physics, dt);
      if (!hit) continue;
      CONTACTS.touches++;
      if (hit > 5) CONTACTS.hard++;
      // a rear-end touch: heading the same way, and the other car mostly ahead or behind rather than beside
      const pa = field[a].physics, pb = field[b].physics;
      const fx = Math.sin(pa.yaw), fz = Math.cos(pa.yaw), dx = pb.position.x - pa.position.x, dz = pb.position.z - pa.position.z;
      if (Math.cos(pa.yaw - pb.yaw) > 0.7 && Math.abs(dx * fx + dz * fz) > 2 * Math.abs(dx * fz - dz * fx)) {
        CONTACTS.rear++;
        if (hit > 5) CONTACTS.rearHard++;
      }
      for (const e of [field[a], field[b]]) CONTACTS.involving.set(e, (CONTACTS.involving.get(e) ?? 0) + 1);
    }
  }
  if (CONTACTS.timing) CONTACTS.ms += performance.now() - t0;
}

// Car-to-car contact response
const CONTACT = {
  e: 0.25, // restitution of a solid contact ...
  bounceSpeed: 1, // ... closing at this speed (m/s) or more; slower ones don't bounce (a rub stays a rub)
  friction: 0.3, // side-to-side friction, as a share of the push (a tap from behind isn't ice)
  sameWay: 0.85, // contacts whose normals are within ~30° of the deepest's share its spin point
  // a wing touching something gives way: it passes on a push of at most this (m/s² on each
  // car, about 0.2 g), and the overlap is left to grow as it crumples ...
  fragileShove: 2,
  // ... up to this (m): then it is bent as far as it goes. Driven in any further, the structure
  // behind it takes the push (the overlap beyond the limit is pushed out like a solid part's),
  // and the wing is damaged by the closing speed at the contact (crush(): wingMin, wingSnap).
  fragileCrush: 0.1,
  wingMin: 2, // m/s of closing (about 7 km/h): a wing crushed past its limit slower than this takes no damage from it
  wingSnap: 14, // m/s (about 50 km/h): driven in at this speed or more it snaps off; between, the damage grows with the speed up to its break level
  wingDeep: 0.02, // m past the limit for the full damage of the speed (less overlap, less)
  fragileHurt: 0.3, // damage a wing does to what it hits, relative to a solid part
  damageScale: 0.8, // closing speed × this, then like a wall impact (cars give a little)
  keep: 6, // a rub: the pair touched within the last few steps ...
  rubSpeed: 1.5, // ... and has not closed at more than this (m/s, at its contact points) since it began: a crash's spin is left alone ...
  rubDamp: 0.7, // ... and the share of the two cars' relative yaw rate their friction takes out each step
  fresh: 60, // steps (0.5 s) apart before a pair's next touch counts as a new one
};
// Launches: a front tyre running into the back of another car's rear tyre. That tyre's back
// face rolls upwards at about the road speed, so the grip between the two tyres pushes the
// riding tyre up: an impulse up at that wheel, a share (grip) of the push between the tyres.
// Ahead of the centre of mass and out to one side, it lifts the nose and that side; the
// wheels still on the road take the rest (CarPhysics.launch resolves the kick against the
// road), so the car pivots up about them. The car in front just takes the wheel-to-wheel
// hit (tyre and suspension damage, some spin), as any solid contact.
const LAUNCH = {
  minClosing: 5, // m/s: the front tyre running into the rear tyre at least this fast
  minOverlap: 0.1, // m of the two tyres' widths lined up across the cars
  behind: 0.7, // the contact's normal within ~45° of the car in front's heading
  grip: 0.25, // tyre-on-tyre friction: the upward impulse as a share of the push between the tyres
  maxKick: 6, // m/s: the upward impulse at most this (as a speed of the whole car)
};
const N_BOX = BOXES.length;
const hullA = {}, hullB = {};
const touching = []; // this step's overlapping box pairs: { i, j, hit } (reused)
// per box of each car: this step's hardest hit, and where it landed (world x, z)
const hitA = { src: new Uint8Array(N_BOX), clos: new Float64Array(N_BOX), depth: new Float64Array(N_BOX), amount: new Float64Array(N_BOX), x: new Float64Array(N_BOX), z: new Float64Array(N_BOX) };
const hitB = { src: new Uint8Array(N_BOX), clos: new Float64Array(N_BOX), depth: new Float64Array(N_BOX), amount: new Float64Array(N_BOX), x: new Float64Array(N_BOX), z: new Float64Array(N_BOX) };
const isSolid = (d) => d.kind !== 'fragile';
const crushed = { depth: 0, nx: 0, nz: 0, px: 0, pz: 0 }; // a wing contact past its crush limit (reused)

/** Velocity of the car's body at world point (px, pz): its CoG's plus its spin about it. */
function pointVel(car, px, pz, out) {
  // a +yaw rotation moves an offset (rx, rz) from the CoG along (rz, -rx)
  out.x = car.vel.x + car.yawRate * (pz - car.position.z);
  out.z = car.vel.z - car.yawRate * (px - car.position.x);
  return out;
}
const va = { x: 0, z: 0 }, vb = { x: 0, z: 0 };

/** A wing that has broken off isn't on the car any more. */
const gone = boxGone;

/**
 * Contact between two cars: a hull test, then every part box against every part box.
 * Solid parts push the cars apart along their single deepest overlap (and spin them from
 * its contact point), so the push holds steady instead of jittering between parts. If only
 * wings touch, a small shove, capped as a force (a wing gives way rather than push), until
 * a wing is crushed past fragileCrush: then the structure behind it takes the push. Each part that touched takes damage from the
 * closing speed across its own overlap.
 * Returns undefined (not touching), or the closing speed of a new touch (0 if it carries on).
 */
function collidePair(A, B, dt) {
  const dx = B.position.x - A.position.x, dz = B.position.z - A.position.z;
  if (dx * dx + dz * dz > 49) return; // further apart than two car lengths
  if (Math.abs((A.height ?? 0) - (B.height ?? 0)) > 3) return; // Suzuka's crossover: one is on the bridge
  if (!boxOverlap(carHull(A, hullA), carHull(B, hullB))) return;
  const ba = carBoxes(A), bb = carBoxes(B);
  let n = 0, solid = null, fragile = null, wheels = false;
  for (let i = 0; i < N_BOX; i++) {
    if (gone(A, ba[i].def)) continue;
    for (let j = 0; j < N_BOX; j++) {
      if (gone(B, bb[j].def)) continue;
      const hit = boxOverlap(ba[i], bb[j]);
      if (!hit) continue;
      const t = (touching[n++] ??= {});
      t.i = i; t.j = j; t.hit = hit;
      if (isSolid(ba[i].def) && isSolid(bb[j].def)) {
        if (!solid || hit.depth > solid.depth) solid = hit;
        wheels = true;
      }
    }
  }
  if (n === 0) return;
  const seen = (A.touches ??= new Map());
  let rec = seen.get(B);
  if (!rec) seen.set(B, (rec = { step: -1e9, peakA: new Float64Array(N_BOX), peakB: new Float64Array(N_BOX), vmax: 0 }));
  const fresh = stepNo - rec.step > CONTACT.fresh;
  if (fresh) { rec.hit = false; rec.vmax = 0; }
  rec.vmax = Math.max(rec.vmax, Math.hypot(B.vel.x - A.vel.x, B.vel.z - A.vel.z)); // the fastest the two came together in this touch (before the wing gave way)
  hitA.amount.fill(0); hitB.amount.fill(0); hitA.src.fill(0); hitB.src.fill(0);
  // Wings: short of their crush limit, they only give the small, capped shove below. Past
  // it, driven in fast they snap off; slowly, each step's crush bends them further, and one
  // still on takes the push of the overlap beyond the limit, like a solid part.
  for (let k = 0; k < n; k++) {
    const { i, j, hit } = touching[k];
    const da = ba[i].def, db = bb[j].def;
    if (isSolid(da) && isSolid(db)) continue;
    const excess = hit.depth - CONTACT.fragileCrush;
    if (excess > 0) {
      // how fast they come together: the fastest in this touch, not what is left once the wing has given way (and the whole
      // relative speed, not just its part across the overlap: a clip at an angle overlaps sideways, along a thin sliver)
      const clos = rec.vmax;
      if (!isSolid(da)) crush(A, da, hitA, i, clos, excess, hit);
      if (!isSolid(db)) crush(B, db, hitB, j, clos, excess, hit);
      if (gone(A, da) || gone(B, db)) continue; // it broke off: nothing left to push
      if (!solid || excess > solid.depth) solid = Object.assign(crushed, hit, { depth: excess });
    } else if (!fragile || hit.depth > fragile.depth) fragile = hit;
  }

  const launch = launchFrom(A, B, ba, bb, n);

  // the parts that touched, and how hard: the closing speed across each overlap, at its
  // contact point (a spinning car's swinging tail hits harder than its centre moves)
  let speed = 0, sx = 0, sz = 0, first = 0;
  const ta = (A.touched ??= new Float64Array(N_BOX).fill(-1e9)), tb = (B.touched ??= new Float64Array(N_BOX).fill(-1e9));
  for (let k = 0; k < n; k++) {
    const { i, j, hit } = touching[k];
    ta[i] = tb[j] = stepNo;
    pointVel(A, hit.px, hit.pz, va);
    pointVel(B, hit.px, hit.pz, vb);
    const closing = Math.max(0, -((vb.x - va.x) * hit.nx + (vb.z - va.z) * hit.nz));
    if (closing > speed) { speed = closing; sx = hit.nx; sz = hit.nz; first = k; }
    const h = damageHit(closing);
    record(hitA, i, h * (isSolid(bb[j].def) ? 1 : CONTACT.fragileHurt), hit);
    record(hitB, j, h * (isSolid(ba[i].def) ? 1 : CONTACT.fragileHurt), hit);
  }

  // push apart along the deepest overlap (solid parts only: a wing short of its limit gives way)
  const c = solid ?? fragile;
  if (!c) return 0; // only wings that just broke off
  const { nx, nz } = c; // from A to B
  const push = solid ? c.depth / 2 : 0;
  A.position.x -= nx * push; A.position.z -= nz * push;
  B.position.x += nx * push; B.position.z += nz * push;
  // where it lands, for the spin: the middle of all the contacts pushing this way, wings
  // too (a rub that touches at the rear wheels and the front wing spins the cars from
  // between them, not from whichever end is deepest this step, which would see-saw them)
  let px = 0, pz = 0, w = 0;
  for (let k = 0; k < n; k++) {
    const { hit } = touching[k];
    if (hit.nx * nx + hit.nz * nz < CONTACT.sameWay) continue;
    if (gone(A, ba[touching[k].i].def) || gone(B, bb[touching[k].j].def)) continue;
    px += hit.px; pz += hit.pz; w++;
  }
  if (w > 0) { px /= w; pz /= w; } else { px = c.px; pz = c.pz; }
  const vr = (B.vel.x - A.vel.x) * nx + (B.vel.z - A.vel.z) * nz; // < 0: closing
  if (vr < 0) {
    const e = CONTACT.e * Math.min(1, -vr / CONTACT.bounceSpeed);
    let j = (-(1 + e) * vr) / 2; // Δv each (equal masses)
    if (!solid) j = Math.min(j, CONTACT.fragileShove * dt);
    A.vel.x -= nx * j; A.vel.z -= nz * j;
    B.vel.x += nx * j; B.vel.z += nz * j;
    const tx = -nz, tz = nx;
    const vt = (B.vel.x - A.vel.x) * tx + (B.vel.z - A.vel.z) * tz;
    const ft = Math.max(-j * CONTACT.friction, Math.min(j * CONTACT.friction, vt / 2));
    A.vel.x += tx * ft; A.vel.z += tz * ft;
    B.vel.x -= tx * ft; B.vel.z -= tz * ft;
    // spin from where the hit lands (off-centre hits turn the car)
    spin(A, px, pz, -nx * j - tx * ft, -nz * j - tz * ft);
    spin(B, px, pz, nx * j + tx * ft, nz * j + tz * ft);
  }

  // a rub: a pair that has been touching, by now one pair of parts and now another (the rear wheels, then a
  // wing tip as the yaw swings it in), keeps rocking the two cars against each other, a yaw see-saw. The touching
  // bodies' friction resists their turning relative to each other, as it would. (An impact, a first touch and a
  // wing pressed on its own are untouched.)
  if (speed >= CONTACT.rubSpeed) rec.hit = true; // an impact: the touch that follows it is not a rub either
  if (wheels && !rec.hit && stepNo - rec.step <= CONTACT.keep) {
    // (weighted by yaw inertia, which follows each car's fuel load: the pair's yaw momentum is kept)
    const ia = A.yawInertia ?? INERTIA, ib = B.yawInertia ?? INERTIA, d = (A.yawRate - B.yawRate) * CONTACT.rubDamp / (ia + ib);
    A.yawRate -= d * ib; B.yawRate += d * ia;
  }
  if (speed > 0) {
    impactSound(A, sx, sz, speed);
    impactSound(B, -sx, -sz, speed);
  }
  // a new touch, not the same one carried over: this pair hasn't touched for half a second
  rec.step = stepNo;
  if (fresh) { rec.peakA.fill(0); rec.peakB.fill(0); }
  damageParts(A, ba, hitA, rec.peakA);
  damageParts(B, bb, hitB, rec.peakB);
  if (launch) {
    launch.car.launch(launch);
    CONTACTS.launches++;
  }
  if (!(fresh && speed > 1)) return 0;
  const pair = [ba[touching[first].i].def.name, bb[touching[first].j].def.name].sort().join('>');
  CONTACTS.parts.set(pair, (CONTACTS.parts.get(pair) ?? 0) + 1);
  return speed;
}

/**
 * A wing crushed `excess` m past its limit while the cars close at `closing` m/s is hit as hard as the speed says: nothing
 * below wingMin, the wing's break level at wingSnap (a half comes off), clean off beyond it, with a sliver of overlap
 * counting for less (wingDeep). It goes in with the other hits of this step (the hardest counts), and damageParts passes on
 * only what a touch adds beyond its hardest so far: a wing leaned on, or pushed again every step, isn't hit again every step.
 */
function crush(car, d, hits, i, closing, excess, hit) {
  if (closing > CONTACT.wingSnap) { // snapped off at once: nothing left to push or hit
    probe.cause = 'snap'; probe.closing = closing; probe.depth = excess;
    if (car.damageOn) car.damage.hitPart(d.part, d.i, 1);
    return;
  }
  const amount = Math.max(0, (closing - CONTACT.wingMin) / (CONTACT.wingSnap - CONTACT.wingMin)) * Math.min(1, excess / CONTACT.wingDeep) * DAMAGE.wingBreak;
  if (amount > hits.amount[i]) { record(hits, i, amount, hit); hits.src[i] = 1; hits.clos[i] = closing; hits.depth[i] = excess; }
}

/**
 * A front wheel of one car running into a rear wheel of the other from behind, fast enough
 * and lined up enough to ride up it: { car, vy, pitchRate, rollRate } for launch(), or null.
 * From the velocities before this step's push.
 */
function launchFrom(A, B, ba, bb, n) {
  let best = null;
  for (let k = 0; k < n; k++) {
    const { i, j, hit } = touching[k];
    const da = ba[i].def, db = bb[j].def;
    if (da.kind !== 'wheel' || db.kind !== 'wheel') continue;
    // which car's front wheel is on which car's rear wheel (wheels: FL FR RL RR)
    let rider, lead, rw, lw, toLead;
    if (da.i < 2 && db.i >= 2) [rider, lead, rw, lw, toLead] = [A, B, ba[i], bb[j], 1];
    else if (db.i < 2 && da.i >= 2) [rider, lead, rw, lw, toLead] = [B, A, bb[j], ba[i], -1];
    else continue;
    if (rider.airborne) continue;
    const fx = Math.sin(lead.yaw), fz = Math.cos(lead.yaw); // the car in front's heading
    // from behind: the push points along the car in front's heading
    if ((hit.nx * fx + hit.nz * fz) * toLead < LAUNCH.behind) continue;
    const closing = (rider.vel.x - lead.vel.x) * fx + (rider.vel.z - lead.vel.z) * fz;
    if (closing < LAUNCH.minClosing) continue;
    // the tyres lined up across the cars (in the car in front's frame)
    const lx = fz, lz = -fx;
    const apart = Math.abs((rw.cx - lw.cx) * lx + (rw.cz - lw.cz) * lz);
    if (rw.hy + lw.hy - apart < LAUNCH.minOverlap) continue;
    if (best && closing <= best.closing) continue;
    // the push between the tyres (Δv each, as collidePair's impulse), and the grip's share of
    // it upwards, at the riding wheel (x forward, y left of the centre of mass)
    const push = ((1 + CONTACT.e) / 2) * closing;
    const kick = Math.min(LAUNCH.maxKick, LAUNCH.grip * push); // J / m
    const d = rw.def, x = (d.x0 + d.x1) / 2, y = (d.y0 + d.y1) / 2;
    best = {
      car: rider,
      closing,
      vy: kick,
      pitchRate: -(kick * PARAMS.mass * x) / PARAMS.pitchInertia, // pushed up ahead of the CoG: nose up
      rollRate: (kick * PARAMS.mass * y) / PARAMS.rollInertia, // pushed up on the left: left up
    };
  }
  return best;
}

/** Keep a box's hardest hit this step, and where it landed. */
function record(hits, i, amount, hit) {
  if (amount <= hits.amount[i]) return;
  hits.amount[i] = amount; hits.x[i] = hit.px; hits.z[i] = hit.pz;
}

/** How hard a hit at this closing speed is for damage (CarDamage.hitPart's amount). */
function damageHit(closing) {
  const v = closing * CONTACT.damageScale;
  return Math.min(1.5, Math.max(0, (v - DAMAGE.minSpeed) / (DAMAGE.fullSpeed - DAMAGE.minSpeed)));
}

/**
 * Damage the car's parts that were hit this step. One touch can last many steps, so each
 * part only takes what this step's hit adds to the hardest it has taken in this touch.
 */
function damageParts(car, boxes, hits, peak) {
  if (!car.damageOn) return;
  const sin = Math.sin(car.yaw), cos = Math.cos(car.yaw);
  for (let i = 0; i < N_BOX; i++) {
    const amount = hits.amount[i];
    if (amount <= peak[i]) continue;
    probe.cause = ['car', 'crush'][hits.src[i]]; probe.closing = hits.clos[i]; probe.depth = hits.depth[i];
    const d = boxes[i].def;
    // where the hit landed, in the car frame: which side, and how far forward
    const rx = hits.x[i] - car.position.x, rz = hits.z[i] - car.position.z;
    const x = rx * sin + rz * cos, y = rx * cos - rz * sin;
    const side = d.i ?? (y >= 0 ? 0 : 1);
    car.damage.hitPart(d.part, side, amount - peak[i], x);
    peak[i] = amount;
  }
}

/** Yaw kick from an impulse (Δv in m/s, world) applied at world point (cx, cz). */
function spin(car, cx, cz, jx, jz) {
  const rx = cx - car.position.x, rz = cz - car.position.z;
  const f = { x: Math.sin(car.yaw), z: Math.cos(car.yaw) }, l = { x: Math.cos(car.yaw), z: -Math.sin(car.yaw) };
  const a = rx * f.x + rz * f.z, b = rx * l.x + rz * l.z; // contact point in the car frame
  // a +yaw rotation moves the point along (a·left − b·forward)
  const arm = (jx * (a * l.x - b * f.x) + jz * (a * l.z - b * f.z));
  car.yawRate += (arm * MASS * 0.5) / INERTIA;
}

/** The impact sound for a car hit towards (nx, nz) at `speed` m/s. */
function impactSound(car, nx, nz, speed) {
  if (speed > car.impact) {
    car.impact = speed;
    car.impactSide = nx * Math.cos(car.yaw) - nz * Math.sin(car.yaw);
  }
}

/**
 * Put a car back on the track, repaired: on the racing line `line` a little behind where it
 * is, clear of the other cars in `field` (race entries), on the same tyres as worn as they
 * were. entry: its race entry, if it's in a race (keeps its progress along the lap right).
 * Returns the distance along the lap it was put at.
 */
export function putBack(car, line, field = [], entry = null) {
  const P = car.track;
  let s = car.trackS - 10;
  for (let tries = 0; tries < 10; tries++) {
    const clear = field.every((o) => o === entry || o.physics.ghost || Math.abs(lapDelta(o.physics.trackS, s, P.length)) > 25);
    if (clear) break;
    s -= 20;
  }
  const pose = P.poseAt(s, line ? line.latAt(s) : 0);
  entry?.respawned(s); // before the reset, which forgets where the car was
  const keep = { compound: car.compound, wear: car.wheels.map((w) => [w.wear, w.wearDist]), fuel: car.fuel };
  car.reset(pose);
  car.compound = keep.compound; // and the same tyres, as worn as they were, and the fuel left
  car.setFuel(keep.fuel);
  car.wheels.forEach((w, i) => ([w.wear, w.wearDist] = keep.wear[i]));
  return s;
}

/** One car in the race: the player's or an AI's. */
export class Entry {
  constructor({ team, physics, isPlayer = false, gridS = 0, seat = 0 }) {
    this.team = team;
    this.seat = seat; // 0 the team's lead driver, 1 its second (src/drivers.js)
    this.racer = team ? racerOf(team, seat) : null; // { name, surname, code, number }; none for a lone car with no team (ai-learn, brake-check)
    this.physics = physics;
    this.isPlayer = isPlayer;
    this.driver = null; // AIDriver for AI cars
    this.progress = gridS; // metres since the start/finish line (negative behind it on the grid)
    this.prevS = null;
    this.lap = 0; // laps started (0 = before the line)
    this.finished = false;
    this.finishTime = null;
    this.retired = false; // no-resets mode: gave up, parked where it stopped
    this.position = 0;
    this.stamps = []; // race time when the car first reached each STAMP metres of progress
  }

  /** Track progress along the lap from the car's new position. */
  track(L, time) {
    const s = this.physics.trackS;
    if (this.prevS !== null) this.progress += lapDelta(s, this.prevS, L);
    this.prevS = s;
    const k = Math.floor((this.progress + STAMP_OFFSET) / STAMP);
    for (let j = this.stamps.length; j <= k; j++) this.stamps[j] = time;
  }

  respawned(s) {
    this.progress += lapDelta(s, this.physics.trackS, this.physics.track.length);
    this.prevS = null;
  }
}

/**
 * Laps for the race-length setting: on a long lap (over 10 km: the Nordschleife's 25 km) it
 * counts laps of a ~5 km circuit, so a race is about as long as elsewhere (3 or 5 -> 1 lap,
 * 10 -> 2, 20 -> 4 on the Nordschleife). Shorter laps race the setting as it is.
 */
export function raceLaps(laps, lapLength) {
  return lapLength > 10000 ? Math.max(1, Math.round((laps * 5000) / lapLength)) : laps;
}

/** Pace ladder: the 2025 constructors' order (TEAMS order), quickest first. */
/**
 * Difficulty levels: the leading team's share of the learned speed profile, how much each
 * team down the 2025 constructors' order gives away, and the range of reaction times at
 * the start. The profile itself is near the car's limit (scripts/ai-learn.mjs learns it at
 * 1.02 of it, so even Expert keeps a little margin in traffic).
 */
export const LEVELS = {
  easy: { brake: 1, top: 0.86, spread: 0.005, reaction: [0.3, 0.6], look: LONG_LOOK },
  normal: { brake: 1, top: 0.885, spread: 0.005, reaction: [0.2, 0.45], look: SHORT_LOOK },
  hard: { brake: 0.8, top: 0.95, spread: 0.004, reaction: [0.15, 0.35], look: SHORT_LOOK },
  expert: { brake: 0.85, top: 0.98, spread: 0.0025, reaction: [0.1, 0.22], look: SHORT_LOOK },
};

/**
 * The share of the speed plan a car of `mass` kg can use around `v` m/s. The plan (and the
 * learned profile) is for PARAMS.mass; a car heavier with fuel grips less per kg, a lighter one
 * more. Downforce's grip per kg goes as 1 / mass, so its corner and braking speeds as
 * mass^-1/2; the tyres' own grip per kg as mass^-0.15 (load sensitivity, peak force ∝
 * load^0.85), so mass^-0.075. Blended by downforce's share of the grip at that speed.
 */
export function massSpeed(mass, v) {
  if (!mass || mass === MASS) return 1;
  const aero = PARAMS.downforceGrip * v * v;
  const share = aero / (PARAMS.baseGrip + aero);
  return (MASS / mass) ** (0.5 * share + 0.075 * (1 - share));
}

/**
 * Pace ladder: the team at `index` in TEAMS order (quickest first) at difficulty `level`; `seat` 1 is the team's second
 * driver (#152), SECOND_SEAT of a step down the ladder slower than its lead (seat 0).
 */
export function teamPace(index, level = 'normal', seat = 0) {
  const L = LEVELS[level] ?? LEVELS.normal;
  return L.top - (index + (seat ? SECOND_SEAT : 0)) * L.spread;
}
/**
 * The second driver's pace gap to the team's lead, as a share of the step between two teams (LEVELS.spread). Half a step
 * makes the 22-car field one even ladder of half steps (lead, second, next team's lead ...): no two cars of the same pace
 * (twins of equal pace swapped places over and over at 22), and the slowest second driver only half a step below the slowest
 * lead. That is 0.25% at Normal and Easy, 0.2% at Hard and 0.125% at Expert: 0.1-0.2 s on a 90 s lap, a real teammate gap,
 * and well inside a style's own spread (corner 0.99-1.015), so a second driver can still beat its lead on the day.
 */
export const SECOND_SEAT = 0.5;

/**
 * The race: the player plus `opponents` AI cars from the other teams. The grid lines up
 * in pace order with the player at the back (or `playerSlot`).
 */
export class Race {
  constructor(path, playerTeam, playerPhysics, teams, { opponents = 10, laps = 5, level = 'normal', playerSlot = null, playerSectors = false, pick = 'first', seed = (Math.random() * 2 ** 31) | 0, chaos = CHAOS_DEFAULT } = {}) {
    this.path = path;
    this.laps = laps;
    this.line = racingLine(path);
    // tyre wear for the race distance: a set of mediums lasts about MEDIUM_LIFE of the race
    // before it reaches the cliff, so softs want a stop (or two) and hards just about go
    // the distance, slowly. A track with its own tyre life (def.tyreLaps, see tyreWearRate)
    // keeps it whatever the distance.
    const raceKm = (laps * path.length) / 1000;
    this.wearScale = path.def?.tyreLaps ? 1
      : Math.min(8, Math.max(0.5, TYRE.cliff[0] / (COMPOUNDS.medium.wear * TYRE.racingScrub * MEDIUM_LIFE * raceKm)));
    playerPhysics.wearScale = this.wearScale;
    // fuel for the race distance: a GP's load, burnt over it (see FUEL in physics.js)
    this.fuel = raceFuel(raceKm);
    Object.assign(playerPhysics, this.fuel);
    this.time = 0;
    this.sinceGreen = 0;
    this.board = new SectorBoard(); // sector bests of every car (purple)
    const rivals = fieldTeams(teams, playerTeam, opponents, pick, seed);
    const n = rivals.length + 1;
    const pSlot = playerSlot ?? n - 1;
    this.teams = teams;
    this.level = level;
    this.entries = [];
    let k = 0;
    const seats = new Map([[playerTeam.id, 1]]); // the next free seat of each team (the player is in seat 0 of theirs)
    const cars = rivals.map((team) => {
      const seat = seats.get(team.id) ?? 0;
      seats.set(team.id, seat + 1);
      return { team, seat };
    });
    // the grid in pace order (teamPace): a team's second car lines up behind its lead, not behind every other team's
    // lead (#152: at 22 the quickest teams' second cars started 11th and up and had half the field to pass on lap 1).
    // Up to 10 AI cars, one per team, this is the order fieldTeams gives
    const rank = (c) => teams.indexOf(c.team) + c.seat * SECOND_SEAT;
    cars.sort((a, b) => rank(a) - rank(b));
    for (let slot = 0; slot < n; slot++) {
      if (slot === pSlot) {
        this.player = new Entry({ team: playerTeam, physics: playerPhysics, isPlayer: true });
        this.player.slot = slot;
        this.entries.push(this.player);
        continue;
      }
      const { team, seat } = cars[k++];
      const physics = new CarPhysics(path, path.gridPose(slot));
      const e = new Entry({ team, physics, seat });
      e.slot = slot;
      physics.wearScale = this.wearScale;
      Object.assign(physics, this.fuel);
      e.pitStop = new PitStop();
      e.pitStop.setBox(path.pit, teams.findIndex((t) => t.id === team.id)); // the team's own box
      e.retire = () => {
        if (e.retired || e.finished) return;
        e.retired = true;
        this.onRetire?.(e);
      };
      this.entries.push(e);
    }
    // sector clocks (src/sectors.js): every AI car's. The player's is the lap timer's (main.js attaches
    // it to this board); `playerSectors` gives the player's entry one too, for the headless checks
    const bounds = sectorBounds(path.def?.id, path.length);
    for (const e of this.entries) if (!e.isPlayer || playerSectors) e.sec = new SectorClock(this.board, path.length, bounds);
    this.deal(seed);
    // a team's two cars (#152): each knows the other, which shares its pit box
    for (const e of this.entries) e.mate = this.entries.find((o) => o !== e && o.team.id === e.team.id) ?? null;
    this.finishOrder = [];
    this.flags = new Flags(this); // yellow flags (src/flags.js)
    this.setChaos(chaos);
    this.reset();
  }

  /**
   * Deal the AI's random setup from `seed`: the driving styles (STYLE_DECK) and starting tyres,
   * reaction times (anywhere in the level's range) and each driver's own random stream (its
   * quirks, its idea of how far tyres go, its mistakes and wobble). The constructor deals from
   * its seed (a script's fixed one plays out the same every run); the game deals afresh on a
   * restart (main.js resetCar), so the same start doesn't play out again. Then reset().
   */
  deal(seed = (Math.random() * 2 ** 31) | 0) {
    this.seed = seed;
    const rand = mulberry32(seed);
    // (reactions from a stream of their own: the styles and tyres a seed deals are as they were)
    const react = mulberry32(seed ^ 0x5bd1e995);
    const ai = this.ai;
    const deck = Array.from({ length: ai.length }, (_, i) => STYLE_DECK[i % STYLE_DECK.length]); // (the first ai.length of it; a field bigger still is dealt round again)
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const pickTyre = (w) => {
      const r = rand();
      return r < w[0] ? COMPOUNDS.soft : r < w[0] + w[1] ? COMPOUNDS.medium : COMPOUNDS.hard;
    };
    const [r0, r1] = (LEVELS[this.level] ?? LEVELS.normal).reaction;
    ai.forEach((e, k) => {
      e.style = STYLES[deck[k] ?? 'balanced'];
      e.physics.compound = pickTyre(e.style.tyres); // kept through resets and respawns
      e.driver = new AIDriver(e, this.line, {
        pace: teamPace(this.teams.indexOf(e.team), this.level, e.seat),
        look: (LEVELS[this.level] ?? LEVELS.normal).look,
        margin: (LEVELS[this.level] ?? LEVELS.normal).brake,
        reaction: r0 + (r1 - r0) * react(),
        seed: e.slot * 7919 + 13 + seed,
        style: e.style,
      });
      e.driver.race = this;
    });
    if (this.chaos !== undefined) this.setChaos(this.chaos);
  }

  /** The AI chaos setting (0..1, see chaosSpread): applies at once, mid-race too. */
  setChaos(c) {
    this.chaos = c;
    const v = chaosSpread(c);
    for (const e of this.entries) if (!e.isPlayer) e.driver.setSpread(v);
  }

  get ai() {
    // (cached: read every frame by main.js and the HUD; entries are fixed once the race is built)
    if (this._ai?.length !== this.entries.length - 1) this._ai = this.entries.filter((e) => !e.isPlayer);
    return this._ai;
  }

  /** Back to the grid. The player's physics is reset by the caller. */
  reset() {
    this.time = 0;
    this.sinceGreen = 0;
    this.board.reset();
    this.finishOrder = [];
    this.leaderDone = false;
    this.flags?.reset();
    this.removeSC();
    for (const e of this.entries) {
      const pose = this.path.gridPose(e.slot);
      if (!e.isPlayer) {
        e.physics.reset(pose);
      }
      // progress starts where the car sits: negative behind the start/finish line, positive ahead
      // of it where the grid's start line is up the straight (TrackPath.gridAt): lap 1 is then the run to the line
      e.progress = this.path.gridS(e.slot); // lap metres, as the car sits (gridPose)
      e.sec?.reset();
      e.prevS = null;
      e.stamps = [];
      e.lap = 0;
      e.finished = false;
      e.finishTime = null;
      e.flagAt = undefined;
      e.retired = false;
      e.marshal = null;
      e.cleared = false;
      e.penalty = 0; // s added to its race time (overtaking or speeding under yellow)
      e.resultIn = false; // its place is final (see onResult)
      e.physics.ghost = false;
      e.stops = 0;
      e.pitStop?.reset();
      if (e.driver) {
        e.driver.pit = null;
        e.driver.planLap = null;
        e.driver.stintFrom = e.progress;
        e.driver.pitSet = false;
        e.driver.gridLat = undefined;
        e.driver.offset = e.driver.offsetTarget = 0;
        e.driver.stuck = 0;
        e.driver.rec = null;
        e.driver.tries = 0;
        e.driver.parking = null;
        e.driver.rejoin = null;
        e.driver.mistake = null;
        e.driver.state = 'normal';
        e.driver.stateT = 0;
      }
    }
    this.rank();
  }

  /** The grid pose of the player's slot. */
  playerGrid() {
    return this.path.gridPose(this.player.slot);
  }

  /**
   * Step every AI car (the player's car is stepped by the caller first), then car-to-car
   * contact, progress and positions. settings.takeover: an AI entry the player is driving
   * with settings.controls instead of its driver.
   */
  stepAI(holding, dt, settings = {}) {
    this.time += dt;
    if (!holding) this.sinceGreen += dt;
    applyTow(this.entries); // (the player's car takes it on its next step, in main.js)
    for (const e of this.entries) {
      if (e.isPlayer) continue;
      const p = e.physics;
      if (settings.damage !== undefined) p.damageOn = settings.damage;
      if (settings.resets !== undefined) e.driver.resets = settings.resets;
      // retired: abandoned where it stopped, brakes on and the engine off. Another car can
      // still shove it (collideCars), and its tyres scrub it to a stop. If it's in the way,
      // the marshals take it away (MARSHAL)
      if (e.retired) {
        if (!e.cleared) p.step({ steer: 0, throttle: 0, brake: 1, parked: true }, dt);
        this.marshal(e, dt);
        continue;
      }
      // finished: cruise round at a gentle pace
      const human = e === settings.takeover;
      let ctl = human ? { ...settings.controls } : e.driver.drive(this.entries, holding ? 0 : this.sinceGreen, dt);
      if (e.finished && !human) {
        ctl.throttle = p.speed < 35 ? ctl.throttle : 0;
      }
      // in its box: the crew holds the car until the stop is done
      if (e.pitStop) {
        ctl = e.pitStop.update(p, ctl, dt);
        if (e.pitStop.released) {
          e.stops++;
          this.onPit?.(e);
        }
      }
      p.step(holding ? { ...ctl, hold: true } : ctl, dt);
    }
    // the safety car: on the line at its own pace, through everything
    if (this.sc) {
      const sc = this.sc;
      sc.physics.step(sc.driver.drive([sc], this.sinceGreen, dt), dt);
    }
    // (not the safety car: it's in the AI's traffic, but its driver doesn't see traffic itself,
    // so it would drive into the wreck it came out for; nothing touches it)
    collideCars(this.entries, dt);
    if (settings.safetyCar !== undefined) this.flags.scOn = settings.safetyCar;
    if (!holding) this.flags.step(dt);
    const L = this.path.length;
    for (const e of this.entries) {
      e.track(L, this.time);
      e.sec?.feed(e.progress, this.time);
      // how long it has stood still (pitDrive: a wreck in the pit lane's mouth)
      e.still = !holding && Math.abs(e.physics.speed) < SQUEEZE.still ? (e.still ?? 0) + dt : 0;
      const lap = Math.floor(e.progress / L) + 1; // lap 1 starts at the line
      if (lap > e.lap && e.progress >= 0) e.lap = lap;
      if (!e.finished && !e.retired && e.progress >= (e.flagAt ?? this.laps * L)) {
        e.finished = true;
        e.finishTime = this.sinceGreen;
        this.finishOrder.push(e);
        if (!this.leaderDone) {
          // the leader has the flag: everyone else finishes the next time they cross the line
          this.leaderDone = true;
          for (const o of this.entries) if (!o.finished && !o.retired) o.flagAt = Math.min(this.laps * L, (Math.floor(o.progress / L) + 1) * L);
        }
        this.rank();
        this.onFinish?.(e, e.position);
      }
    }
    this.rank();
    // a finished car's result stands once no car still running can beat its race time
    // (penalties included) and it owes no place under yellow (src/flags.js): onResult
    for (const e of this.finishOrder) {
      if (e.resultIn || this.sinceGreen <= this.raceTime(e) || this.flags.owes(e)) continue;
      e.resultIn = true;
      this.onResult?.(e, e.position);
    }
  }

  /**
   * The safety car (src/flags.js decides when): a car of its own on the racing line at lap
   * distance s, driven at SC.pace of a road car's speed profile (src/safetyCar.js: the GT's
   * grip, power and brakes) by an AI driver that pays no attention to traffic. It doesn't
   * collide with anyone, and its walls are met with the GT's shape (carShape.js GT_SHAPE). this.sc is a race-entry-like { physics, driver,
   * isSC, team }; this.scField: the entries and it, the traffic the AI drives in.
   */
  spawnSC(s) {
    const P = this.path, pose = P.poseAt(s, this.line.latAt(s));
    const sc = (this.scEntry ??= { isSC: true, team: { id: 'safetycar', name: 'Safety car', ui: { primary: '#ffd400' } }, retired: false, finished: false, respawned() {} });
    if (!sc.physics) {
      sc.physics = new CarPhysics(P, pose);
      sc.physics.shape = GT_SHAPE;
      sc.physics.prevPose = { position: null, yaw: 0, height: 0, shape: GT_SHAPE }; // (CarPhysics.collideWalls' swept pose)
    }
    sc.physics.reset(pose);
    const line = (this.scLine ??= roadCarLine(this.line, P));
    // at its pace from the start: the line's speed there, scaled
    const v = SC.pace * line.vAt(s);
    sc.physics.vel = { x: Math.sin(pose.yaw) * v, z: Math.cos(pose.yaw) * v };
    sc.physics.speed = v;
    sc.physics.damageOn = false;
    sc.driver = new AIDriver(sc, line, { pace: SC.pace, reaction: 0, seed: 7, style: { ...STYLES.smooth, mistakes: 0, wobble: 0 } });
    this.sc = sc;
    this.scField = [...this.entries, sc];
  }

  removeSC() {
    this.sc = null;
    this.scField = null;
  }

  /** Lap distance where the safety car pulls off: the pit lane's mouth (or just before the line). */
  get scPeelS() {
    const pit = this.path.pit;
    return pit ? laneGuide(pit).offLap : this.path.length - 150;
  }

  /** The marshals at a retired car (see MARSHAL). */
  marshal(e, dt) {
    const p = e.physics, m = (e.marshal ??= { still: 0, lift: 0 });
    if (e.cleared) return;
    if (p.ghost) {
      m.lift += dt;
      if (m.lift >= MARSHAL.lift) e.cleared = true;
      return;
    }
    m.still = Math.abs(p.speed) < 0.5 ? m.still + dt : 0;
    const inTheWay = p.onPitLane || Math.abs(p.lateral) < this.path.hwNear(p.trackIndex) + MARSHAL.reach;
    if (m.still > MARSHAL.wait && inTheWay) {
      p.ghost = true;
      this.onMarshal?.(e);
    }
  }

  rank() {
    // by distance covered (a finished car's stops at its flag), so a lapped car that takes the
    // flag first still classifies behind the cars finishing their last lap on the lead lap;
    // cars that finished on the same lap in the order they crossed the line
    const L = this.path.length;
    const dist = (e) => (e.finished ? (e.flagAt ?? this.laps * L) : e.progress);
    const sorted = [...this.entries].sort((a, b) => {
      if (a.retired !== b.retired) return a.retired ? 1 : -1; // retired cars at the bottom
      // on the same lap: by race time, penalties included (src/flags.js)
      if (a.finished && b.finished && dist(a) === dist(b)) return this.raceTime(a) - this.raceTime(b) || this.finishOrder.indexOf(a) - this.finishOrder.indexOf(b);
      return dist(b) - dist(a);
    });
    sorted.forEach((e, i) => (e.position = i + 1));
    this.order = sorted;
  }

  /** A finished car's race time with its penalties (s). */
  raceTime(e) {
    return e.finishTime + (e.penalty ?? 0);
  }

  /** Time gap (s) from `e` back to `ahead`: how long ago `ahead` was where `e` is now. */
  gapTo(e, ahead) {
    const k = Math.floor((e.progress + STAMP_OFFSET) / STAMP);
    const t = ahead.stamps[k];
    return t === undefined ? 0 : Math.max(0, this.time - t);
  }
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
