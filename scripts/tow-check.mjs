// What the slipstream (#153, applyTow in src/ai.js) does, on the longest straight of a track:
//
//   node scripts/tow-check.mjs [track ...]            (default: spa lasvegas suzuka monza jeddah, whichever exist)
//   node scripts/tow-check.mjs --level hard --gaps 15,30,50,80
//   node scripts/tow-check.mjs --brake                the leader brakes at full deceleration at 120 m before the zone: does the follower hit it?
//
// Two cars of the same pace on the racing line at the speed it has at the start of the longest straight; the follower
// (B) starts `gap` m behind the leader (A, bumper to bumper is ~4.5 m less) and both drive the straight. Reported: B's
// top speed on the straight (up to 20 m before the braking zone) behind A, and alone (A 1200 m ahead), and the gap there. With
// --brake A stops driving the line 120 m before the zone and brakes flat out; B's AI does what it does; touches counted.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const valueFlags = new Set(['level', 'gaps']);
const positional = argv.filter((a, i) => !a.startsWith('--') && !valueFlags.has(argv[i - 1]?.slice(2)));
const level = opt('level', 'normal');
const GAPS = opt('gaps', '15,30,50,80').split(',').map(Number);
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, CONTACTS, LEVELS, STYLES, TOW } = await import('../src/ai.js');
const ids = positional.length ? positional : ['spa', 'lasvegas', 'suzuka', 'monza', 'jeddah'].filter((id) => TRACKS.some((t) => t.id === id));
const lv = LEVELS[level];
console.log(`slipstream: max ${TOW.max} at 0 m, decay ${TOW.decay} m, lateral ${TOW.lat0}-${TOW.lat1} m; level ${level}${flag('brake') ? '; leader brakes flat out' : ''}`);

