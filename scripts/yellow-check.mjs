// Yellow flag scenario (src/flags.js): a car stops on the racing line for a while (not
// retired, so the marshals leave it), a yellow comes out in its sector, the field slows
// through it and goes round the stopped car without overtaking each other, and once the car
// gets going again the yellow goes in.
//
//   node scripts/yellow-check.mjs [trackId] [seed] [stopAt s] [stopFor s]
//
// Checks: the yellow is out in the stopped car's sector at once; the cars that come through
// it while it's out slow to the yellow's speed (no speeding penalties); every one of them
// gets past the stopped car; no overtake under it stands (passes are given back or
// penalised); the yellow goes in YELLOW.hold s or so after the car is going again; the race
// is finished.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, raceLaps } = await import('../src/ai.js');
const { YELLOW } = await import('../src/flags.js');

const id = process.argv[2] || 'monaco', seed = +(process.argv[3] ?? 1);
const stopAt = +(process.argv[4] ?? 70), stopFor = +(process.argv[5] ?? 25);
const P = new TrackPath(TRACKS.find((t) => t.id === id));
const player = new CarPhysics(P, P.gridPose(0));
// 5 laps, or about 25 km on a long lap (the Nordschleife: 1), as the game sets it
const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: +(process.env.OPP ?? 10), laps: raceLaps(5, P.length), seed });
player.reset(race.playerGrid());
race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
race.player.driver.race = race;
const L = P.length;
const lapDelta = (a, b) => ((((a - b) % L) + 1.5 * L) % L) - L / 2;
const name = (e) => e.team.name + (e.isPlayer ? '*' : '');
const flags = race.flags;

let stopper = null, stopUntil = 0, sector = -1, outAt, inAt, going;
const log = [];
const before = new Map(); // car -> when it came up behind the stopped car (while it was stopped)
const past = new Set(); // ... and it got by
let worst = 0, worstWho = ''; // the most over the yellow's speed in the stopped car's sector (m/s)
flags.onEvent = (e, kind, info) => log.push(`${race.sinceGreen.toFixed(1)} s  ${kind} ${name(e)}${info?.other ? ` / ${name(info.other)}` : ''}`);
const stats0 = {};

