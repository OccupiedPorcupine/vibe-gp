// Learn each circuit's AI speed profile and write src/tracks/aipace.js.
//
//   node scripts/ai-learn.mjs [trackId ...]     (default: every track)
//   LEGACY=1 SEEDED=1 node scripts/ai-learn.mjs ...    seed from an aipace.js still in the old units (brake as a
//   factor of the old braking model, seg per 20 m of the old uneven sampling's lap metres): converted
//   (brake x 0.7, seg resampled through TrackPath.legacyAt). Used once, for #143 (b).
//   CONVERT_ONLY=1 LEGACY=1 node scripts/ai-learn.mjs ...    only the conversion, no learning
//   CAP=1 SEEDED=1 node scripts/ai-learn.mjs ...   as SEEDED, but no segment climbs past the profile it started from (or 1.02)
//   SEEDED=1 node scripts/ai-learn.mjs <trackId> ...   start from the profile already in
//   aipace.js (a little eased) instead of from 0.94 everywhere: the segments trim only where
//   the current physics gives trouble, and climb from where they were. A cold start stops
//   climbing at the first slide on a segment, which on some tracks leaves it far below the
//   profile it replaced (Monaco +3 s after a physics change)
//
// A lone AI car runs a race-like stint (standing start on fresh tyres, then a flying lap) at
// LEARN_PACE, a little over the fastest race pace, so a race always has some margin.
// First the braking factor is found (the most it can use
// and still lap cleanly), then the corner speed of every AI_SEG-metre segment is scaled:
// up where the car got there at its target speed without sliding, down (with the segments
// leading into it) where it left the track, touched a wall or ran wide. The quickest clean
// lap's profile is kept, with a small safety margin.
import { writeFileSync, readFileSync } from 'node:fs';
// browser-only globals some modules touch at import time
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { racingLine, AIDriver, Entry, LONG_LOOK, AI_SEG, LINE } = await import('../src/ai.js');
// OLDLINE=1: the old smoothed racing line (#206), its profiles in src/tracks/aipace.js; otherwise the minimum-curvature line, profiles in aipaceMc.js
if (process.env.OLDLINE && LINE) LINE.minCurv = false; // the old smoothed line and its profiles (#206)
const { formatTime } = await import('../src/race.js');
const { learnTemps, readLearnTemps, writeLearnTemps } = await import('./lib/learn-temp.mjs');
const MC = !process.env.OLDLINE;
const PACE_FILE = MC ? '../src/tracks/aipaceMc.js' : '../src/tracks/aipace.js';
const AI_PACE = MC ? (await import('../src/tracks/aipaceMc.js')).AI_PACE_MC : (await import('../src/tracks/aipace.js')).AI_PACE;

const OFF = new Set(['grass', 'gravel', 'runoff']);
// LEARN_PACE=0.97 learns a profile that much slower, for a track that races worse than its lone lap
// suggests. The quickest AI (Expert) races at <= 0.98 of the learned profile.
const LEARN_PACE = +(process.env.LEARN_PACE ?? 1.02);
// how far past the asphalt's edge (m) the lone car may run before the lap counts as not clean; a narrow road
// (the Nordschleife's 7-9 m) wants less, since racing cars wander further than the lone one
const WIDE_EDGE = +(process.env.WIDE_EDGE ?? 0.8);
const dt = 1 / 120;
// a trouble counts against the brake share only if the pedal was down within this many seconds before it: one on a stretch the car
// had not braked for (an off-surface at 215 km/h on an easy lap) is the corner scale's or the line's, and bisecting the brake on it
// ran the share to the floor with nothing to do with the brakes (#323)
const BRAKE_BLAME = 1;
const BRAKE_FLOOR = 0.35;

/**
 * Standing start from pole and two laps (cold tyres, then a flying lap); per-segment
 * trouble / headroom over both, and the second lap's time (null if anything wasn't clean).
 */
