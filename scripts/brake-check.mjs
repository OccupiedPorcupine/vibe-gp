// How hard and how late does the AI brake, against a car that brakes at full grip at the last moment?
// (#135)
//
//   node scripts/brake-check.mjs [trackId ...]          (default: spa suzuka lasvegas montreal)
//   PACE=0.885 node scripts/brake-check.mjs spa          the AI's pace (default 0.885, the quickest team)
//   ZONES=4 node scripts/brake-check.mjs                 braking zones per track (default 3, the biggest speed drops)
//   BRAKEUSE=0.95 node scripts/brake-check.mjs           override the learned `brake` (what profile() plans with)
//   TRACE=1 node scripts/brake-check.mjs lasvegas       every 0.1 s of each zone: speed, target, pedal
//   NOPACE=1 node scripts/brake-check.mjs                the target speed without the pace scale in the braking zones
//
// A lone AI car (the learned profile, pace wobble off, no traffic) drives a standing start and a
// flying lap. On the flying lap every braking zone (brake pedal over 5%) is measured:
//   - the lift (throttle off) and where the brake goes on, the speed it brakes from and the
//     slowest speed it reaches in the zone (the corner speed it actually takes)
//   - the distance from first brake to that speed, the deceleration (peak over 0.1 s and mean) in g
//   - the pedal: seconds to 95%, share of the zone at 95% or more
// "Ideal": a car on a flat straight strip, up to the same entry speed, brakes at full pedal (ABS
// on, brakes at the AI car's temperature) down to the same corner speed: that distance, and
// the deceleration it makes. "early" is the AI's braking distance less the ideal's: how many metres
// sooner the AI starts braking than it needs to for the corner speed it takes.
import { performance } from 'node:perf_hooks';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { racingLine, AIDriver, Entry, SHORT_LOOK, PACE_A0 } = await import('../src/ai.js');
if (PACE_A0 && process.env.PACEA0) PACE_A0.on = process.env.PACEA0 !== '0';
if (PACE_A0 && process.env.PACECAP) PACE_A0.cap = +process.env.PACECAP; // the pace-aware braking plan (#176)
const { AI_PACE } = await import('../src/tracks/aipace.js');
const { PARAMS, BRAKE_FIT } = await import('../src/physics.js');
const { TYRE } = await import('../src/tyres.js');

const G = 9.81, dt = 1 / 120, KMH = 3.6;
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['spa', 'suzuka', 'lasvegas', 'montreal'];
const PACE = +(process.env.PACE ?? 0.885);
const ZONES = +(process.env.ZONES ?? 3);
const BRAKEUSE = process.env.BRAKEUSE ? +process.env.BRAKEUSE : null;

/** A flat straight strip with a half circle at each end, as scripts/physics-report.mjs uses. */
function stripTrack() {
  const pts = [], len = 12000, r = 300, n = 12;
  for (let x = 0; x <= len; x += 200) pts.push([x, 0]);
  for (let k = 1; k < n; k++) { const a = -Math.PI / 2 + (k / n) * Math.PI; pts.push([len + r * Math.cos(a), r + r * Math.sin(a)]); }
  for (let x = len; x >= 0; x -= 200) pts.push([x, 2 * r]);
  for (let k = 1; k < n; k++) { const a = Math.PI / 2 + (k / n) * Math.PI; pts.push([r * Math.cos(a), r + r * Math.sin(a)]); }
  return new TrackPath({ id: 'brake-strip', name: 'Brake strip', width: 20, points: pts });
}
const STRIP = stripTrack();
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const holdLine = (car, S) => (car.trackIndex < 0 ? 0 : Math.max(-0.2, Math.min(0.2, -0.02 * car.lateral - 0.5 * angleDiff(car.yaw, S.heading[car.trackIndex]))));

/** Full pedal from vIn to vOut (m/s) on the strip: { dist, time, mean, peak } (g), brakes at `temps`. */
function idealStop(vIn, vOut, temps, tyreT) {
  const S = STRIP;
  const car = new CarPhysics(S, S.poseAt(300, 0));
  car.damageOn = false;
  let t = 0;
  while (car.speed < vIn && t < 80) { car.step({ throttle: 1, brake: 0, steer: holdLine(car, S) }, dt); t += dt; }
  if (temps && car.brakeTemp) for (let k = 0; k < temps.length; k++) car.brakeTemp[k] = temps[k];
  if (tyreT) car.wheels.forEach((w, k) => { w.temp = tyreT[k]; }); // the tyres as hot as the AI's were
  const v0 = car.speed;
  let x = car.position.x, z = car.position.z, dist = 0, tb = 0, peak = 0;
  const win = [];
  while (car.speed > vOut && tb < 20) {
    const v = car.speed;
    car.step({ throttle: 0, brake: 1, steer: holdLine(car, S) }, dt);
    tb += dt;
    win.push((v - car.speed) / dt);
    if (win.length > 12) win.shift(); // 0.1 s
    if (win.length === 12) peak = Math.max(peak, win.reduce((a, b) => a + b, 0) / 12 / G);
    dist += Math.hypot(car.position.x - x, car.position.z - z);
    x = car.position.x; z = car.position.z;
  }
  return { dist, time: tb, mean: (v0 - car.speed) / tb / G, peak, vIn: v0 };
}

