// Lap counting from the grid to the flag (#235), on a track whose grid starts from the timing
// line and on one whose grid has a start line of its own up the straight (TrackPath.gridAt), so
// the front of the grid sits ahead of the timing line and lap 1 is the run from there to it.
//
//   node scripts/lap-check.mjs [track ...]          (default: silverstone spa)
//   LAPS=3 OPP=21 SEED=2 node scripts/lap-check.mjs mexico lasvegas
//
// A short race with the full field (the player driven by the AI), run until every car has the flag.
// Checks: the order on the grid is the slot order; a car's lap counter reads 1 from the start if it
// sits ahead of the timing line, 0 until it crosses it if behind; every car on the lead lap crosses
// the timing line `laps` times to the flag (plus the crossing off the grid from behind it), so no one
// is credited a lap it didn't drive; the leader takes the flag at the timing line; the finish order
// is the order the cars took the flag; no part lap is timed as a lap (a car ahead of the line at the
// start has one lap time fewer); and the player's lap timer times no part lap either.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, LEVELS, teamPace } = await import('../src/ai.js');
const { LapTimer } = await import('../src/race.js');

const laps = +(process.env.LAPS ?? 2), opp = +(process.env.OPP ?? 21), seed = +(process.env.SEED ?? 1), level = 'normal';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['silverstone', 'spa'];
let allOk = true;
for (const id of ids) {
  const def = TRACKS.find((t) => t.id === id);
  const P = new TrackPath(def), L = P.length;
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: opp, laps, level, seed, chaos: 0, playerSectors: true });
  player.reset(race.playerGrid());
  race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1, level), seed: 99, look: LEVELS[level].look, margin: LEVELS[level].brake });
  race.player.driver.race = race;
  const timer = new LapTimer();
  timer.trackId = id;
  const E = race.entries;
  const st = new Map(E.map((e) => [e, { start: e.progress, cross: 0, prevS: e.physics.trackS, half: e.progress < 0, lapTimes: [], lastLap: null, lap0: null, finS: null, crossAtFlag: null }]));
  const gridOrder = race.order.map((e) => e.slot);
  const timerLaps = [];
  let goFlash = false, prevLast = null;
  const dt = 1 / 120;
  let hold = 3.6, t = 0, first = true;
  while (t < laps * 400 && E.some((e) => !e.finished && !e.retired)) {
    const holding = hold > 0;
    hold -= dt; t += dt;
    const ctl = race.player.driver.drive(E, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    timer.update(player.trackS, L, dt);
    if (timer.flash?.text === 'GO!') goFlash = true;
    if (timer.last !== prevLast) { timerLaps.push(timer.last); prevLast = timer.last; }
    race.stepAI(holding, dt, { resets: true, safetyCar: false });
    for (const e of E) {
      const r = st.get(e), s = e.physics.trackS;
      if (first) r.lap0 = e.lap;
      // a crossing counts once the car has been round past half the lap since the last (or started behind the line):
      // a car in its pit box abeam the line can wobble across it
      if (s > 0.4 * L && s < 0.6 * L) r.half = true;
      if (r.prevS > 0.75 * L && s < 0.25 * L && r.half) { r.cross++; r.half = false; }
      r.prevS = s;
      if (e.sec && e.sec.lapTime !== r.lastLap) { if (e.sec.lapTime !== null) r.lapTimes.push(e.sec.lapTime); r.lastLap = e.sec.lapTime; }
      // (the flag can fall a frame before trackS wraps past the line, a few cm short of it: that car has crossed too)
      if (e.finished && r.finS === null) { r.finS = s; r.crossAtFlag = r.cross + (r.half && s > L - 1 ? 1 : 0); }
    }
    first = false;
  }
  const problems = [];
  // the grid
  if (gridOrder.some((slot, k) => slot !== k)) problems.push(`grid order isn't the slot order: ${gridOrder.join(' ')}`);
  for (const e of E) {
    const r = st.get(e), want = r.start >= 0 ? 1 : 0;
    if (r.lap0 !== want) problems.push(`slot ${e.slot + 1} (progress ${r.start.toFixed(0)} m) reads lap ${r.lap0} at the start, not ${want}`);
  }
  // the flag
  const lead = race.finishOrder[0];
  const ls = st.get(lead);
  const finD = Math.min(ls.finS, L - ls.finS);
  if (finD > 3) problems.push(`the leader took the flag ${finD.toFixed(1)} m from the timing line`);
  let onLead = 0;
  for (const e of E) {
    const r = st.get(e);
    if (!e.finished) { problems.push(`slot ${e.slot + 1} never finished${e.retired ? ' (retired)' : ''}`); continue; }
    if ((e.flagAt ?? laps * L) !== laps * L) continue; // lapped: flagged a lap down
    onLead++;
    const want = laps + (r.start < 0 ? 1 : 0);
    if (r.crossAtFlag !== want) problems.push(`slot ${e.slot + 1} crossed the timing line ${r.crossAtFlag} times to the flag, not ${want} (started at ${r.start.toFixed(0)} m)`);
    // lap times: lap 1 from the grid is a part lap when the car starts ahead of the line: untimed
    const wantTimes = r.start < 0 ? laps : laps - 1;
    if (r.lapTimes.length !== wantTimes && e.sec) problems.push(`slot ${e.slot + 1} has ${r.lapTimes.length} lap times, not ${wantTimes}`);
  }
  const fastest = Math.min(...E.flatMap((e) => st.get(e).lapTimes));
  // finish order: the classification is the order of taking the flag, on the lead lap
  const classified = race.order.filter((e) => e.finished && (e.flagAt ?? laps * L) === laps * L);
  const byFlag = race.finishOrder.filter((e) => (e.flagAt ?? laps * L) === laps * L);
  const penalised = classified.some((e) => e.penalty);
  if (!penalised && classified.some((e, k) => e !== byFlag[k])) problems.push('the classification is not the order the cars took the flag');
  // the player's own lap timer: no part lap timed, no GO! at the end of one
  const pr = st.get(race.player);
  const wantTimer = laps - (pr.start < 0 ? 0 : 1);
  const timed = timerLaps.filter((v) => v !== null);
  if (timed.length < wantTimer) problems.push(`the player's lap timer timed ${timed.length} laps, not ${wantTimer}`);
  if (pr.start >= 0 && goFlash) problems.push('the player\'s lap timer flashed GO! at the end of the part lap');
  if (timed.length > wantTimer) problems.push(`the player's lap timer timed a part lap: ${timed.map((v) => v.toFixed(2)).join(', ')}`);

  const ahead = E.filter((e) => st.get(e).start >= 0).length;
  console.log(`${def.name}: ${laps} laps, ${E.length} cars, seed ${seed}; grid start line ${P.gridAt.toFixed(1)} m past the timing line, ${ahead} cars ahead of it`);
  console.log(`  winner slot ${lead.slot + 1} in ${lead.finishTime.toFixed(1)} s, drove ${(laps * L - ls.start).toFixed(0)} m (${laps} x ${L.toFixed(0)} m from ${ls.start.toFixed(0)} m); ${onLead} on the lead lap; fastest lap ${fastest.toFixed(2)} s`);
  console.log(`  finish order (slots): ${race.order.map((e) => e.slot + 1).join(' ')}`);
  for (const p of problems) console.log(`  FAIL ${p}`);
  console.log(problems.length ? `  ${problems.length} problem(s)` : '  ok: laps, flag, order and lap times');
  allOk &&= !problems.length;
}
process.exitCode = allOk ? 0 : 1;