function lap(P, line, scale, brake) {
  line.profile(scale, brake);
  const L = P.length, K = line.segments;
  const car = new CarPhysics(P, P.gridPose(0));
  car.damageOn = false;
  // the two laps wear the tyres no more than 20 km would: two of the Nordschleife's 25 km laps
  // took a set past the cliff, and the profile learned on the second one was a worn-tyre one
  // (laps up to 10 km are unchanged)
  car.wearScale = Math.min(1, 10000 / L);
  const e = new Entry({ physics: car, gridS: -11 });
  e.driver = new AIDriver(e, line, { pace: LEARN_PACE, reaction: 0, look: LONG_LOOK }); // the look the profiles were learned with (#135)
  e.driver.rand = () => 0.5; // no pace wobble
  const trouble = new Uint8Array(K), headroom = new Uint8Array(K).fill(1), reached = new Uint8Array(K);
  let t = 0, tStart = null, wall = false, lastBrake = -Infinity, brakeTrouble = false; // brakeTrouble: trouble within BRAKE_BLAME s of the pedal being down
  while (t < Math.max(800, (2 * L) / 20)) { // two laps at 20 m/s on average (the Nordschleife's 25 km)
    const ctl = e.driver.drive([e], 10, dt);
    car.step(ctl, dt);
    e.track(L, t);
    t += dt;
    if (e.progress >= L && tStart === null) tStart = t; // the flying lap
    if (e.progress >= 2 * L) break;
    if (e.progress < 0) continue;
    const k = line.segOf(car.trackIndex);
    const vt = line.vAt(car.trackS) * LEARN_PACE;
    const v = car.speed;
    const slide = Math.max(...car.wheels.map((w) => w.slide));
    // ran wide: off the edge of the asphalt (kerbs are fine) or close to a wall
    const i = car.trackIndex;
    const wide = car.lateral > Math.min(P.hwI[i] + WIDE_EDGE, P.wallL[i] - 1.4) || car.lateral < -Math.min(P.hwI[i] + WIDE_EDGE, P.wallR[i] - 1.4);
    // WHY=1: say what first made each segment trouble (surface, wall hit, wide of the edge or a wall, stuck)
    if (process.env.WHY && !trouble[k] && (OFF.has(car.surface) || car.wallHit > 0.05 || wide || e.driver.stuck > 1)) console.log('trouble seg', k, 's', car.trackS.toFixed(0), 'v', (v * 3.6).toFixed(0), 'surface', OFF.has(car.surface), 'wall', car.wallHit > 0.05, 'wide', wide, 'lat', car.lateral.toFixed(2), 'hw', P.hwI[i].toFixed(2), 'wallL', P.wallL[i].toFixed(2), 'wallR', P.wallR[i].toFixed(2), 'stuck', e.driver.stuck > 1);
    if (ctl.brake > 0.1) lastBrake = t;
    if (OFF.has(car.surface) || car.wallHit > 0.05 || wide || e.driver.stuck > 1) { trouble[k] = 1; if (t - lastBrake < BRAKE_BLAME) brakeTrouble = true; }
    if (car.wallHit > 0.05) wall = true;
    if (slide > 1.6) headroom[k] = 0; // a real slide (the steering assist runs the fronts a little past peak anyway)
    if (v > vt * 0.985) reached[k] = 1;
  }
  const done = e.progress >= 2 * L;
  const clean = done && !trouble.some((x) => x);
  return { trouble, headroom, reached, time: clean ? t - tStart : null, done, wall, brakeClean: done && !brakeTrouble };
}

/** An aipace.js entry in the old units as the new ones for P: brake as a share of the physics' braking, seg per 20 true metres. */
function fromLegacy(P, old) {
  const oldK = old.seg.length;
  const K = Math.ceil(P.length / AI_SEG);
  const seg = Array.from({ length: K }, (_, k) => old.seg[Math.min(oldK - 1, Math.floor(P.legacyAt((k + 0.5) * AI_SEG) / AI_SEG))]);
  return { brake: +(old.brake * 0.7).toFixed(3), seg };
}

/** An aipace.js entry with `edges` (non-uniform segments, in true metres) as uniform AI_SEG ones: the segment at each one's centre. */
function fromEdges(P, e) {
  const K = Math.ceil(P.length / AI_SEG);
  const seg = Array.from({ length: K }, (_, k) => {
    const s = (k + 0.5) * AI_SEG;
    let j = 0;
    while (j + 1 < e.edges.length && e.edges[j + 1] <= s) j++;
    return e.seg[j];
  });
  return { brake: e.brake, seg };
}