const dt = 1 / 120;
let hold = 3.6;
while (race.finishOrder.length < race.entries.filter((e) => !e.retired).length && race.time < 60 * 20 * Math.max(1, (race.laps * P.length) / 25000)) {
  const holding = hold > 0;
  hold -= dt;
  // the car that stops: the one running fifth at stopAt (on the asphalt), braked to a standstill on the line
  if (!stopper && race.sinceGreen > stopAt) {
    // (one on the asphalt: a car off in a run-off isn't the scenario)
    stopper = race.order.filter((e) => !e.isPlayer && !e.retired && !e.physics.onPitLane && Math.abs(e.physics.lateral) < P.hwNear(e.physics.trackIndex))[4];
    stopUntil = race.sinceGreen + stopFor;
    Object.assign(stats0, flags.stats);
    const drive = stopper.driver.drive.bind(stopper.driver);
    // (braking, it keeps to the line across the road it was on, steered as the AI steers, pure
    // pursuit: braking straight on through a bend can take it off into the run-off, where it's
    // no blockage at all. Not the AI's own drive: that would give up on it, stuck, and retire it)
    const lat = stopper.physics.lateral;
    const keep = (p) => {
      const t = P.poseAt(p.trackS + 7 + Math.max(0, p.speed) * 0.28, lat);
      const aim = Math.atan2(t.x - p.position.x, t.z - p.position.z);
      return Math.max(-1, Math.min(1, Math.atan2(Math.sin(aim - p.yaw), Math.cos(aim - p.yaw)) * 3.5));
    };
    stopper.driver.drive = (...a) => (race.sinceGreen < stopUntil ? { steer: keep(stopper.physics), throttle: 0, brake: 1, parked: true } : drive(...a));
    log.push(`${race.sinceGreen.toFixed(1)} s  ${name(stopper)} stops at s=${stopper.physics.trackS.toFixed(0)} m, lateral ${stopper.physics.lateral.toFixed(1)} m, for ${stopFor} s`);
  }
  const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
  player.step(holding ? { ...ctl, hold: true } : ctl, dt);
  race.stepAI(holding, dt, { resets: false, safetyCar: false }); // (a stop this long brings the safety car out: sc-check)
  if (!stopper || inAt !== undefined) continue;
  const sp = stopper.physics;
  if (outAt === undefined && Math.abs(sp.speed) < YELLOW.stopped) {
    sector = flags.sectorOf(sp.trackS);
    if (flags.until[sector] > flags.time) outAt = race.sinceGreen;
  }
  if (going === undefined && race.sinceGreen > stopUntil && !flags.trouble(stopper)) going = race.sinceGreen; // going again (or out of the way)
  if (outAt !== undefined && !(flags.until[sector] > flags.time)) {
    inAt = race.sinceGreen;
    log.push(`${inAt.toFixed(1)} s  yellow in, sector ${sector}`);
  }
  if (outAt === undefined || inAt !== undefined) continue;
  for (const e of race.entries) {
    if (e === stopper || e.retired || e.finished || e.physics.onPitLane) continue;
    const p = e.physics, d = lapDelta(sp.trackS, p.trackS);
    if (d > 0 && d < 150 && race.sinceGreen < stopUntil && !before.has(e)) before.set(e, race.sinceGreen);
    else if (before.has(e) && d < 0 && d > -150) past.add(e);
    // (a car going after a place it's owed isn't held to the cap: YELLOW.retakePace)
    if (flags.sectorOf(p.trackS) === sector && !flags.owedAhead(e)) {
      const over = p.speed - flags.capAt(p.trackS);
      if (over > worst) (worst = over), (worstWho = name(e));
    }
  }
}

console.log(`${P.def.name}, seed ${seed}: a car stops at ${stopAt} s for ${stopFor} s`);
for (const l of log) console.log(`  ${l}`);
const d = (k) => flags.stats[k] - stats0[k];
// (one that came up behind it in its last 15 s stopped may well still be behind it)
const stuck = [...before].filter(([e, t]) => t < stopUntil - 15 && !past.has(e) && !e.retired && !e.physics.onPitLane).map(([e]) => e);
const checks = [
  ['yellow out', outAt !== undefined && outAt - stopAt < 3, outAt !== undefined ? `in sector ${sector} at ${outAt.toFixed(1)} s` : 'never'],
  ['slowed through it', d('penalties') - d('overtakes') === 0, `worst ${worst.toFixed(1)} m/s over the yellow's speed (${worstWho || '-'}, tolerance ${YELLOW.tolerance}); ${d('speeding')} speeding warnings`],
  ['round the stopped car', past.size > 0 && stuck.length === 0, `${past.size} cars got past it${stuck.length ? `; not: ${stuck.map(name).join(' ')}` : ''}`],
  ['no overtakes kept', d('overtakes') === 0, `${d('passes')} passes, ${d('givenBack')} given back, ${d('overtakes')} penalised`],
  ['yellow in', inAt !== undefined && going !== undefined && inAt - going < YELLOW.hold + 6, inAt !== undefined ? `${inAt.toFixed(1)} s, ${(inAt - (going ?? NaN)).toFixed(1)} s after it got going or out of the way (hold ${YELLOW.hold} s)` : 'never'],
  ['finished', race.finishOrder.length > 0, `${race.finishOrder.length} finished, ${race.entries.filter((e) => e.retired).length} retired, in ${race.sinceGreen.toFixed(0)} s`],
];
let ok = true;
for (const [what, pass, info] of checks) {
  ok &&= pass;
  console.log(`  ${pass ? 'pass' : 'FAIL'}  ${what}: ${info}`);
}
console.log(ok ? 'all yellow flag checks pass' : 'YELLOW FLAG CHECKS FAILED');
process.exitCode = ok ? 0 : 1;