/** The lone AI's standing start and flying lap, sampled every step of the flying lap. */
function lap(def) {
  const P = new TrackPath(def);
  const learned = AI_PACE[def.id] ? { ...AI_PACE[def.id] } : null;
  if (learned && BRAKEUSE) learned.brake = BRAKEUSE;
  const line = racingLine(P, { learned });
  const L = P.length;
  const car = new CarPhysics(P, P.gridPose(0));
  car.damageOn = false;
  car.wearScale = Math.min(1, 10000 / L);
  const e = new Entry({ physics: car, gridS: -11 });
  e.driver = new AIDriver(e, line, { pace: PACE, reaction: 0, look: SHORT_LOOK });
  e.driver.rand = () => 0.5; // no pace wobble
  if (process.env.NOPACE) e.driver.pace = 1;
  const rec = [];
  let t = 0, started = false, wallFrames = 0, off = 0;
  while (t < Math.max(600, (2 * L) / 15)) {
    const ctl = e.driver.drive([e], 10, dt);
    car.step(ctl, dt);
    e.track(L, t);
    t += dt;
    if (e.progress >= 2 * L) break;
    if (e.progress >= L) {
      if (!started) started = true;
      if (car.wallHit > 0.05) wallFrames++;
      if (['grass', 'gravel', 'runoff'].includes(car.surface)) off += dt;
      rec.push({ s: e.progress - L, v: car.speed, brake: ctl.brake ?? 0, pedal: car.brake, thr: ctl.throttle ?? 0, t, temps: car.brakeTemp ? [...car.brakeTemp] : null, tyreT: car.wheels.map((w) => w.temp), vt: line.vAt(car.trackS) * e.driver.pace });
    }
  }
  return { P, rec, lapTime: rec.length ? rec.at(-1).t - rec[0].t : null, wallFrames, off };
}

/** The braking zones on a lap: brake over 5% (gaps under 0.3 s joined), biggest speed drops first. */
function zonesOf(rec) {
  const zs = [];
  let i = 0;
  const n = rec.length;
  while (i < n) {
    if (rec[i].brake <= 0.05) { i++; continue; }
    let a = i, last = i;
    for (let j = i; j < n && j - last < 36; j++) if (rec[j].brake > 0.05) last = j; // 0.3 s
    i = last + 1;
    // the slowest speed from the first brake to 1 s after the last (end: see below)
    let m = a;
    for (let j = a; j < Math.min(n, last + 120); j++) if (rec[j].v < rec[m].v) m = j;
    // the zone ends where the car first gets within 1 m/s of that slowest speed (it creeps down onto it)
    let e = a;
    while (e < m && rec[e].v > rec[m].v + 1) e++;
    zs.push({ a, last, m: e, drop: rec[a].v - rec[e].v });
  }
  return zs.sort((p, q) => q.drop - p.drop).slice(0, ZONES);
}

function measure(rec, z) {
  const A = rec[z.a], M = rec[z.m];
  const dist = M.s - A.s, time = M.t - A.t;
  const mean = (A.v - M.v) / time / G;
  let peak = 0;
  for (let k = z.a; k + 12 <= z.m; k++) peak = Math.max(peak, (rec[k].v - rec[k + 12].v) / (12 * dt) / G);
  // the lift: the last time before the brake that the throttle was on, and how far back
  let l = z.a;
  while (l > 0 && rec[l].thr < 0.5) l--;
  const lift = A.s - rec[l].s;
  let t95 = null, share = 0, sum = 0;
  for (let k = z.a; k <= z.m; k++) {
    if (t95 === null && rec[k].pedal >= 0.95) t95 = rec[k].t - A.t;
    if (rec[k].pedal >= 0.95) share++;
    sum += rec[k].pedal;
  }
  const cnt = z.m - z.a + 1;
  return { s: A.s, vIn: A.v, vMin: M.v, dist, time, mean, peak, lift, t95, share: share / cnt, pedal: sum / cnt, temps: A.temps, tyreT: A.tyreT, vtAtStart: A.vt, vtMin: M.vt };
}


