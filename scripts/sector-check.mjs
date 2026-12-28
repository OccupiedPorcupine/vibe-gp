// Sector timing (src/sectors.js): AI races on real physics with a clock on every car, plus the
// lap timer on synthetic runs.
//
//   node scripts/sector-check.mjs [trackId ...] (default: monaco imola)   LAPS=3 OPP=5
//
// Checks, per track and car:
//  - the three sectors of every lap add up to its lap time, and the lap time agrees with the
//    frame-by-frame line crossings to within one frame
//  - the out-lap is not timed (the first timed lap is lap 1), laps done = laps completed
//  - the best sector of each car and of the field (the board) and the theoretical best are right
//  - a pit-lane lap is timed like any other (sectors sum, none negative or NaN)
//  - a reset leaves no times behind
// And on synthetic runs: a jump (teleport) makes its sectors invalid and keeps them out of the
// bests, reversing over a boundary doesn't time it twice, and the lap timer's running delta.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace } = await import('../src/ai.js');
const { SectorClock, SectorBoard, sectorBounds } = await import('../src/sectors.js');
const { LapTimer } = await import('../src/race.js');

let fails = 0;
const ok = (cond, msg, detail = '') => {
  console.log(`  ${cond ? 'pass' : 'FAIL'}  ${msg}${detail ? `  (${detail})` : ''}`);
  if (!cond) fails++;
};
const dt = 1 / 120;
const LAPS = +(process.env.LAPS ?? 3), OPP = +(process.env.OPP ?? 5);

// ---- synthetic runs ----
{
  console.log('synthetic');
  const L = 3000, board = new SectorBoard(), c = new SectorClock(board, L, [1000, 2000]);
  let t = 0, p = -50;
  const drive = (to, v) => { while (p < to) { p += v * dt; t += dt; c.feed(p, t); } };
  drive(6000, 50); // out-lap from behind the line, two laps
  ok(c.lapTime !== null && Math.abs(c.last.reduce((a, b) => a + b) - c.lapTime) < 1e-9, 'sectors add up to the lap time', `${c.last.map((v) => v.toFixed(3))} = ${c.lapTime.toFixed(3)}`);
  ok(Math.abs(c.last[0] - 20) < 0.02 && Math.abs(c.lapTime - 60) < 0.02, 'S1 is 20 s and the lap 60 s at 50 m/s', `${c.last[0].toFixed(3)}, ${c.lapTime.toFixed(3)}`);
  ok(c.bestLap !== null && c.ideal !== null && Math.abs(c.ideal - 60) < 0.03, 'a theoretical best exists');
  // a teleport, and reversing over a boundary
  { const c2 = new SectorClock(new SectorBoard(), L, [1000, 2000]); let t2 = 0, p2 = -10;
    while (p2 < 500) { p2 += 40 * dt; t2 += dt; c2.feed(p2, t2); }
    c2.feed(1500, t2 + 0.01); // 1000 m in one step
    ok(c2.curCol[0] === 'invalid', 'a teleport over S1 marks it invalid', c2.curCol.join());
    ok(c2.best[0] === Infinity, 'and it is not a best');
    // reversing over a boundary doesn't time it twice
    const c3 = new SectorClock(new SectorBoard(), L, [1000, 2000]); let t3 = 0, p3 = -10;
    const to = (x, v) => { const s = Math.sign(x - p3); while ((x - p3) * s > 0) { p3 += s * v * dt; t3 += dt; c3.feed(p3, t3); } };
    to(990, 40); to(1010, 40); const s1 = c3.cur[0]; to(900, 40); to(1100, 40);
    ok(s1 !== null && c3.cur[0] === s1, 'reversing over a boundary does not retime it', `${s1?.toFixed(3)}`);
  }
}
{
  console.log('lap timer');
  const L = 4000, tm = new LapTimer();
  tm.trackId = 'monaco';
  let s = L - 30, t = 0;
  const run = (secs, v) => { for (let i = 0; i < secs / dt; i++) { s = (s + v * dt + L) % L; tm.update(s, L, dt); } };
  run(1, 40); // out-lap: 30 m to the line at 40 m/s
  ok(tm.lap >= 1 && tm.sec.lapIndex === 0, 'the out-lap ends at the line, lap 1 begins');
  run(L / 40 + 1, 40); // a lap at 100 s
  ok(tm.sec.last[0] !== null && Math.abs(tm.sec.last.reduce((a, b) => a + b) - tm.last) < 2 * dt, 'sectors sum to the timer lap', `${tm.sec.last.reduce((a, b) => a + b).toFixed(3)} vs ${tm.last?.toFixed(3)}`);
  run(L / 40 / 2, 50); // half a faster lap: a negative delta against the best
  ok(tm.delta !== null && tm.delta < -1, 'running delta against the best lap', `${tm.delta?.toFixed(2)} s`);
  const keep = tm.board; tm.reset();
  ok(tm.sec === null && keep.best.every((v) => v === Infinity), 'reset clears the sectors');
}

