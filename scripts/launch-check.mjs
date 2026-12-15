// The start (src/ai.js AIDriver.drive): how hard does the AI launch? Each AI car's 0-100 and
// 0-200 km/h, its distance from its grid spot at 5 s and 10 s, and why it was off the throttle
// in the first 10 s; against the same car from pole on its own, launched flat out (throttle
// held, traction control on, steered for the line as the AI steers: a player's launch) and
// driven by the AI.
//
//   node scripts/launch-check.mjs [tracks=monaco,spa,suzuka,barcelona,montreal] [seeds=1-8]
//   VERBOSE=1: every car's numbers and its lifts, one seed at a time
//
// Off the throttle, why: 'react' (not moving yet: reaction time), 'line' (at its pace on the
// line, or braking for the corner), 'traffic' (below that, held back by a car ahead: the
// following gap, the start's extra gap, no room to pass) with how far ahead and across.
//
// And lap 1, which a harder launch mustn't turn into a pile-up: car-to-car touches, hard
// contacts (> 5 m/s) and launches (a car thrown up off another), the leader's lap time, and
// how many places each car gained or lost from its grid slot (the whole field, player too).
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, raceLaps, massSpeed, CONTACTS } = await import('../src/ai.js');

const tracks = (process.argv[2] || 'monaco,spa,suzuka,barcelona,montreal').split(',');
const [s0, s1] = (process.argv[3] || '1-8').split('-').map(Number);
const seeds = Array.from({ length: (s1 ?? s0) - s0 + 1 }, (_, i) => s0 + i);
const verbose = process.env.VERBOSE === '1';
const dt = 1 / 120, HOLD = 3.6, KMH = 3.6;

/** Per-car launch numbers from a run: t100, t200 (s), d5, d10 (m), lifts { why: s }. */
const blank = () => ({ t100: null, t200: null, d5: null, d10: null, lifts: {}, liftLog: [] });
function track(rec, p, from, t, ctl, why) {
  const L = p.track.length;
  if (rec.t100 === null && p.speed * KMH >= 100) rec.t100 = t;
  if (rec.t200 === null && p.speed * KMH >= 200) rec.t200 = t;
  const d = (((p.trackS - from) % L) + L) % L; // (the grid's back rows start before the line)
  if (rec.d5 === null && t >= 5) rec.d5 = d;
  if (rec.d10 === null && t >= 10) rec.d10 = d;
  if (t < 10 && (ctl.throttle < 1 || ctl.brake > 0)) {
    rec.lifts[why.kind] = (rec.lifts[why.kind] ?? 0) + dt;
    const last = rec.liftLog.at(-1);
    if (last && last.kind === why.kind && t - last.to < 0.1) last.to = t;
    else rec.liftLog.push({ ...why, from: t, to: t });
  }
}
const lapDelta = (L, a, b) => ((((a - b) % L) + 1.5 * L) % L) - L / 2;

/** Why driver d's car (physics p) is off the throttle: from the line target the driver uses. */
function whyLift(race, e, field, t) {
  const p = e.physics, d = e.driver, L = race.path.length;
  if (t < d.reaction) return { kind: 'react' };
  const v = Math.max(0, p.speed), s = p.trackS;
  const vLine = d.line.vAt(s + 3 + v * 0.08);
  const vt = vLine * (d.pace + d.wobble) * massSpeed(p.mass, vLine);
  if (v >= vt - 0.5) return { kind: 'line' };
  // the nearest car ahead in our lane (within a car's width or so across), else the nearest
  let near = null;
  const key = (n) => (Math.abs(n.across) < 2.6 ? 0 : 1000) + n.gap;
  for (const o of field) {
    if (o === e) continue;
    const g = lapDelta(L, o.physics.trackS, s);
    const n = { gap: g, across: o.physics.lateral - p.lateral, who: o.team.name };
    if (g > 0 && g < 80 && (!near || key(n) < key(near))) near = n;
  }
  return near ? { kind: 'traffic', gap: near.gap, across: near.across, who: near.who } : { kind: 'other' };
}

function field(id, seed) {
  const P = new TrackPath(TRACKS.find((t) => t.id === id));
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: 10, laps: raceLaps(5, P.length), seed });
  player.reset(race.playerGrid());
  race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
  race.player.driver.race = race;
  const recs = new Map(race.ai.map((e) => [e, blank()]));
  const from = new Map(); // where each car is at the green (trackS is only set by a step)
  // the controls each AI car is given this step (wrapped, to see them)
  const ctls = new Map();
  for (const e of race.ai) {
    const drive = e.driver.drive.bind(e.driver);
    e.driver.drive = (...a) => {
      const c = drive(...a);
      ctls.set(e, c);
      return c;
    };
  }
  let hold = HOLD;
  while (race.sinceGreen < 10.01) {
    const holding = hold > 0;
    hold -= dt;
    const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    const t = race.sinceGreen;
    const why = new Map(race.ai.map((e) => [e, holding ? null : whyLift(race, e, race.entries, t)]));
    race.stepAI(holding, dt, { resets: false, safetyCar: false });
    if (holding) {
      for (const e of race.ai) from.set(e, e.physics.trackS);
      continue;
    }
    for (const e of race.ai) track(recs.get(e), e.physics, from.get(e), race.sinceGreen, ctls.get(e) ?? { throttle: 0, brake: 1 }, why.get(e));
  }
  // lap 1: on until every car still running has done it (or a minute after the leader)
  const L = P.length, c0 = { touches: CONTACTS.touches, hard: CONTACTS.hard, launches: CONTACTS.launches };
  const grid = new Map(race.entries.map((e) => [e, e.slot]));
  let leaderLap = null;
  while (race.sinceGreen < (leaderLap ?? 300) + 60) {
    const ctl = race.player.driver.drive(race.entries, race.sinceGreen, dt);
    player.step(ctl, dt);
    race.stepAI(false, dt, { resets: false, safetyCar: false });
    if (leaderLap === null && race.entries.some((e) => e.progress >= L)) leaderLap = race.sinceGreen;
    if (race.entries.every((e) => e.retired || e.progress >= L)) break;
  }
  const moved = race.entries.map((e) => race.order.indexOf(e) - grid.get(e));
  const lap1 = {
    touches: CONTACTS.touches - c0.touches,
    hard: CONTACTS.hard - c0.hard,
    launches: CONTACTS.launches - c0.launches,
    leader: leaderLap,
    moved: moved.reduce((a, m) => a + Math.abs(m), 0) / moved.length,
    retired: race.entries.filter((e) => e.retired).length,
  };
  return { race, recs, P, lap1 };
}