for (const id of ids) {
  const def = TRACKS.find((t) => t.id === id);
  const P = new TrackPath(def);
  const probe = new Race(P, TEAMS[TEAMS.length - 1], new CarPhysics(P, P.gridPose(0)), TEAMS, { opponents: 1, laps: 3, level, seed: 1, chaos: 0 });
  const line = probe.line, L = P.length, step = 5, n = Math.floor(L / step);
  const at = (i) => line.vAt((((i % n) + n) % n) * step);
  // the longest straight: from where the line's speed is 92% of its best to the braking point (a drop of 25 m/s within 200 m)
  let best = null;
  for (let i = 0; i < n; i++) {
    let local = true;
    for (let k = -8; k <= 8; k++) if (at(i + k) > at(i)) local = false;
    if (!local) continue;
    let low = Infinity;
    for (let k = 1; k <= 40; k++) low = Math.min(low, at(i + k));
    if (at(i) - low < 25) continue;
    let back = 0;
    while (back < 300 && at(i - back - 1) >= 0.92 * at(i)) back++;
    if (!best || back > best.back) best = { sB: i * step, back: back * step };
  }
  if (!best) { console.log(`${id}: no straight`); continue; }
  const len = Math.min(best.back, 1000) - 20, s0 = (((best.sB - Math.min(best.back, 1000)) % L) + L) % L;
  const run = (gap, brake) => {
    const player = new CarPhysics(P, P.gridPose(0));
    const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: 1, laps: 4, level, seed: 1, chaos: 0 });
    const A = race.entries.find((e) => !e.isPlayer), B = race.player;
    for (const [e, sd] of [[A, 101], [B, 201]]) {
      e.driver = new AIDriver(e, race.line, { pace: lv.top - 0.03, look: lv.look, margin: lv.brake, reaction: 0, seed: sd, style: { ...STYLES.balanced, mistakes: 0 } });
      e.driver.race = race; e.driver.resets = false; e.driver.considerPit = () => {};
    }
    const place = (e, s) => {
      s = ((s % L) + L) % L;
      const pose = P.poseAt(s, race.line.latAt(s)), v = race.line.vAt(s) * (lv.top - 0.03);
      const q = P.poseAt(s + 2, race.line.latAt(s + 2));
      pose.yaw = Math.atan2(q.x - pose.x, q.z - pose.z);
      e.physics.reset(pose);
      e.physics.speed = v;
      e.physics.vel = { x: Math.sin(pose.yaw) * v, z: Math.cos(pose.yaw) * v };
      for (const w of e.physics.wheels) w.omega = v / w.r;
      e.progress = L + s; e.lap = 1; e.prevS = null; e.stamps = [];
      e.driver.stintFrom = e.progress; e.driver.planLap = 1;
    };
    race.sinceGreen = 60; race.time = 60;
    const s00 = s0;
    place(A, s00 + gap + 4.5); place(B, s00);
    race.rank();
    const dt = 1 / 120, along = (e) => ((((e.physics.trackS - s0) % L) + L) % L + L / 2) % L - L / 2; // metres past s0 (negative before); s0 is where the straight starts (the line is at 92% of its top speed there)
    const before = { t: CONTACTS.touches, h: CONTACTS.hard, r: CONTACTS.rear };
    let t = 0, out = null, vmax = 0, minGap = 1e9, brakingAt = null;
    while (t < 40) {
      const ctlA = brake && along(A) > len - 120 ? { steer: 0, throttle: 0, brake: 1 } : null;
      if (ctlA) { brakingAt ??= t; }
      B.physics.step(B.driver.drive(race.entries, race.sinceGreen, dt), dt);
      if (ctlA) { race.stepAI(false, dt, { resets: false, safetyCar: false, hold: false }); A.physics.step(ctlA, dt); }
      else race.stepAI(false, dt, { resets: false, safetyCar: false });
      t += dt;
      const d = along(A) - along(B);
      if (flag('trace') && Math.round(t * 120) % 60 === 0) console.log(`    t ${t.toFixed(1)} A ${along(A).toFixed(0)} v ${A.physics.speed.toFixed(1)} lat ${A.physics.lateral.toFixed(1)} | B ${along(B).toFixed(0)} v ${B.physics.speed.toFixed(1)} lat ${B.physics.lateral.toFixed(1)} tow ${B.physics.tow.toFixed(3)} state ${B.state}`);
      if (along(B) > 0) { minGap = Math.min(minGap, d); vmax = Math.max(vmax, B.physics.speed); }
      if (!out && along(B) >= len) out = { vB: vmax, vA: A.physics.speed, gap: d, tow: B.physics.tow };
      if (out && (!brake || A.physics.speed < 3 || t > 25)) break;
    }
    return { ...out, vmax, minGap, touches: CONTACTS.touches - before.t, hard: CONTACTS.hard - before.h, rear: CONTACTS.rear - before.r, wall: Math.max(A.physics.wallHit, B.physics.wallHit) };
  };
  console.log(`${id}: straight of ${best.back} m to the braking point at s ${best.sB}`);
  if (!flag('brake')) {
    const alone = run(1200, false);
    console.log(`  alone: ${(alone.vB * 3.6).toFixed(1)} km/h top speed on the straight (${alone.vB.toFixed(1)} m/s)`);
    for (const g of GAPS) {
      const r = run(g, false);
      console.log(`  ${String(g).padStart(3)} m behind: ${(r.vB * 3.6).toFixed(1)} km/h (+${((r.vB - alone.vB) * 3.6).toFixed(1)} km/h, +${(((r.vB / alone.vB) - 1) * 100).toFixed(1)}%), leader ${(r.vA * 3.6).toFixed(1)}, gap there ${r.gap.toFixed(0)} m, tow x${r.tow.toFixed(3)}, touches ${r.touches} (hard ${r.hard}, rear-end ${r.rear})`);
    }
  } else {
    for (const g of GAPS) {
      const r = run(g, true);
      console.log(`  ${String(g).padStart(3)} m behind, leader brakes flat out: touches ${r.touches} (hard ${r.hard}, rear-end ${r.rear}), closest gap ${r.minGap.toFixed(1)} m, wall ${r.wall.toFixed(2)}`);
    }
  }
}
