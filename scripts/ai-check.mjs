// Headless AI race: every car (the "player" too) driven by the AI on the real physics.
//
//   node scripts/ai-check.mjs <trackId> [laps] [opponents] [level: easy|normal|hard|expert]
//   NORESETS=1 node scripts/ai-check.mjs ...   (no-resets mode: stuck cars recover or retire)
//   CHAOS=0..1 node scripts/ai-check.mjs ...    (the AI chaos setting; default 0.4)
//   SC=0 node scripts/ai-check.mjs ...          (no safety car)
//   JSON=1 node scripts/ai-check.mjs ...        also prints one 'RESULT {...}' line with every metric (scripts/ai-compare.mjs reads it)
//
// Also prints the racecraft counters (scripts/race-metrics.mjs: passes by class, failed attempts, defend moves, time
// stuck behind a slower car, cars stopped dead) and a digest of the race, equal for equal runs of one SEED.
//
// Prints each car's best lap, finishing order, wall contact (touch: frames touching a wall;
// wall: frames with wallHit over 0.05, which holds from a hit while the car stays touching;
// pinned: runs of over 1 s touching a wall below 2 m/s), off-track time, respawns and its tyres: the compound of each stint (S-M: started on softs, one stop for mediums).
// Pit stops: how many, the time from entering the pit lane to leaving it, and the wall
// contact frames in the pit lane, by box (0 = the garage nearest the pit entry).
// logos.js builds Path2D objects at import time (browser only): stub it for Node
globalThis.location ??= { search: "" };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, CONTACTS, LEVELS, LINE } = await import('../src/ai.js');
if (process.env.MINCURV && LINE) LINE.minCurv = true; // the minimum-curvature racing line and its profiles (#206)
const { formatTime } = await import('../src/race.js');
const { RaceMetrics } = await import('./race-metrics.mjs');
const { createHash } = await import('node:crypto');

// experiments on the level's braking margin and lookahead (#143 c): MARGIN=0.9 LOOK=short|long
{
  const { SHORT_LOOK, LONG_LOOK } = await import('../src/ai.js');
  const L = LEVELS[process.argv[5] ?? 'normal'];
  if (process.env.MARGIN) L.brake = +process.env.MARGIN;
  if (process.env.LOOK) L.look = process.env.LOOK === 'short' ? SHORT_LOOK : LONG_LOOK;
}
const id = process.argv[2] || 'suzuka';
const laps = +(process.argv[3] || 3);
const opponents = +(process.argv[4] ?? 10);
const level = process.argv[5] ?? 'normal';
const def = TRACKS.find((t) => t.id === id);
const P = new TrackPath(def);
const playerTeam = TEAMS[TEAMS.length - 1];
const player = new CarPhysics(P, P.gridPose(0));
const t0 = performance.now();
const race = new Race(P, playerTeam, player, TEAMS, { opponents, laps, level, seed: +(process.env.SEED ?? 1), chaos: +(process.env.CHAOS ?? 0.4) });
console.log(`racing line built in ${(performance.now() - t0).toFixed(0)} ms; ${race.entries.length} cars, ${laps} laps of ${def.name} (${P.length.toFixed(0)} m)`);
player.reset(race.playerGrid());
race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1, level), seed: 99, look: (LEVELS[level] ?? LEVELS.normal).look, margin: (LEVELS[level] ?? LEVELS.normal).brake });
race.player.driver.race = race; // so it keeps to the flags (src/flags.js) as the others do
// each safety car's phases (race time, s): deployed, called in, pulled off, green
const scPeriods = [];
{
  const onEvent = race.flags.onEvent;
  race.flags.onEvent = (e, kind, info) => {
    onEvent?.(e, kind, info);
    if (e) return;
    if (kind === 'sc') scPeriods.push({ sc: race.sinceGreen });
    else if (scPeriods.length && ['scIn', 'restart', 'green'].includes(kind)) scPeriods.at(-1)[kind] ??= race.sinceGreen;
  };
}

globalThis.__hits = new Map();
const stats = new Map(race.entries.map((e) => [e, { wall: 0, touch: 0, pinRun: 0, pinned: 0, pinnedTime: 0, off: 0, respawn: 0, lapStart: null, best: Infinity, lastLap: 0, laps: [] }]));
const origRespawn = AIDriver.prototype.respawn;
AIDriver.prototype.respawn = function (field) {
  stats.get(this.entry).respawn++;
  return origRespawn.call(this, field);
};
const pits = { stops: 0, laneTime: 0, wall: 0, byBox: new Map(), boxes: new Set() }; // pit lane totals
const inLane = new Map(); // entry -> race time it entered the pit lane
const stints = new Map(race.entries.map((e) => [e, [e.physics.compound.letter]]));
race.onPit = (e) => stints.get(e).push(`${e.physics.compound.letter}@${(e.progress / P.length).toFixed(1)}`);
console.log(def.tyreLaps ? `tyre life from the track: ${Object.entries(def.tyreLaps).map(([c, n]) => `${c} ${n}`).join(', ')} laps to the cliff`
  : `tyre wear x${race.wearScale.toFixed(2)} for the race distance`);