function learn(def, brakeCap = Infinity) {
  const P = new TrackPath(def);
  let seed = process.env.SEEDED ? AI_PACE[def.id] : null;
  if (seed?.seg && process.env.LEGACY) seed = fromLegacy(P, seed);
  else if (seed?.edges) seed = fromEdges(P, seed); // converted entries have non-uniform segments: resample to uniform ones
  const seeded = seed?.seg ? seed : null;
  const line = racingLine(P, { learned: null });
  const K = line.segments;
  const ones = new Float64Array(K).fill(1);
  // 1. braking: bisect the most it can use and stay clean, with the corners eased off a
  // little so that any trouble is down to the braking
  const easy = new Float64Array(K).fill(0.92);
  let lo = BRAKE_FLOOR, hi = seeded ? Math.min(1.2, seeded.brake / 0.97) : 1.2; // above this the targets assume braking the car can't do, and it overshoots in traffic
  for (let it = 0; it < 8; it++) {
    const mid = (lo + hi) / 2;
    if (lap(P, line, easy, mid).brakeClean) lo = mid; else hi = mid;
  }
  const brake = +(Math.min(lo * 0.97, brakeCap)).toFixed(3);
  const floored = lo <= BRAKE_FLOOR; // no brake share, down to the floor, braked cleanly: a failure to report, not a share to keep
  // 2. corner speed per segment: from a clean start, each segment climbs until it causes
  // trouble; it then drops back and never again goes past just under where that happened
  const scale = seeded ? Float64Array.from(seeded.seg, (x) => x * 0.97) : new Float64Array(K).fill(0.94);
  // CAP=1 (with SEEDED): no segment climbs past the profile it replaces, or 1.02 if that was lower: on a new racing line (#232) the
  // lone lap found whole corners 20-30% faster than before, which a race on worn tyres in traffic cannot hold (off-track time doubled at Hard)
  const ceiling = seeded && process.env.CAP ? Float64Array.from(seeded.seg, (x) => Math.max(+(process.env.CAP_MIN ?? 1.02), x)) : new Float64Array(K).fill(1.8);
  const cut = (k, f) => {
    k = (k + K) % K;
    ceiling[k] = Math.min(ceiling[k], scale[k] * 0.985);
    scale[k] = Math.max(0.7, scale[k] * f);
  };
  let best = { time: lap(P, line, scale, brake).time, scale: Float64Array.from(scale) };
  const base = lap(P, line, ones, brake).time;
  for (let it = 0; it < 60; it++) {
    const r = lap(P, line, scale, brake);
    if (r.time !== null && (best.time === null || r.time < best.time)) best = { time: r.time, scale: Float64Array.from(scale) };
    const was = Float64Array.from(scale);
    for (let k = 0; k < K; k++) {
      if (r.trouble[k]) {
        cut(k, 0.95);
        cut(k - 1, 0.97); // the way in
        cut(k - 2, 0.985);
      }
    }
    for (let k = 0; k < K; k++) {
      if (!r.trouble[k] && scale[k] === was[k] && r.reached[k] && r.headroom[k]) scale[k] = Math.min(ceiling[k], scale[k] * 1.03);
    }
  }
  if (best.time === null) return { id: def.id, brake, seg: null, base, time: null, floored };
  // a little margin, then check it still laps cleanly (shrinking the margin's base if not)
  let seg = Array.from(best.scale, (x) => +(x * 0.985).toFixed(3));
  let check = lap(P, line, seg, brake);
  for (let n = 0; check.time === null && n < 6; n++) {
    seg = seg.map((x, k) => +(check.trouble[k] || check.trouble[(k + 1) % K] ? x * 0.95 : x).toFixed(3));
    check = lap(P, line, seg, brake);
  }
  return { id: def.id, brake, seg: check.time !== null ? seg : null, base, time: check.time, floored };
}

/**
 * A circuit whose brake share let the easy-corner laps through can still have a corner the car cannot be slowed for at the low
 * speed the climbing scales ask of it (a hairpin at the end of a short straight: Bahrain's T9): no clean lap at any scale.
 * The braking is then eased by an eighth and the corners learned again.
 */
