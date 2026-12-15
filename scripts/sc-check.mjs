// Safety car scenario (src/flags.js): a car stops on the racing line and stays there (not
// retired, so the marshals don't take it), the safety car comes out, the field queues behind
// it, and once the car gets going again the safety car comes in and racing resumes.
//
//   node scripts/sc-check.mjs [trackId] [seed] [stopAt s] [stopFor s]   (OPP=n: n opponents, default 10)
//
// Checks: it deploys; the field queues up behind it (the leader close behind it, and the
// running cars in a chain); no overtake under it stands (passes of cars still racing, the
// safety car included, are given back at once or penalised); the running order at the restart is the order it went out with
// (cars that pitted or stopped aside), but for the passes the flags allow (of a car crawling,
// off in trouble or that brought a yellow out: flags.passable); the green comes and the race is finished.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, raceLaps } = await import('../src/ai.js');
const { SC, YELLOW, queuedTo, queueFormed } = await import('../src/flags.js');

const id = process.argv[2] || 'monaco', seed = +(process.argv[3] ?? 1);
const stopAt = +(process.argv[4] ?? 70), stopFor = +(process.argv[5] ?? 30);
const P = new TrackPath(TRACKS.find((t) => t.id === id));
const player = new CarPhysics(P, P.gridPose(0));
// 5 laps, or about 25 km on a long lap (the Nordschleife: 1), as the game sets it
const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: +(process.env.OPP ?? 10), laps: raceLaps(5, P.length), seed });
player.reset(race.playerGrid());
race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
race.player.driver.race = race;
const L = P.length;
const lapDelta = (a, b) => ((((a - b) % L) + 1.5 * L) % L) - L / 2;
const name = (e) => (e.isSC ? 'SC' : e.team.name + (e.isPlayer ? '*' : ''));

let stopper = null, stopUntil = 0;
const log = [];
const at = {}; // race time of each phase
let orderOut = null, stopsOut = null, queue = null, passes0 = 0, penalties0 = 0, orderGreen = [];
// the flags' counts once the places taken under it have had their time to be given back after
// the green (later yellows are yellow-check's business)
let after = null;
const counts = () => ({ passes: race.flags.stats.passes, givenBack: race.flags.stats.givenBack, penalties: race.flags.stats.penalties, owing: race.flags.owe.size });
/** Running cars on the track in road order, from the leader on the road: the stopped car
 *  only once it's going again (as flags.js's queue counts it). */
const running = () => race.order.filter((e) => !e.retired && !e.finished && !(e === stopper && (race.sinceGreen < stopUntil || e.still > 1)));
race.flags.onEvent = (e, kind, info) => {
  const t = race.sinceGreen.toFixed(1);
  if (!e) {
    log.push(`${t} s  ${kind}`);
    // (the first safety car is the one for the stopped car: a later one, for something else, isn't judged)
    if (at[kind] !== undefined || (kind !== 'sc' && at.green !== undefined)) return;
    at[kind] = race.sinceGreen;
    if (kind === 'sc') {
      orderOut = running().map(name);
      stopsOut = new Map(race.entries.map((x) => [x, x.stops]));
      passes0 = race.flags.stats.passes;
      penalties0 = race.flags.stats.penalties;
    }
    if (kind === 'green') orderGreen = running().map(name);
    if (kind === 'scIn') {
      // the queue behind the safety car: each running car's gap to the car in front on the road
      // (the cars flags.queued counts, not running() again: that leaves out a stopped car only while it's the one that stopped)
      const cars = race.flags.queueCars(L).map((c) => ({ x: c.e, d: c.d }));
      queue = cars.map((c, i) => ({ name: name(c.x), gap: c.d - (i ? cars[i - 1].d : 0), v: c.x.physics.speed }));
      queue.forEach((q) => (q.close = queuedTo(q.gap, q.v)));
    }
    return;
  }
  log.push(`${t} s  ${kind} ${name(e)}${info?.other ? ` / ${name(info.other)}` : ''}`);
};

// Passes under it that the flags allow (of a car crawling, in trouble or that brought a yellow
// out: flags.passable), applied to the order it came out in: that's the order to keep
let ordered = null, allowed = 0;
const allowedPasses = []; // [by, of] names, applied to the order out once the cars that pitted are left out
const pitted = new Set(); // cars in the pit lane at some point between the safety car and the green: they
// rejoin where the pit stop puts them (the pit lane is open, and passes there aren't judged)
const watchPasses = () => {
  const now = running().filter((x) => !x.physics.onPitLane);
  if (!ordered) {
    ordered = now;
    return;
  }
  for (let i = 0; i < now.length; i++) for (let j = i + 1; j < now.length; j++) {
    const by = now[i], of = now[j], was = ordered.indexOf(by), wasOf = ordered.indexOf(of);
    if (was < 0 || wasOf < 0 || was < wasOf || !race.flags.passable(of, by)) continue;
    allowed++;
    log.push(`${race.sinceGreen.toFixed(1)} s  ${name(by)} passes ${name(of)} (allowed: ${of.physics.speed.toFixed(0)} m/s, ${Math.abs(of.physics.lateral).toFixed(0)} m off the centre line${race.flags.trouble(of) ? ', ' + race.flags.trouble(of) : ''})`);
    allowedPasses.push([name(by), name(of)]);
  }
  ordered = now;
};