const dt = 1 / 120;
const metrics = new RaceMetrics(race, CONTACTS);
let hold = 3.6;
const tyreDamage = { punctures: 0, wheels: 0 };
const tSim = performance.now();
let frames = 0;
while (race.finishOrder.length < race.entries.filter((e) => !e.retired).length && race.time < Math.max(60 * 20, (laps * P.length) / 25)) { // 20 min, or 25 m/s on average on a long lap
  const holding = hold > 0;
  hold -= dt;
  // tyre damage (#108): count each puncture and lost wheel as it happens (events are cleared on a reset)
  for (const e of race.entries) {
    const ev = e.physics.damage.events;
    if (ev.length < (e._ev ?? 0)) e._ev = 0;
    for (; (e._ev ??= 0) < ev.length; e._ev++) {
      if (ev[e._ev].part === 'puncture') tyreDamage.punctures++;
      else if (ev[e._ev].part === 'wheel') tyreDamage.wheels++;
    }
  }
  const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
  player.step(holding ? { ...ctl, hold: true } : ctl, dt);
  race.stepAI(holding, dt, { resets: !process.env.NORESETS, safetyCar: process.env.SC !== '0' });
  frames++;
  metrics.step(dt, holding);
  for (const e of race.entries) {
    const s = stats.get(e);
    if (process.env.HITS === '2') { const h = (e.__h ??= []); if (frames % 15 === 0) { const ph = e.physics; const near = race.entries.filter((o) => o !== e).map((o) => [Math.hypot(o.physics.position.x - ph.position.x, o.physics.position.z - ph.position.z), o]).sort((a, b) => a[0] - b[0])[0]; h.push(`s ${ph.trackS.toFixed(0)} vwant ${((e.driver.vWant ?? 0) * 3.6).toFixed(0)} thr ${(ph.input?.throttle ?? ph.throttle ?? 0).toFixed?.(1)} brk ${(ph.input?.brake ?? ph.brake ?? 0).toFixed?.(1)} slide ${Math.max(...ph.wheels.map((w) => w.slide)).toFixed(1)} v ${(ph.speed * 3.6).toFixed(0)} plan ${(race.line.vAt(ph.trackS) * 3.6).toFixed(0)} lat ${ph.lateral.toFixed(1)} line ${race.line.latAt(ph.trackS).toFixed(1)} ${ph.surface} near ${near[0].toFixed(1)}m ${near[1].team.name} dl ${(near[1].physics.lateral - ph.lateral).toFixed(1)}`); if (h.length > 24) h.shift(); } }
    if (e.physics.wallHit > 0.05) { s.wall++; if (process.env.HITS === '2' && !e.__dumped && e.__h) { e.__dumped = 1; console.log('HISTORY', e.team.name, '\n  ' + e.__h.join('\n  ')); } if (process.env.HITS && !e.__hit) { e.__hit = 1; const ph = e.physics; console.log('HIT', ph.trackS.toFixed(0), 'v', (ph.speed * 3.6).toFixed(0), 'plan', (race.line.vAt(ph.trackS) * 3.6).toFixed(0), 'lat', ph.lateral.toFixed(1), 'line', race.line.latAt(ph.trackS).toFixed(1), 'surf', ph.surface, 'lap', Math.floor(e.progress / P.length) + 1, 'fuel', (ph.fuel ?? 0).toFixed?.(0), 'wear', Math.round(Math.max(...ph.wheels.map((w) => w.wear)) * 100), 'nearest', race.entries.filter((o) => o !== e).map((o) => Math.hypot(o.physics.position.x - ph.position.x, o.physics.position.z - ph.position.z)).sort((a, b) => a - b)[0].toFixed(1), 'm', e.team.name); }
      if (process.env.HITS) globalThis.__hits.set(Math.floor(e.physics.trackS / 50), (globalThis.__hits.get(Math.floor(e.physics.trackS / 50)) ?? 0) + 1); }
    if (e.physics.wallTouch) s.touch++;
    // pinned: touching a wall at a crawl, frame after frame
    if (e.physics.wallTouch && Math.abs(e.physics.speed) < 2) {
      s.pinRun += dt;
      if (s.pinRun > 1 && s.pinRun - dt <= 1) s.pinned++;
    } else {
      if (s.pinRun > 1) s.pinnedTime += s.pinRun;
      s.pinRun = 0;
    }
    const box = e.pitStop?.box?.k;
    if (e.physics.onPitLane) {
      if (!inLane.has(e)) inLane.set(e, { t: race.time, stints: stints.get(e).length });
      if (e.physics.wallHit > 0.05) {
        pits.wall++;
        pits.byBox.set(box, (pits.byBox.get(box) ?? 0) + 1);
      }
    } else if (inLane.has(e)) {
      // a stop: serviced on this run down the lane (not a respawn out of it, or a missed box)
      const lane = inLane.get(e);
      if (stints.get(e).length > lane.stints) {
        pits.stops++;
        pits.laneTime += race.time - lane.t;
        pits.boxes.add(box);
      }
      inLane.delete(e);
    }
    if (['grass', 'gravel', 'runoff'].includes(e.physics.surface)) s.off++;
    if (e.lap !== s.lastLap && e.lap >= 1) {
      if (s.lapStart !== null && (!e.finished || s.lastLap < e.lap)) {
        s.best = Math.min(s.best, race.time - s.lapStart);
        s.laps[s.lastLap - 1] = race.time - s.lapStart;
      }
      s.lapStart = race.time;
      s.lastLap = e.lap;
    }
  }
}
const ms = performance.now() - tSim;
for (const s of stats.values()) if (s.pinRun > 1) s.pinnedTime += s.pinRun;
{
  const all = [...stats.values()], sum = (k) => all.reduce((a, s) => a + s[k], 0);
  console.log(`wall contact: ${sum('touch')} frames touching (${sum('wall')} with wallHit > 0.05); pinned ${sum('pinned')} times, ${sum('pinnedTime').toFixed(1)} s (over 1 s touching below 2 m/s)`);
}
console.log(`tyre damage: ${tyreDamage.punctures} punctures, ${tyreDamage.wheels} wheels lost`);
console.log(`car-to-car contacts: ${CONTACTS.touches} (hard, > 5 m/s: ${CONTACTS.hard}), launches: ${CONTACTS.launches}, rear-end: ${CONTACTS.rear} (hard ${CONTACTS.rearHard})`);
if (CONTACTS.parts.size) console.log(`  by parts: ${[...CONTACTS.parts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
const rm = metrics.summary();
{
  const c = rm.passes;
  console.log(`passes: ${rm.real} real (clean ${c.clean}, with contact ${c.contact}); not counted as racing: ${c.gift} gifts, ${c.lapped} on lapped cars, ${c.start} in the first 15 s; ${rm.swaps} swaps (a pass and a re-pass within 2 s: counted as neither)`);
  console.log(`  where (real passes): ${rm.where.brake} braking zones, ${rm.where.corner} corners, ${rm.where.straight} straights; most at ${rm.top.join(', ') || '--'}`);
  console.log(`failed attempts: ${rm.failed.clean + rm.failed.contact} (${rm.failed.contact} with contact); defend moves: ${rm.defends.moves} (${rm.defends.braking} in a braking zone), steered toward the attacker: ${rm.defends.steered} (${rm.defends.steeredBraking} in a braking zone); stuck behind a slower car: ${rm.stuckBehindPerCarLap.toFixed(1)} s per car-lap`);
  { const t = rm.stateTime, all = (t.normal + t.overtake + t.defend) || 1; console.log(`AI states (share of car-time on the track): normal ${(100 * t.normal / all).toFixed(0)}%, overtake ${(100 * t.overtake / all).toFixed(0)}%, defend ${(100 * t.defend / all).toFixed(0)}% (the last two are scored but do nothing yet)`); }
  console.log(`stopped dead (under 5 km/h for over 1 s, on the track): ${rm.stopped.runs} times, ${rm.stopped.time.toFixed(1)} s (${rm.stopped.touching.toFixed(1)} s touching a wall)`);
}
{
  const f = race.flags.stats;
  console.log(`flags: ${f.yellows} yellows, ${f.safetyCars} safety cars; under yellow or the safety car ${f.overtakes} overtakes, ${f.speeding} speeding warnings, ${f.penalties} penalties`);
  const ph = (a, b) => (a !== undefined && b !== undefined ? (b - a).toFixed(1) : '--');
  for (const p of scPeriods) console.log(`  safety car at ${p.sc.toFixed(1)} s: out ${ph(p.sc, p.scIn)} s, in-lap ${ph(p.scIn, p.restart)} s, to the green ${ph(p.restart, p.green)} s; ${ph(p.sc, p.green)} s in all`);
}
console.log(`pit stops: ${pits.stops} (boxes ${[...pits.boxes].sort((a, b) => a - b).join(' ')}), pit lane ${pits.stops ? (pits.laneTime / pits.stops).toFixed(1) : '--'} s a stop on average; pit-lane wall frames ${pits.wall}${pits.wall ? ` (by box: ${[...pits.byBox].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}: ${n}`).join(', ')})` : ''}`);
console.log(`simulated ${(race.time).toFixed(0)} s in ${(ms / 1000).toFixed(1)} s (${((ms / frames) * 1000 / race.entries.length).toFixed(0)} µs per car-step)`);
{
  // the field's median time on each lap (a lap over 10% slower than that car's best, a pit stop
  // or an incident, left out): fuel burning off and tyres wearing show as a trend
  const rows = [];
  for (let k = 0; k < laps; k++) {
    const t = [...stats.values()].filter((s) => s.laps[k] && s.laps[k] <= s.best * 1.1).map((s) => s.laps[k]).sort((a, b) => a - b);
    rows.push(`L${k + 1} ${t.length ? formatTime(t[t.length >> 1]) : '--'}`);
  }
  console.log(`field median lap: ${rows.join('  ')}; fuel left ${race.entries.map((e) => e.physics.fuel?.toFixed(0)).join(' ')} kg`);
}
for (const e of race.order) {
  const s = stats.get(e);
  console.log(`P${String(e.position).padEnd(3)} ${e.team.name.padEnd(13)} grid ${String(e.slot + 1).padStart(2)}  ${e.finished ? formatTime(race.raceTime(e)) : e.retired ? 'RETIRED  ' : 'DNF      '}  best ${s.best < Infinity ? formatTime(s.best) : '--'}  pace ${e.driver.pace.toFixed(3)} ${(e.style?.name ?? '').padEnd(10)} ${stints.get(e).join('-').padEnd(16)} wear ${Math.round(Math.max(...e.physics.wheels.map((w) => w.wear)) * 100)}%  touch ${String(s.touch).padStart(4)}  wall ${String(s.wall).padStart(4)}  pinned ${s.pinned}  off ${(s.off * dt).toFixed(1).padStart(5)} s  respawns ${s.respawn}${e.penalty ? `  PENALTY ${e.penalty} s` : ''}  mistakes ${e.driver?.mistakes ?? 0}${e.driver?.missedBox ? `  MISSED BOX ${e.driver.missedBox}` : ''}`);
}