function learnRetry(def) {
  let r = learn(def);
  for (let cap = r.brake; !r.seg && cap > 0.45;) {
    cap *= 0.88;
    r = learn(def, cap);
  }
  // A corner the profile started at a healthy speed that ends at the climb's floor (0.7) is one the braking let through with the
  // corners eased but cannot be held once they climb (Istanbul's T8 on the realistic brakes: 220 m at the floor, the car still running
  // wide at 130-150 km/h): the braking is eased by an eighth and the corners learned again, while that happens (#323)
  const start = process.env.SEEDED ? AI_PACE[def.id]?.seg : null;
  const floorHits = (x) => (x.seg && start && start.length === x.seg.length ? x.seg.filter((v, k) => v <= 0.7 && start[k] > 0.8).length : 0);
  // (at most three tries, and the one with the fewest floor segments wins, the highest braking among equals: a segment at the floor for
  // some other reason, Hungaroring's, would otherwise take the share down to 0.44 for nothing)
  let best = r;
  for (let cap = r.brake, n = 0; best.seg && floorHits(best) > 0 && n < 3; n++) {
    cap *= 0.88;
    const t = learn(def, cap);
    if (!t.seg) break;
    console.log(`  ${def.id}: ${floorHits(best)} segments at the floor at brake ${best.brake}; brake ${t.brake} leaves ${floorHits(t)}`);
    if (floorHits(t) < floorHits(best)) best = t;
  }
  r = best;
  return r;
}

const ids = process.argv.slice(2);
const defs = ids.length ? TRACKS.filter((t) => ids.includes(t.id)) : TRACKS;
const learnTemp = {}; // the learner's tread temperature per 100 m on each profile learned in this run (src/tracks/learnTemp.js, see tyreGrip)
const learned = []; // the tracks whose profile was learned in this run (recorded in profilegeo.js with their geometry)
const out = process.env.OUT ? {} : { ...AI_PACE }; // OUT=file.json: only the learned tracks, as JSON (no write to the profiles file)
for (const def of defs) {
  const t0 = performance.now();
  if (process.env.CONVERT_ONLY) { // the old profile in the new units, no learning (LEGACY=1)
    const P = new TrackPath(def), old = AI_PACE[def.id];
    // each old 20 m segment keeps the samples it had: its start in true metres is the first sample whose old lap metre reaches it
    const edges = [];
    for (let k = 0, i = 0; k < old.seg.length; k++) {
      while (i < P.N && P.legacyS[i] < k * AI_SEG - 1e-9) i++;
      edges.push(+(i * P.ds).toFixed(2));
    }
    out[def.id] = { brake: old.brake * 0.7, seg: old.seg, edges }; // full precision: the plan is bit-for-bit main's brake * 0.7
    console.log(`${def.id.padEnd(12)} converted: brake ${out[def.id].brake}, ${edges.length} segments`);
    continue;
  }
  const r = learnRetry(def);
  if (r.floored) process.exitCode = 1;
  if (r.seg) { out[def.id] = { brake: r.brake, seg: r.seg }; learned.push(def); if (MC && !process.env.OUT) learnTemp[def.id] = await learnTemps(def, r.seg, r.brake); } // (uniform 20 m segments: no `edges`)
  console.log(`${def.id.padEnd(12)} brake ${r.brake}  plain ${r.base ? formatTime(r.base) : 'not clean'} -> learned ${r.time ? formatTime(r.time) : 'FAILED (kept old)'}${r.floored ? '  FAILED: braking is not clean at any share (the floor): the trouble is in a braking zone' : ''}  (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
}
if (process.env.OUT) { writeFileSync(process.env.OUT, JSON.stringify(out)); process.exit(0); }
// (a converted brake is printed as the JS number it is: old x 0.7 unrounded)
const body = Object.keys(out).sort().map((id) => `  ${id}: { brake: ${out[id].brake}, seg: [${out[id].seg.join(', ')}]${out[id].edges ? `, edges: [${out[id].edges.join(', ')}]` : ''} },`).join('\n');
const header = readFileSync(new URL(PACE_FILE, import.meta.url), 'utf8').split('export const AI_PACE')[0];
writeFileSync(new URL(PACE_FILE, import.meta.url), `${header}export const ${MC ? 'AI_PACE_MC' : 'AI_PACE'} = {\n${body}\n};\n`);
if (MC && Object.keys(learnTemp).length) writeLearnTemps({ ...(await readLearnTemps()), ...learnTemp });
if (!process.env.CONVERT_ONLY) await (await import('./profile-geo.mjs')).recordProfileGeo(MC ? 'mc' : 'pace', learned);