const dt = 1 / 120;
let hold = 3.6;
while (race.finishOrder.length < race.entries.filter((e) => !e.retired).length && race.time < 60 * 20 * Math.max(1, (race.laps * P.length) / 25000)) {
  const holding = hold > 0;
  hold -= dt;
  // the car that stops: the one running fifth at stopAt, braked to a standstill on the line
  if (!stopper && race.sinceGreen > stopAt) {
    // (one on the asphalt: a car off in a run-off isn't the scenario)
    stopper = race.order.filter((e) => !e.isPlayer && !e.retired && !e.physics.onPitLane && Math.abs(e.physics.lateral) < P.hwNear(e.physics.trackIndex)).filter((e, i, a) => i === Math.min(4, a.length - 1))[0];
    stopUntil = race.sinceGreen + stopFor;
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
  race.stepAI(holding, dt, { resets: false, safetyCar: true });
  if (at.sc !== undefined && at.green === undefined) {
    watchPasses();
    for (const e of race.entries) if (e.physics.onPitLane) pitted.add(name(e));
  }
  if (!after && at.green !== undefined && race.sinceGreen > at.green + YELLOW.giveBack + YELLOW.grace + 0.5) after = counts();
}
after ??= counts();

console.log(`${P.def.name}, seed ${seed}: a car stops at ${stopAt} s for ${stopFor} s`);
for (const l of log) console.log(`  ${l}`);
if (queue) console.log(`  queue as it came in (gap to the car in front, m and s): ${queue.map((q) => `${q.name} ${q.gap.toFixed(0)} m ${(q.gap / Math.max(q.v, 1)).toFixed(1)} s`).join(', ')}`);
// the order kept: the cars that neither pitted nor dropped out under it, in the same order
const kept = (list) => list.filter((n) => {
  const e = race.entries.find((x) => name(x) === n);
  return e && e.stops === stopsOut?.get(e) && !pitted.has(n) && !e.retired && !(e.finished && e.finishTime <= at.green);
});
const a = kept(orderOut ?? []);
// the passes the flags allow, among the cars that are left
for (const [by, of] of allowedPasses) {
  const k = a.indexOf(by), l = a.indexOf(of);
  if (k > l && l >= 0) a.splice(l, 0, ...a.splice(k, 1));
}
const b = kept(orderGreen).filter((n) => a.includes(n));
const checks = [
  ['deploys', at.sc !== undefined, at.sc !== undefined ? `out at ${at.sc.toFixed(1)} s (${(at.sc - stopAt).toFixed(1)} s after the stop; trigger ${SC.after} s)` : 'never'],
  ['comes in', at.scIn !== undefined, at.scIn !== undefined ? `in at ${at.scIn.toFixed(1)} s, pulled off at ${at.restart?.toFixed(1)} s` : 'never'],
  ['queue formed', !!queue && queueFormed(queue[0]?.close, queue.filter((q) => q.close).length, queue.length, at.scIn - at.sc), queue ? `leader ${queue[0]?.gap.toFixed(0)} m behind it; ${queue.filter((q) => q.close).length} of ${queue.length} within ${SC.queue} m or ${SC.queueGap} s of the car ahead` : '-'],
  // a pass given back at once is allowed (cars side by side in a corner as the field bunches)
  ['no overtakes kept under it', after.penalties === penalties0 && after.owing === 0, `${after.passes - passes0} passes, ${after.givenBack} given back, ${after.penalties - penalties0} penalties during it`],
  ['order kept', a.join() === b.join(), `out${allowed ? ` (with the ${allowed} pass${allowed > 1 ? "es" : ""} allowed under it)` : ''}: ${a.join(' ')}\n      green: ${b.join(' ')}`],
  ['green', at.green !== undefined, at.green !== undefined ? `at ${at.green.toFixed(1)} s` : 'never'],
  ['finished', race.finishOrder.length > 0, `${race.finishOrder.length} finished, ${race.entries.filter((e) => e.retired).length} retired, in ${race.sinceGreen.toFixed(0)} s`],
];
let ok = true;
for (const [what, pass, info] of checks) {
  ok &&= pass;
  console.log(`  ${pass ? 'pass' : 'FAIL'}  ${what}: ${info}`);
}
console.log(ok ? 'all safety car checks pass' : 'SAFETY CAR CHECKS FAILED');
process.exitCode = ok ? 0 : 1;