{
  const entries = race.order.map((e) => { const st = stats.get(e); return [e.slot, e.position, Math.round(race.raceTime(e) * 1000), st.touch, st.wall, st.respawn].join(','); });
  const digest = createHash('sha1').update(entries.join(';') + `|${CONTACTS.touches},${CONTACTS.hard},${CONTACTS.launches}|${JSON.stringify(rm.passes)},${rm.swaps},${rm.failed.clean},${rm.failed.contact},${rm.defends.moves}`).digest('hex').slice(0, 12);
  console.log(`digest: ${digest}`);
  if (process.env.JSON) {
    const all = [...stats.values()], sum = (k) => all.reduce((a, x) => a + x[k], 0);
    const best = Math.min(...all.map((x) => x.best));
    console.log('RESULT ' + JSON.stringify({
      track: id, laps, opponents, level, seed: +(process.env.SEED ?? 1), chaos: +(process.env.CHAOS ?? 0.4), digest,
      time: +race.time.toFixed(1), finished: race.entries.filter((e) => e.finished).length, retired: race.entries.filter((e) => e.retired).length,
      wallTouch: sum('touch'), wallHit: sum('wall'), pinned: sum('pinned'), pinnedTime: +sum('pinnedTime').toFixed(1), respawns: sum('respawn'), offTime: +(sum('off') * dt).toFixed(1),
      touches: CONTACTS.touches, hard: CONTACTS.hard, rear: CONTACTS.rear, rearHard: CONTACTS.rearHard, launches: CONTACTS.launches, punctures: tyreDamage.punctures, wheels: tyreDamage.wheels,
      stops: pits.stops, pitWall: pits.wall, best: best < Infinity ? +best.toFixed(3) : null, yellows: race.flags.stats.yellows, safetyCars: race.flags.stats.safetyCars,
      passes: rm.passes, swaps: rm.swaps, real: rm.real, where: rm.where, failed: rm.failed, byStyle: rm.byStyle, defends: rm.defends, stuckBehind: +rm.stuckBehindPerCarLap.toFixed(2), stopped: rm.stopped,
    }));
  }
}

if (process.env.HITS) console.log('HITS', JSON.stringify([...globalThis.__hits].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k * 50}:${n}`)));