// ---- AI races ----
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['monaco', 'imola'];
const snaps = new Map(); // clock -> [{ sectors, lapTime, cols, at }]
const cross = SectorClock.prototype.cross;
SectorClock.prototype.cross = function (j, t, jumped) {
  cross.call(this, j, t, jumped);
  if (j > 0 && j % 3 === 0 && this.sectorEnd?.k === 2 && this.sectorEnd.at === t) {
    if (!snaps.has(this)) snaps.set(this, []);
    snaps.get(this).push({ sectors: [...this.last], lapTime: this.lapTime, cols: [...this.lastCol], lap: j / 3, t });
  }
};
for (const id of ids) {
  console.log(`${id}: ${LAPS} laps, ${OPP} opponents`);
  snaps.clear();
  const def = TRACKS.find((x) => x.id === id);
  const P = new TrackPath(def);
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS.at(-1), player, TEAMS, { opponents: OPP, laps: LAPS, level: 'normal', playerSectors: true, seed: 1 });
  player.reset(race.playerGrid());
  race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1, 'normal'), seed: 99 });
  race.player.driver.race = race;
  const crossings = new Map(race.entries.map((e) => [e, []])); // frame-based line crossings: race time
  // from a grid ahead of the line (TrackPath.gridAt), lap 1 is a part lap: its S1 and lap time aren't timed
  const ahead = new Set(race.entries.filter((e) => e.progress >= 0));
  const pitted = new Set();
  let hold = 3.6;
  while (race.finishOrder.length < race.entries.filter((e) => !e.retired).length && race.time < 25 * 60) {
    const holding = hold > 0;
    hold -= dt;
    const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    race.stepAI(holding, dt, { resets: true, safetyCar: true });
    for (const e of race.entries) {
      if (e.physics.onPitLane) pitted.add(e);
      const c = crossings.get(e);
      if (e.lap >= 1 && e.lap > c.length) c.push(race.time);
    }
  }
  const L = P.length;
  const sums = [], lapErr = [], bad = [];
  let laps = 0, pitLaps = 0, minBest = [Infinity, Infinity, Infinity];
  const partBad = [];
  for (const e of race.entries) {
    let list = snaps.get(e.sec) ?? [];
    if (ahead.has(e) && list[0]?.lap === 1) {
      const part = list[0];
      if (part.sectors[0] !== null || part.lapTime !== null) partBad.push(e.team.name);
      list = list.slice(1);
    }
    const cross0 = crossings.get(e);
    for (const sn of list) {
      laps++;
      const sum = sn.sectors.reduce((a, b) => a + b, 0);
      if (!sn.sectors.every((v) => Number.isFinite(v) && v > 0) || sn.lapTime === null) bad.push(`${e.team.name} lap ${sn.lap}`);
      else sums.push(Math.abs(sum - sn.lapTime));
      // against the frame-based crossings: lap n lasts crossing[n] - crossing[n-1] (lap n+1 starts at the n-th crossing after the first)
      const a = cross0[sn.lap - 1], b = cross0[sn.lap];
      if (a !== undefined && b !== undefined && sn.lapTime !== null) lapErr.push(Math.abs(sn.lapTime - (b - a)));
      for (let k = 0; k < 3; k++) if (sn.cols[k] !== 'invalid') minBest[k] = Math.min(minBest[k], sn.sectors[k]);
    }
    // best sectors of this car: the min over its clean laps (the clock also times partial laps: sectors of a lap not finished)
    if (list.length) {
      const own = [0, 1, 2].map((k) => Math.min(...list.filter((s) => s.cols[k] !== 'invalid').map((s) => s.sectors[k])));
      ok(own.every((v, k) => Math.abs(v - e.sec.best[k]) < 1e-9 || e.sec.best[k] < v), `${e.team.name}: best sectors cover its laps`, `${own.map((v) => v.toFixed(2))} / ${e.sec.best.map((v) => v.toFixed(2))}`);
      if (e.sec.ideal !== null && e.sec.bestLap !== null) ok(e.sec.ideal <= e.sec.bestLap + 1e-9, `${e.team.name}: theoretical best ${e.sec.ideal.toFixed(2)} <= best lap ${e.sec.bestLap.toFixed(2)}`);
    }
    if (pitted.has(e)) pitLaps++;
  }
  ok(laps >= race.entries.length * (LAPS - 1), 'every car timed its laps', `${laps} laps`);
  ok(bad.length === 0, 'no lap has a missing or non-positive sector', bad.slice(0, 3).join(', '));
  ok(Math.max(0, ...sums) < 1e-6, 'sectors add up to the lap time', `worst ${Math.max(0, ...sums).toExponential(1)} s`);
  ok(Math.max(0, ...lapErr) <= 2 * dt + 1e-9, 'lap times agree with the line crossings within a frame', `worst ${(Math.max(0, ...lapErr) * 1000).toFixed(1)} ms`);
  const first = race.entries.map((e) => [e, snaps.get(e.sec)?.find((sn) => sn.lapTime !== null)?.lap]).filter(([, v]) => v !== undefined);
  ok(first.every(([e, v]) => v === (ahead.has(e) ? 2 : 1)), 'the out-lap is not timed: the first timed lap is lap 1 (lap 2 after a part lap from a grid ahead of the line)');
  if (ahead.size) ok(partBad.length === 0, `the part lap from the grid (${ahead.size} cars ahead of the line) has no S1 or lap time`, partBad.slice(0, 3).join(', '));
  ok(minBest.every((v, k) => Math.abs(v - race.board.best[k]) < 1e-9 || race.board.best[k] < v), 'the board holds the best sector of the field', `${race.board.best.map((v) => v.toFixed(2))}`);
  console.log(`  (${pitted.size} cars used the pit lane; their laps are in the checks above)`);
  const mid = race.entries.map((e) => e.sec.cur.concat(e.sec.last)).flat().filter((v) => v !== null);
  ok(mid.every(Number.isFinite), 'no NaN in any clock');
  race.reset();
  ok(race.entries.every((e) => e.sec.last[0] === null && e.sec.best[0] === Infinity && e.sec.lapTime === null) && race.board.best[0] === Infinity, 'a reset leaves no times behind');
}
console.log(fails ? `\n${fails} sector checks FAILED` : '\nall sector checks pass');
process.exit(fails ? 1 : 0);