/**
 * What the car can do against what the AI plans: full-pedal deceleration (g) at each speed on the
 * strip (hot brakes), next to profile()'s model brake * BRAKE_FIT
 * for the default 0.6 and each track's learned value.
 */
function modelTable() {
  const S = STRIP;
  const car = new CarPhysics(S, S.poseAt(300, 0));
  car.damageOn = false;
  let t = 0;
  while (car.speed < 82 && t < 90) { car.step({ throttle: 1, brake: 0, steer: holdLine(car, S) }, dt); t += dt; }
  if (car.brakeTemp) car.brakeTemp.fill(500);
  for (const w of car.wheels) w.temp = car.compound.tOpt; // tyres in their window, as in a race
  // decel at each speed, averaged over samples within +-10 km/h of it, once the pedal is fully on
  const samples = [];
  let tb = 0;
  while (car.speed > 8 && tb < 60) {
    const v = car.speed;
    car.step({ throttle: 0, brake: 1, steer: holdLine(car, S) }, dt);
    tb += dt;
    if (tb > 0.1) samples.push([v * KMH, (v - car.speed) / dt / G]);
  }
  const got = new Map();
  for (const kmh of [290, 250, 200, 150, 100, 50]) {
    const near = samples.filter(([v]) => Math.abs(v - kmh) <= 15);
    got.set(kmh, near.reduce((a, [, d]) => a + d, 0) / Math.max(1, near.length));
  }
  // least-squares fit of g = a0 + a2 * v^2 (v in m/s) over 50..320 km/h
  {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [kmh, d] of samples) if (kmh >= 50 && kmh <= 320) { const x = (kmh / KMH) ** 2; n++; sx += x; sy += d; sxx += x * x; sxy += x * d; }
    const a2 = (n * sxy - sx * sy) / (n * sxx - sx * sx), a0 = (sy - a2 * sx) / n;
    console.log(`physics, full pedal: ${fmt(a0, 2)} g + ${(a2 * 1e3).toFixed(3)}e-3 g/(m/s)^2 * v^2 (fit to ${n} samples)`);
    // BRAKE_FIT (src/physics.js) is what the AI plans with: it must stay within 3% of the physics, at 100 and 300 km/h
    for (const kmh of [100, 300]) {
      const x = (kmh / KMH) ** 2, fit = (a0 + a2 * x) * G, used = BRAKE_FIT.a0 + BRAKE_FIT.a2 * x;
      const drift = used / fit - 1;
      console.log(`BRAKE_FIT at ${kmh} km/h: ${fmt(used / G, 2)} g against the fit's ${fmt(fit / G, 2)} g (${(drift * 100).toFixed(1)}%)`);
      if (Math.abs(drift) > 0.03) { console.log('  FAIL: BRAKE_FIT has drifted from the physics: re-fit it from the line above'); process.exitCode = 1; }
    }
  }
  const model = (k, v) => (k * (BRAKE_FIT.a0 + BRAKE_FIT.a2 * v * v)) / G;
  console.log(`full pedal on the strip (g) against the planned braking: brake * BRAKE_FIT`);
  console.log('km/h   |  physics | plan @0.60 | ' + ids.map((id) => `${id} (${AI_PACE[id]?.brake ?? '--'})`).join(' | '));
  for (const kmh of [290, 250, 200, 150, 100, 50]) {
    const v = kmh / KMH;
    console.log(`${String(kmh).padStart(5)}  | ${fmt(got.get(kmh), 2).padStart(7)}  | ${fmt(model(0.6, v), 2).padStart(8)}   | ` + ids.map((id) => fmt(model(AI_PACE[id]?.brake ?? 0.6, v), 2)).join(' | '));
  }
  console.log(`(brakeDecel ${fmt(PARAMS.brakeDecel / G, 2)} g, downforceGrip ${PARAMS.downforceGrip.toExponential(3)}, muLongScale ${TYRE.muLongScale})\n`);
}