/** The car from pole alone: 'flat' (throttle held, tc on, steered for the line) or the AI. */
function solo(id, how) {
  const P = new TrackPath(TRACKS.find((t) => t.id === id));
  const team = TEAMS[0];
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, team, player, TEAMS, { opponents: 0, laps: 1, seed: 1, playerSlot: 0 });
  player.reset(race.playerGrid());
  const d = new AIDriver(race.player, race.line, { pace: teamPace(0), reaction: 0, seed: 5 });
  d.race = race;
  const rec = blank();
  let from = null;
  let hold = HOLD;
  while (race.sinceGreen < 10.01) {
    const holding = hold > 0;
    hold -= dt;
    let ctl = d.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    if (how === 'flat') ctl = { ...ctl, throttle: 1, brake: 0, tc: true };
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    race.stepAI(holding, dt, {});
    if (holding) from = player.trackS;
    else track(rec, player, from, race.sinceGreen, ctl, { kind: how === 'flat' ? 'flat' : 'line' });
  }
  return rec;
}

const f1 = (x) => (x === null ? '  -  ' : x.toFixed(2).padStart(5));
const f0 = (x) => (x === null ? '  - ' : x.toFixed(0).padStart(4));
console.log('t100 / t200: s from the green to 100 / 200 km/h; d5 / d10: m covered at 5 / 10 s; off the throttle in the first 10 s, s by why');
for (const id of tracks) {
  const flat = solo(id, 'flat'), alone = solo(id, 'ai');
  console.log(`\n${id}: pole alone, flat out  t100 ${f1(flat.t100)}  t200 ${f1(flat.t200)}  d5 ${f0(flat.d5)}  d10 ${f0(flat.d10)}`);
  console.log(`${' '.repeat(id.length)}  pole alone, the AI    t100 ${f1(alone.t100)}  t200 ${f1(alone.t200)}  d5 ${f0(alone.d5)}  d10 ${f0(alone.d10)}  off ${Object.entries(alone.lifts).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ') || '-'}`);
  const all = [], byRow = new Map(), laps1 = [];
  for (const seed of seeds) {
    const { race, recs, lap1 } = field(id, seed);
    laps1.push(lap1);
    if (verbose) console.log(`  seed ${seed} lap 1: leader ${f1(lap1.leader)} s, touches ${lap1.touches} (hard ${lap1.hard}), launches ${lap1.launches}, places moved ${lap1.moved.toFixed(2)} per car, retired ${lap1.retired}`);
    for (const [e, r] of recs) {
      all.push(r);
      const row = Math.floor(e.slot / 2);
      (byRow.get(row) ?? byRow.set(row, []).get(row)).push(r);
      if (verbose) console.log(`  seed ${seed} P${e.slot + 1} ${e.team.name.padEnd(13)} react ${e.driver.reaction.toFixed(2)}  t100 ${f1(r.t100)} t200 ${f1(r.t200)} d5 ${f0(r.d5)} d10 ${f0(r.d10)}  ${r.liftLog.map((l) => `${l.kind}${l.gap ? ` (${l.who} ${l.gap.toFixed(0)} m ahead, ${l.across.toFixed(1)} m across)` : ''} ${l.from.toFixed(1)}-${l.to.toFixed(1)}`).join('; ')}`);
    }
  }
  const mean = (l, k) => { const x = l.map((r) => r[k]).filter((v) => v !== null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };
  const off = (l) => { const o = {}; for (const r of l) for (const [k, v] of Object.entries(r.lifts)) o[k] = (o[k] ?? 0) + v / l.length; return Object.entries(o).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ') || '-'; };
  console.log(`${' '.repeat(id.length)}  the field, mean      t100 ${f1(mean(all, 't100'))}  t200 ${f1(mean(all, 't200'))}  d5 ${f0(mean(all, 'd5'))}  d10 ${f0(mean(all, 'd10'))}  off ${off(all)}`);
  for (const [row, l] of [...byRow].sort((a, b) => a[0] - b[0])) console.log(`${' '.repeat(id.length)}    row ${row + 1}             t100 ${f1(mean(l, 't100'))}  t200 ${f1(mean(l, 't200'))}  d5 ${f0(mean(l, 'd5'))}  d10 ${f0(mean(l, 'd10'))}  off ${off(l)}`);
  const sum = (k) => laps1.reduce((a, r) => a + r[k], 0);
  console.log(`${' '.repeat(id.length)}  lap 1, ${laps1.length} races: touches ${sum('touches')} (hard ${sum('hard')}), launches ${sum('launches')}, retired ${sum('retired')}; leader's lap ${f1(mean(laps1, 'leader'))} s; places moved ${(sum('moved') / laps1.length).toFixed(2)} per car`);
}