/** The player's full brake (pedal at 100%) on the strip, ABS on and off: 300 to 50 km/h and 200 to 50 km/h. */
function absTable() {
  const S = STRIP;
  const run = (abs, from, to) => {
    const car = new CarPhysics(S, S.poseAt(300, 0));
    car.damageOn = false;
    car.abs = abs;
    let t = 0;
    while (car.speed * KMH < from && t < 90) { car.step({ throttle: 1, brake: 0, steer: holdLine(car, S) }, dt); t += dt; }
    if (car.brakeTemp) car.brakeTemp.fill(500);
    for (const w of car.wheels) w.temp = car.compound.tOpt;
    const v0 = car.speed;
    let tb = 0, x = car.position.x, z = car.position.z, d = 0;
    while (car.speed * KMH > to && tb < 20) {
      car.step({ throttle: 0, brake: 1, steer: holdLine(car, S) }, dt);
      tb += dt;
      d += Math.hypot(car.position.x - x, car.position.z - z);
      x = car.position.x; z = car.position.z;
    }
    return { g: (v0 - car.speed) / tb / G, d };
  };
  for (const [from, to] of [[290, 50], [200, 50]]) {
    const on = run(true, from, to), off = run(false, from, to);
    console.log(`player full brake ${from} -> ${to} km/h: ABS on ${fmt(on.g, 2)} g over ${fmt(on.d, 0)} m, ABS off ${fmt(off.g, 2)} g over ${fmt(off.d, 0)} m`);
  }
}

const fmt = (x, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '--' : x.toFixed(d));
const t0 = performance.now();
modelTable();
absTable();
const all = [];
for (const id of ids) {
  const def = TRACKS.find((t) => t.id === id);
  if (!def) { console.error(`unknown track ${id}`); continue; }
  const { P, rec, lapTime, wallFrames, off } = lap(def);
  if (!rec.length) { console.log(`${id}: no flying lap`); continue; }
  const brakeLearned = AI_PACE[id]?.brake;
  console.log(`\n== ${def.name} (${id}): lone AI, pace ${PACE}${process.env.NOPACE ? ' (target without the pace scale)' : ''}, learned brake ${brakeLearned ?? '--'}${BRAKEUSE ? `, overridden ${BRAKEUSE}` : ''}; flying lap ${fmt(lapTime, 2)} s (wall frames ${wallFrames}, off track ${fmt(off, 1)} s)`);
  console.log('zone @ s | in -> corner km/h | lift->brake m | AI braked m (ideal, early) | mean g (ideal) | peak g (ideal) | pedal: 95% after s, at 95%+ share, mean');
  for (const z of zonesOf(rec)) {
    const a = measure(rec, z);
    const ideal = idealStop(a.vIn, a.vMin, a.temps, a.tyreT);
    if (process.env.TRACE) for (let k = Math.max(0, z.a - 36); k <= z.m; k += 12) console.log(`   t ${(rec[k].t - rec[z.a].t).toFixed(2).padStart(5)} s  v ${(rec[k].v * KMH).toFixed(0).padStart(3)} km/h  target ${(rec[k].vt * KMH).toFixed(0).padStart(3)}  over ${(rec[k].v - rec[k].vt).toFixed(1).padStart(5)} m/s  throttle ${rec[k].thr.toFixed(1)}  pedal cmd ${rec[k].brake.toFixed(2)}  actual ${rec[k].pedal.toFixed(2)}`);
    const row = { id, ...a, ideal, early: a.dist - ideal.dist, gLost: ideal.mean - a.mean };
    all.push(row);
    console.log(
      `${fmt(a.s, 0).padStart(5)}    | ${fmt(a.vIn * KMH, 0).padStart(3)} -> ${fmt(a.vMin * KMH, 0).padStart(3)} | ${fmt(a.lift, 0).padStart(4)} | ${fmt(a.dist, 0).padStart(4)} (${fmt(ideal.dist, 0)}, ${fmt(row.early, 0)} early) | ${fmt(a.mean, 2)} (${fmt(ideal.mean, 2)}) | ${fmt(a.peak, 2)} (${fmt(ideal.peak, 2)}) | ${fmt(a.t95, 2)} s, ${fmt(a.share * 100, 0)}%, ${fmt(a.pedal, 2)}`,
    );
  }
}
if (all.length) {
  const m = (f) => all.reduce((s, r) => s + f(r), 0) / all.length;
  console.log(`\nall ${all.length} zones: AI braked ${fmt(m((r) => r.dist), 0)} m against the ideal ${fmt(m((r) => r.ideal.dist), 0)} m (${fmt(m((r) => r.early), 0)} m early); mean decel ${fmt(m((r) => r.mean), 2)} g against ${fmt(m((r) => r.ideal.mean), 2)} g (${fmt(m((r) => r.gLost), 2)} g lost); peak ${fmt(m((r) => r.peak), 2)} g against ${fmt(m((r) => r.ideal.peak), 2)} g`);
}
console.log(`ran in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
