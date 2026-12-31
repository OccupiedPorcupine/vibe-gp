// Headless AI race: every car (the "player" too) driven by the AI on the real physics.
//
//   node scripts/ai-check.mjs <trackId> [laps] [opponents] [level: easy|normal|hard|expert]
//   NORESETS=1 node scripts/ai-check.mjs ...   (no-resets mode: stuck cars recover or retire)
//   CHAOS=0..1 node scripts/ai-check.mjs ...    (the AI chaos setting; default 0.4)
//   SC=0 node scripts/ai-check.mjs ...          (no safety car)
//   NODAMAGE=1 node scripts/ai-check.mjs ...   collision damage off for every car (the Damage setting off)
//   JSON=1 node scripts/ai-check.mjs ...        also prints one 'RESULT {...}' line with every metric (scripts/ai-compare.mjs reads it)
//   BOARDS=0 node scripts/ai-check.mjs ...      the braking boards beside the track can't be hit (src/boards.js; they are by default, as in the game)
//   DEPLOG=1100-1330 node scripts/ai-check.mjs ...   each car's first frame off the asphalt between those track metres: the 4 s before it (lateral, road limits,
//                                               line, state, steering offset, brake, cars within 30 m), and a PASS line per car entering the stretch (how it came in)
//   WINGLOG=1 node scripts/ai-check.mjs ...     every front-wing damage event with its cause (car/snap/crush/wall/landing/debris), closing speed and overlap; a WING line with the tally
//   PINLOG=1 node scripts/ai-check.mjs ...      the same for a car pinning against a wall; HITS=1 lists every 50 m bin of wall hits
//
// Also prints the racecraft counters (scripts/race-metrics.mjs: passes by class, failed attempts, defend moves, time
// stuck behind a slower car, cars stopped dead) and a digest of the race, equal for equal runs of one SEED.
//
// Prints each car's best lap, finishing order, wall contact (touch: frames touching a wall;
// wall: frames with wallHit over 0.05, which holds from a hit while the car stays touching;
// pinned: runs of over 1 s touching a wall below 2 m/s; none of these count a retired or finished car's frames), off-track time, respawns and its tyres: the compound of each stint (S-M: started on softs, one stop for mediums).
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
const { Race, AIDriver, teamPace, CONTACTS, LEVELS, TOW, LINE, racingLine } = await import('../src/ai.js');
if (process.env.OLDLINE && LINE) LINE.minCurv = false; // the old smoothed line and its profiles (#206)
if (process.env.NOTOW) TOW.max = 0; // experiment: no slipstream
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
{ const { profileGeoBanner } = await import('../src/trackGeo.js'); const b = profileGeoBanner(def); if (b) { console.log(b); console.error(b); } }
console.log(`racing line built in ${(performance.now() - t0).toFixed(0)} ms; ${race.entries.length} cars, ${laps} laps of ${def.name} (${P.length.toFixed(0)} m)`);
player.reset(race.playerGrid());
race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1, level), seed: 99, look: (LEVELS[level] ?? LEVELS.normal).look, margin: (LEVELS[level] ?? LEVELS.normal).brake });
race.player.driver.race = race; // so it keeps to the flags (src/flags.js) as the others do
// the player's car stops in its team's box like the AI cars (in the game main.js does this with the player's own PitStop); without a box
// considerPit never runs for it and it drove the whole race on one set of tyres (no PITSTOP=0 to go back to that)
if (process.env.PITSTOP !== '0') {
  const { PitStop } = await import('../src/pitStop.js');
  race.player.pitStop = new PitStop();
  race.player.pitStop.setBox(P.pit, TEAMS.length - 1);
}
// NODAMAGE=1: collision damage off for every car (the game's Damage setting off), to compare the collision boxes alone
if (process.env.NODAMAGE) for (const e of race.entries) e.physics.damageOn = false;
player.damageOn = !process.env.NODAMAGE;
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

// the braking boards beside the track (#234): a car that runs into one breaks it, as in the game
// (src/main.js steps them after the cars and the debris). An older src without them (the other
// version ai-compare runs this harness against) races without.
let boards = null;
if (process.env.BOARDS !== '0') {
  try {
    const { BoardField } = await import('../src/boards.js');
    const { planFurniture } = await import('../src/furniturePlan.js');
    boards = new BoardField(P, planFurniture(P, racingLine(P)).boards);
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  }
}
const boardCars = race.entries.map((e) => e.physics);
const boardHits = [];
if (boards) boards.onBreak = (b, car, speed) => boardHits.push(`${race.entries.find((e) => e.physics === car)?.racer.code ?? '?'} ${b.plan.face} at s ${(b.plan.ground.i * P.ds).toFixed(0)} ${(speed * 3.6).toFixed(0)} km/h, lap ${race.entries.find((e) => e.physics === car)?.lap}`);

globalThis.__hits = new Map();
const stats = new Map(race.entries.map((e) => [e, { wall: 0, touch: 0, pinRun: 0, pinned: 0, pinnedTime: 0, off: 0, respawn: 0, lapStart: null, best: Infinity, lastLap: 0, laps: [] }]));
const origRespawn = AIDriver.prototype.respawn;
AIDriver.prototype.respawn = function (field) {
  const st = stats.get(this.entry);
  st.respawn++;
  if (this.pit || this.entry.physics.onPitLane) { st.pitResp = (st.pitResp ?? 0) + 1; if (this.pit?.phase === 'enter') st.enterResp = (st.enterResp ?? 0) + 1; if (process.env.WEARLOG) console.log('PITRESP', this.entry.racer.code, 'lap', (this.entry.progress / P.length).toFixed(2), 'phase', this.pit?.phase ?? '-', 'box', this.entry.pitStop?.state, 'wear', Math.max(...this.entry.physics.wheels.map((w) => w.wear)).toFixed(2)); }
  return origRespawn.call(this, field);
};
if (process.env.PITLOG) { // each stop called off: where, and who is round the car
  const orig = AIDriver.prototype.abandonPit;
  AIDriver.prototype.abandonPit = function (why) {
    const e = this.entry, p = e.physics;
    const near = race.entries.filter((x) => x !== e && Math.hypot(x.physics.position.x - p.position.x, x.physics.position.z - p.position.z) < 20).map((x) => `${x.racer.code}${x.seat ? '*' : ''} ${Math.hypot(x.physics.position.x - p.position.x, x.physics.position.z - p.position.z).toFixed(0)} m lat ${x.physics.lateral.toFixed(1)}`);
    console.log(`  stop called off (${why}) at ${race.time.toFixed(1)} s: ${e.racer.code}${e.seat ? '*' : ''} lap ${e.lap} s ${p.trackS.toFixed(0)} lat ${p.lateral.toFixed(1)} v ${p.speed.toFixed(0)}; phase ${this.pit?.phase} onLane ${p.onPitLane} pitS ${p.pitS?.toFixed?.(0)} entryS ${P.pit.entryS.toFixed(0)} exitS ${P.pit.exitS.toFixed(0)} box s ${e.pitStop.box?.s.toFixed(0)}; within 20 m: ${near.join(', ') || 'nobody'}`);
    return orig.call(this, why);
  };
}
const pits = { stops: 0, laneTime: 0, wall: 0, touch: 0, byBox: new Map(), boxes: new Set(), queue: 0, queued: new Set(), releases: 0, unsafe: 0, contacts: 0, stopsBy: new Map() }; // pit lane totals
let lastContacts = 0;
const inLane = new Map(); // entry -> race time it entered the pit lane
const stints = new Map(race.entries.map((e) => [e, [e.physics.compound.letter]]));
const tyreFigures = () => { // cars that ended worn out, wear at each stop, one-stop / two-or-more-stop cars, respawns on the way into the lane
  const rows = race.entries.filter((e) => !e.isPlayer).map((e) => wearLog.get(e)), at = rows.flatMap((r) => r.stops.map((x) => x.wear));
  return { worn95: rows.filter((r) => r.max >= 0.95).length, stopWearMean: at.length ? +(at.reduce((a, b) => a + b, 0) / at.length).toFixed(3) : null, stopWearMax: at.length ? Math.max(...at) : null, oneStop: rows.filter((r) => r.stops.length === 1).length, twoStop: rows.filter((r) => r.stops.length >= 2).length, enterResp: race.entries.reduce((a, e) => a + (stats.get(e).enterResp ?? 0), 0) };
};
const wearLog = new Map(race.entries.map((e) => [e, { max: 0, last: 0, stops: [], t80: 0, t85: 0, t90: 0, laps: 0 }])); // always kept (WEARLOG only prints it): the RESULT's tyre figures read it
race.onPit = (e) => {
  stints.get(e).push(`${e.physics.compound.letter}@${(e.progress / P.length).toFixed(1)}`);
  wearLog.get(e).stops.push({ lap: +(e.progress / P.length).toFixed(1), wear: +wearLog.get(e).last.toFixed(2), sc: !!race.sc });
};
console.log(def.tyreLaps ? `tyre life from the track: ${Object.entries(def.tyreLaps).map(([c, n]) => `${c} ${n}`).join(', ')} laps to the cliff`
  : `tyre wear x${race.wearScale.toFixed(2)} for the race distance`);
const dt = 1 / 120;
const metrics = new RaceMetrics(race, CONTACTS);
let hold = 3.6;
const tyreDamage = { punctures: 0, wheels: 0 };
const wingLog = []; // WINGLOG=1: every front-wing damage event (cause, closing speed, overlap, level before and after)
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
      else if (ev[e._ev].part === 'wing' && process.env.WINGLOG) wingLog.push({ t: +race.time.toFixed(1), car: e.racer.code, lap: e.lap, ...ev[e._ev] });
    }
  }
  let ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
  if (race.player.pitStop) { // in its box: the crew holds the car until the stop is done (as for the AI cars, Race.stepAI)
    ctl = race.player.pitStop.update(player, ctl, dt);
    if (race.player.pitStop.released) { race.player.stops++; race.onPit?.(race.player); }
  }
  player.step(holding ? { ...ctl, hold: true } : ctl, dt);
  race.stepAI(holding, dt, { resets: !process.env.NORESETS, safetyCar: process.env.SC !== '0' });
  boards?.step(boardCars);
  frames++;
  if (process.env.TRACECARS && frames % 15 === 0) { // TRACECARS=LAW,GAS:170:190: each 0.125 s from t0 to t1 (s) of these cars: where, speed, plan, what it wants, pedals, state and the car ahead
    const [codes, t0, t1] = process.env.TRACECARS.split(':');
    if (race.sinceGreen >= +t0 && race.sinceGreen <= +t1) for (const e of race.entries) if (codes.split(',').includes(e.racer.code)) {
      const ph = e.physics, ahead = race.entries.filter((o) => o !== e && ((o.physics.trackS - ph.trackS + P.length) % P.length) < 80).sort((a, b) => ((a.physics.trackS - ph.trackS + P.length) % P.length) - ((b.physics.trackS - ph.trackS + P.length) % P.length))[0];
      console.log(`TR ${race.sinceGreen.toFixed(2)} ${e.racer.code} s ${ph.trackS.toFixed(0)} v ${ph.speed.toFixed(1)} plan ${race.line.vAt(ph.trackS).toFixed(1)} want ${(e.driver.vWant ?? 0).toFixed(1)} thr ${(ph.input?.throttle ?? ph.throttle ?? 0).toFixed(1)} brk ${(ph.input?.brake ?? ph.brake ?? 0).toFixed(1)} ${e.state ?? ''} lat ${ph.lateral.toFixed(1)} dbg ${JSON.stringify(Object.fromEntries(Object.entries(e.driver.dbg ?? {}).map(([k, v]) => [k, v == null ? v : +(+v).toFixed(1)])))} ahead ${ahead ? `${ahead.racer.code} ${(((ahead.physics.trackS - ph.trackS + P.length) % P.length)).toFixed(0)} m v ${ahead.physics.speed.toFixed(1)} lat ${ahead.physics.lateral.toFixed(1)}` : '-'}`);
    }
  }
  if (process.env.HOT) for (const e of race.entries) e.physics.engineTemp = Math.max(e.physics.engineTemp, +process.env.HOT); // HOT=125: hold every engine at least this hot (°C), to see the AI's lift-and-coast
  if (process.env.BRAKEZONES) { // BRAKEZONES=1: each braking zone of the first car (brake over 0.5): where, how far, how long, speed in and out
    const bz = (globalThis.__bz ??= { on: null, zones: [] }), ph = race.entries[0].physics, b = ph.input?.brake ?? ph.brake ?? 0;
    if (b > 0.5 && !bz.on) bz.on = { s: ph.trackS, t: race.time, v: ph.speed, lap: race.entries[0].lap };
    else if (b <= 0.5 && bz.on) { const z = bz.on; bz.on = null; const d = (ph.trackS - z.s + P.length) % P.length; if (z.v * 3.6 - ph.speed * 3.6 > 40) bz.zones.push(`lap ${z.lap} s ${z.s.toFixed(0)} ${(z.v * 3.6).toFixed(0)}->${(ph.speed * 3.6).toFixed(0)} km/h in ${d.toFixed(0)} m, ${(race.time - z.t).toFixed(2)} s`); }
  }
  metrics.step(dt, holding);
  // a contact (a touch) while two or more cars are in the pit lane
  if (CONTACTS.touches > lastContacts) { { const inL = race.entries.filter((x) => x.physics.onPitLane); if (inL.some((a, i) => inL.slice(i + 1).some((b) => Math.hypot(a.physics.position.x - b.physics.position.x, a.physics.position.z - b.physics.position.z) < 6.5))) { pits.contacts += CONTACTS.touches - lastContacts; if (process.env.PITLOG) console.log(`  pit-lane contact at ${race.time.toFixed(1)} s: ${inL.map((x) => `${x.racer.code}${x.seat ? '*' : ''}(box ${x.pitStop.box?.k} ${x.pitStop.state} ${x.physics.speed.toFixed(1)} m/s s ${x.physics.pitS?.toFixed(0)})`).join(' ')}`); } } }
  lastContacts = CONTACTS.touches;
  if (process.env.HARDLOG && CONTACTS.hard > (globalThis.__hard ?? 0)) { // each hard contact: who, where, doing what (#152)
    const inv = race.entries.filter((x) => (CONTACTS.involving.get(x) ?? 0) > (x._inv ?? 0));
    const rear = CONTACTS.rearHard > (globalThis.__rearHard ?? 0);
    const desc = (x) => { const p = x.physics; return `${x.racer.code}${x.seat ? '*' : ''} lap ${x.lap} ${x.state ?? 'normal'} v ${p.speed.toFixed(0)}/${race.line.vAt(p.trackS).toFixed(0)} lat ${p.lateral.toFixed(1)}${race.flags.trouble(x) ? ' TROUBLE' : ''}${p.onPitLane ? ' PIT' : ''}${x.driver?.rec ? ' REC' : ''}${x.driver?.mistake ? ' MISTAKE' : ''}`; };
    const crowd = inv.length ? race.entries.filter((x) => !inv.includes(x) && Math.hypot(x.physics.position.x - inv[0].physics.position.x, x.physics.position.z - inv[0].physics.position.z) < 15).length : 0;
    console.log(`HARD t ${race.sinceGreen.toFixed(1)} s ${inv[0]?.physics.trackS.toFixed(0)} ${rear ? 'rear' : 'side'} crowd ${crowd}: ${inv.map(desc).join(' | ')}`);
  }
  if (process.env.HARDLOG) { globalThis.__hard = CONTACTS.hard; globalThis.__rearHard = CONTACTS.rearHard; for (const x of race.entries) x._inv = CONTACTS.involving.get(x) ?? 0; }
  for (const e of race.entries) {
    const s = stats.get(e);
    const live = !e.retired && !e.finished; // a retired car parked on a wall or in the gravel, or a finished one on its cool-down, is no longer racing: its frames don't count
    if (process.env.SPINLOG) { // a 'wide' mistake's outcome: how far past the asphalt's edge the car got, from its start to 4 s after its end (#269)
      const d = e.driver, ph = e.physics, w = (e.__wm ??= { m: null, off: -99, end: 0 });
      const mm = d.mistake?.kind === 'wide' ? d.mistake : null;
      const over = Math.abs(ph.lateral) - ph.track.hwNear(ph.trackIndex);
      if (mm && mm !== w.m) { if (w.m) console.log('WIDE ' + JSON.stringify({ car: e.racer.code, s: w.s, off: +w.off.toFixed(1), surf: w.surf })); w.m = mm; w.off = -99; w.s = Math.round(ph.trackS); w.end = 0; w.surf = 'asphalt'; }
      if (w.m) { if (over > w.off) { w.off = over; if (over > 0.3) w.surf = ph.surface; } if (!mm) { w.end += dt; if (w.end > 4) { console.log('WIDE ' + JSON.stringify({ car: e.racer.code, s: w.s, off: +w.off.toFixed(1), surf: w.surf })); w.m = null; } } }
    }
    if (process.env.SPINLOG) { // each spin (the car >57 deg off the road at speed): the 10 s before it, every 0.25 s (#269)
      const ph = e.physics, T = ph.track, sp = (e.__sp ??= { h: [], last: -99 });
      const hd = T.heading[T.wrap(ph.trackIndex < 0 ? 0 : ph.trackIndex)], dy = Math.atan2(Math.sin(ph.yaw - hd), Math.cos(ph.yaw - hd));
      if (frames % 30 === 0 && !ph.onPitLane) {
        const d = e.driver, ln = d.line, s0 = ph.trackS;
        let gap = 99, along = 0;
        for (const o of race.entries) { if (o === e || o.physics.onPitLane) continue; const dd = ((o.physics.trackS - s0 + P.length * 1.5) % P.length) - P.length / 2; if (Math.abs(dd) < 12) { const g = Math.abs(o.physics.lateral - ph.lateral); if (g < gap) { gap = g; along = dd; } } }
        sp.h.push({ t: +race.time.toFixed(1), s: Math.round(s0), v: +ph.speed.toFixed(1), plan: +(ln.vAt(s0)).toFixed(1), clear: ln.vAtClear ? +ln.vAtClear(s0).toFixed(1) : null, want: +(d.vWant ?? 0).toFixed(1), thr: +(ph.throttle ?? 0).toFixed(2), brk: +(ph.brake ?? 0).toFixed(2), rs: +Math.max(ph.wheels[2].slide, ph.wheels[3].slide).toFixed(1), fs: +Math.max(ph.wheels[0].slide, ph.wheels[1].slide).toFixed(1), lat: +ph.lateral.toFixed(1), line: +ln.latAt(s0).toFixed(1), hw: +T.hwNear(ph.trackIndex).toFixed(1), yaw: +dy.toFixed(2), crowd: +(d.crowdW ?? 0).toFixed(2), gap: +gap.toFixed(1), along: +along.toFixed(1), off: +(d.offset ?? 0).toFixed(1), surf: ph.surface, air: ph.airborne ? 1 : 0, mist: d.mistake?.kind ?? '-', tmp: Math.round(Math.min(...ph.wheels.map((w) => w.temp))), lap: Math.floor(e.progress / P.length) + 1 });
        if (sp.h.length > 40) sp.h.shift();
      }
      if (Math.abs(dy) > 1.0 && ph.speed > 8 && race.time - sp.last > 20 && race.time > 12) { sp.last = race.time; console.log('SPIN ' + JSON.stringify({ car: e.racer.code, s: Math.round(ph.trackS), lap: Math.floor(e.progress / P.length) + 1, t: +race.time.toFixed(1), h: sp.h.slice() })); }
    }
    if (process.env.STOPLOG) { // cars stopped dead on the track: where, how, for how long (a trace for #258-style questions)
      const ph = e.physics, st = (e.__stop ??= { t: 0, ev: null });
      const slow = Math.abs(ph.speed) < 1.4 && !ph.onPitLane && !e.finished;
      if (slow) { st.t += dt; if (st.t > 1 && !st.ev) { const h = ph.track.heading[ph.track.wrap(ph.trackIndex < 0 ? 0 : ph.trackIndex)], d = Math.atan2(Math.sin(ph.yaw - h), Math.cos(ph.yaw - h)); st.ev = { t0: race.time - st.t, car: e.racer.code, lap: Math.floor(e.progress / P.length) + 1, s: Math.round(ph.trackS), lat: +ph.lateral.toFixed(1), surf: ph.surface, face: Math.round(Math.abs(d) * 57.3), wall: ph.wallTouch ? 1 : 0, hw: +ph.track.hwNear(ph.trackIndex).toFixed(1), rec: e.driver.rec ? (e.driver.rec.phase ?? 'rec') : (e.driver.stuck > 0.5 ? 'stuck' : '-'), tries: e.driver.tries ?? 0, wing: +(ph.damage.wing[0] + ph.damage.wing[1]).toFixed(2), air: +Math.min(...ph.damage.air).toFixed(2), yellow: race.flags?.restricted?.(ph.trackS) ? 1 : 0, sc: race.sc ? 1 : 0, mist: e.driver.mistake?.kind ?? '-', resp: stats.get(e).respawn }; } }
      else { if (st.ev) { st.ev.dur = +(race.time - st.ev.t0).toFixed(1); st.ev.tTo = Math.round(race.time); st.ev.respAfter = stats.get(e).respawn - st.ev.resp; console.log('STOP ' + JSON.stringify(st.ev)); } st.t = 0; st.ev = null; }
    }
    if (process.env.HITS === '2') { const h = (e.__h ??= []); if (frames % 15 === 0) { const ph = e.physics; const near = race.entries.filter((o) => o !== e).map((o) => [Math.hypot(o.physics.position.x - ph.position.x, o.physics.position.z - ph.position.z), o]).sort((a, b) => a[0] - b[0])[0]; h.push(`s ${ph.trackS.toFixed(0)} vwant ${((e.driver.vWant ?? 0) * 3.6).toFixed(0)} thr ${(ph.input?.throttle ?? ph.throttle ?? 0).toFixed?.(1)} brk ${(ph.input?.brake ?? ph.brake ?? 0).toFixed?.(1)} slide ${Math.max(...ph.wheels.map((w) => w.slide)).toFixed(1)} v ${(ph.speed * 3.6).toFixed(0)} plan ${(race.line.vAt(ph.trackS) * 3.6).toFixed(0)} lat ${ph.lateral.toFixed(1)} line ${race.line.latAt(ph.trackS).toFixed(1)} ${ph.surface} near ${near[0].toFixed(1)}m ${near[1].team.name} dl ${(near[1].physics.lateral - ph.lateral).toFixed(1)}`); if (h.length > +(process.env.HIST ?? 24)) h.shift(); } }
    if (live && e.physics.wallHit > 0.05) { s.wall++; if (process.env.HITS === '2' && !e.__dumped && e.__h) { e.__dumped = 1; console.log('HISTORY', e.team.name, '\n  ' + e.__h.join('\n  ')); } if (process.env.HITS && !e.__hit) { e.__hit = 1; const ph = e.physics; console.log('HIT', ph.trackS.toFixed(0), 'v', (ph.speed * 3.6).toFixed(0), 'plan', (race.line.vAt(ph.trackS) * 3.6).toFixed(0), 'lat', ph.lateral.toFixed(1), 'line', race.line.latAt(ph.trackS).toFixed(1), 'surf', ph.surface, 'lap', Math.floor(e.progress / P.length) + 1, 'fuel', (ph.fuel ?? 0).toFixed?.(0), 'wear', Math.round(Math.max(...ph.wheels.map((w) => w.wear)) * 100), 'nearest', race.entries.filter((o) => o !== e).map((o) => Math.hypot(o.physics.position.x - ph.position.x, o.physics.position.z - ph.position.z)).sort((a, b) => a - b)[0].toFixed(1), 'm', e.team.name); }
      if (process.env.HITS) globalThis.__hits.set(Math.floor(e.physics.trackS / 50), (globalThis.__hits.get(Math.floor(e.physics.trackS / 50)) ?? 0) + 1); }
    if (live && e.physics.wallTouch) s.touch++;
    if (process.env.PINLOG) { // what a car did in the 10 s before it pinned: its lateral, the road's limits, the cars within 8 m on each side (dl>0 = to the left)
      const h = (e.__ph ??= []);
      if (frames % 15 === 0) {
        const ph = e.physics, lim = race.line.limits?.(ph.trackS) ?? {};
        const nb = race.entries.filter((o) => o !== e && Math.hypot(o.physics.position.x - ph.position.x, o.physics.position.z - ph.position.z) < 25).map((o) => `${o.racer.code}:${(o.physics.lateral - ph.lateral).toFixed(1)}/${(((o.physics.trackS - ph.trackS + P.length * 1.5) % P.length) - P.length / 2).toFixed(1)}`).join(' ');
        h.push(`t ${race.time.toFixed(1)} s ${ph.trackS.toFixed(0)} v ${(ph.speed * 3.6).toFixed(0)} lat ${ph.lateral.toFixed(1)} lim ${lim.right?.toFixed?.(1)}..${lim.left?.toFixed?.(1)} line ${race.line.latAt(ph.trackS).toFixed(1)} [${nb}]${ph.wallTouch ? ' WALL' : ''} hit ${(ph.wallHit ?? 0).toFixed(2)} ${ph.surface} brk ${(ph.input?.brake ?? ph.brake ?? 0).toFixed?.(1)} thr ${(ph.input?.throttle ?? ph.throttle ?? 0).toFixed?.(1)} off ${(e.driver?.offset ?? 0).toFixed(1)}>${(e.driver?.offsetTarget ?? 0).toFixed(1)} yaw ${(((ph.yaw - ph.track.heading[ph.track.wrap(ph.trackIndex < 0 ? 0 : ph.trackIndex)] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI).toFixed(2)} ${e.driver?.mode ?? ''}`);
        if (h.length > 40) h.shift();
      }
    }
    if (process.env.DEPLOG) { // each departure (a car's first frame off the asphalt) between s DEPLOG=from-to: the 5 s before it, every 0.25 s
      const [d0, d1] = process.env.DEPLOG.split('-').map(Number), ph = e.physics, h = (e.__dh ??= []);
      const offNow = ['grass', 'gravel', 'runoff'].includes(ph.surface);
      if (frames % 15 === 0) {
        const lim = race.line.limits?.(ph.trackS) ?? {};
        const nb = race.entries.filter((o) => o !== e && Math.hypot(o.physics.position.x - ph.position.x, o.physics.position.z - ph.position.z) < 30).map((o) => `${o.racer.code}${o.state?.[0] ?? '?'}:${(o.physics.lateral - ph.lateral).toFixed(1)}/${(((o.physics.trackS - ph.trackS + P.length * 1.5) % P.length) - P.length / 2).toFixed(1)}`).join(' ');
        h.push(`t ${race.time.toFixed(1)} s ${ph.trackS.toFixed(0)} v ${(ph.speed * 3.6).toFixed(0)} lat ${ph.lateral.toFixed(1)} lim ${lim.right?.toFixed?.(1)}..${lim.left?.toFixed?.(1)} line ${race.line.latAt(ph.trackS).toFixed(1)} ${ph.surface} ${e.state ?? ''} off ${(e.driver?.offset ?? 0).toFixed(1)}>${(e.driver?.offsetTarget ?? 0).toFixed(1)} brk ${(ph.input?.brake ?? ph.brake ?? 0).toFixed?.(1)} [${nb}]`);
        if (h.length > 24) h.shift();
      }
      if (live && e.__prevS !== undefined && e.__prevS < d0 && ph.trackS >= d0 && ph.trackS - e.__prevS < 50) { // entering the stretch: how it came in (the 2 s before)
        const last = h.slice(-8), ovdef = last.some((x) => / (overtake|defend) /.test(x)), nbr = last.some((x) => /\[.+\]/.test(x));
        e.__cls = ovdef ? (nbr ? 'traffic' : 'stale') : nbr ? 'near' : 'alone';
        console.log('PASS', e.__cls);
      }
      e.__prevS = ph.trackS;
      if (live && offNow && !e.__wasOff && ph.trackS >= d0 && ph.trackS <= d1) console.log('DEP', e.__cls ?? '?', e.racer.code, e.state, 'lap', Math.floor(e.progress / P.length) + 1, 't', race.time.toFixed(1), '\n  ' + h.slice(-16).join('\n  '));
      e.__wasOff = offNow;
    }
    if (live) { // tyre wear: the most any wheel reaches, and the time spent above 80/85/90%
      const w = Math.max(...e.physics.wheels.map((x) => x.wear)), l = wearLog.get(e);
      l.max = Math.max(l.max, w);
      if (!e.physics.onPitLane) l.last = w;
      if (w > 0.8) l.t80 += dt;
      if (w > 0.85) l.t85 += dt;
      if (w > 0.9) l.t90 += dt;
    }
    if (process.env.PITTRACE && e.racer.code === process.env.PITTRACE && frames % 60 === 0) { const lp = e.progress / P.length; if (lp > 1.6 && lp < 3.2) console.log('PT', lp.toFixed(2), 's', e.physics.trackS.toFixed(0), 'pit', e.driver?.pit?.phase ?? '-', e.pitStop?.state, 'lane', e.physics.onPitLane, 'v', (e.physics.speed * 3.6).toFixed(0), 'wear', Math.max(...e.physics.wheels.map((w) => w.wear)).toFixed(2), 'lap', e.lap, 'planLap', e.driver?.planLap, 'sc', !!race.sc, 'yellow', !!race.flags?.restricted?.(e.physics.trackS)); }
    // pinned: touching a wall at a crawl, frame after frame
    if (live && e.physics.wallTouch && Math.abs(e.physics.speed) < 2) {
      s.pinRun += dt;
      if (s.pinRun > 1 && s.pinRun - dt <= 1) { s.pinned++; if (process.env.PINLOG) console.log('PIN', e.racer.code, 'lap', Math.floor(e.progress / P.length) + 1, 't', race.time.toFixed(1), '\n  ' + (e.__ph ?? []).slice(-40).join('\n  ')); }
    } else {
      if (s.pinRun > 1) s.pinnedTime += s.pinRun;
      s.pinRun = 0;
    }
    const box = e.pitStop?.box?.k;
    const ps = e.pitStop;
    // a car waiting for its team's box behind the teammate in it (#152: two cars share a box)
    if (ps?.box && e.physics.onPitLane && ps.state === 'approach' && Math.abs(e.physics.speed) < 0.5 && ps.distance > 3) { pits.queue += dt; pits.queued.add(e); }
    // released from the box (a 4 s window): does it pull out with another car close behind it on the fast lane, at speed? (an unsafe release)
    if (ps?.released) { pits.releases++; e._rel = { until: race.time + 4, flagged: false }; }
    if (e._rel && race.time < e._rel.until && !e._rel.flagged && e.physics.onPitLane && P.pit && e.physics.speed > 1) {
      const pit = P.pit, me = pit.query(e.physics.position.x, e.physics.position.z, e.physics.pitIndex);
      for (const o of race.entries) {
        if (o === e || !o.physics.onPitLane || o.physics.ghost || o.physics.speed < 6) continue;
        const q = pit.query(o.physics.position.x, o.physics.position.z, o.physics.pitIndex);
        const d = me.s - q.s;
        if (d > 0 && d < 8 && Math.abs(q.lateral) < 3.5) {
          pits.unsafe++;
          e._rel.flagged = true;
          if (process.env.PITLOG) console.log(`  unsafe release at ${race.time.toFixed(1)} s: ${e.racer.code}${e.seat ? '*' : ''} (box ${ps.box.k}) with ${o.racer.code}${o.seat ? '*' : ''} ${d.toFixed(1)} m behind at ${o.physics.speed.toFixed(0)} m/s`);
          break;
        }
      }
    }
    if (e.physics.onPitLane) {
      if (!inLane.has(e)) inLane.set(e, { t: race.time, stints: stints.get(e).length });
      if (e.physics.wallTouch) pits.touch++;
      if (e.physics.wallHit > 0.05) {
        pits.wall++;
        if (process.env.HITS === '2' && !e._wlh && e.__h) { e._wlh = 1; console.log('PITWALL HISTORY', e.racer.code, '\n  ' + e.__h.slice(-(+(process.env.HIST ?? 24))).join('\n  ')); }
        if (process.env.PITLOG && !e._wl) { e._wl = true; console.log(`  pit-lane wall at ${race.time.toFixed(1)} s: ${e.racer.code}${e.seat ? '*' : ''} box ${box} ${e.pitStop.state} ${e.physics.speed.toFixed(1)} m/s s ${e.physics.pitS?.toFixed(0)} (box s ${e.pitStop.box?.s.toFixed(0)}) lateral ${e.physics.pitLateral?.toFixed?.(1)} near: ${race.entries.filter((x) => x !== e && Math.hypot(x.physics.position.x - e.physics.position.x, x.physics.position.z - e.physics.position.z) < 25).map((x) => `${x.racer.code}${x.seat ? '*' : ''} ${Math.hypot(x.physics.position.x - e.physics.position.x, x.physics.position.z - e.physics.position.z).toFixed(1)} m ${x.physics.speed.toFixed(0)} m/s`).join(', ')} others: ${race.entries.filter((x) => x !== e && x.physics.onPitLane).map((x) => `${x.racer.code}${x.seat ? '*' : ''} ${x.pitStop.state} s ${x.physics.pitS?.toFixed(0)}`).join(', ')}`); }
        pits.byBox.set(box, (pits.byBox.get(box) ?? 0) + 1);
      }
    } else if (inLane.has(e)) {
      // a stop: serviced on this run down the lane (not a respawn out of it, or a missed box)
      const lane = inLane.get(e);
      if (stints.get(e).length > lane.stints) {
        pits.stops++;
        pits.stopsBy.set(e, (pits.stopsBy.get(e) ?? 0) + 1);
        pits.laneTime += race.time - lane.t;
        pits.boxes.add(box);
      }
      inLane.delete(e);
      e._wl = false;
    }
    if (live && ['grass', 'gravel', 'runoff'].includes(e.physics.surface)) { s.off++; if (process.env.OFFLOG) { const b = Math.floor((e.physics.trackS ?? 0) / 50); (globalThis.__off ??= new Map()).set(b, (globalThis.__off.get(b) ?? 0) + dt); } }
    if (e.lap !== s.lastLap && e.lap >= 1) {
      if (s.lapStart !== null && (!e.finished || s.lastLap < e.lap)) {
        s.best = Math.min(s.best, race.time - s.lapStart);
        s.laps[s.lastLap - 1] = race.time - s.lapStart;
      }
      // (not from the grid ahead of the line, TrackPath.gridAt: lap 1 is then a part lap, untimed)
      s.lapStart = e.progress - (e.lap - 1) * P.length < 50 ? race.time : null;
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
{
  // teammates (#152): both cars of a team stopped, the queue for the shared box, and the safety of the release
  const pairs = new Map();
  for (const e of race.entries) pairs.set(e.team.id, [...(pairs.get(e.team.id) ?? []), e]);
  const two = [...pairs.values()].filter((c) => c.length === 2);
  const both = two.filter((c) => c.every((e) => pits.stopsBy.has(e))).length;
  const lost = (k) => race.entries.reduce((n, e) => n + (e.driver?.[k] ?? 0), 0);
  console.log(`stops called off: missed the lane ${lost('missedEntry')}, blocked at the entry ${lost('blockedEntry')}, missed the box ${lost('missedBox')}, off the line at the entry ${lost('offLine')}`);
  if (two.length) console.log(`teams of two: ${two.length}, both cars stopped: ${both}; waited for the box: ${pits.queued.size} cars, ${pits.queue.toFixed(1)} s in all; releases ${pits.releases}, unsafe ${pits.unsafe}; pit-lane car contacts ${pits.contacts}`);
  else console.log(`pit lane: releases ${pits.releases}, unsafe ${pits.unsafe}, car contacts ${pits.contacts}`);
}
if (process.env.WEARLOG) { // one WEAR line per race: the car-laps (a lap is race lap time / laps) above 80/85/90%, the worst wear, the wear at each stop
  const lapT = race.time / Math.max(1, laps), rows = [...wearLog.values()];
  console.log('WEAR ' + JSON.stringify({ track: id, seed: +(process.env.SEED ?? 1), level, laps, maxWear: +Math.max(...rows.map((r) => r.max)).toFixed(2), carLaps80: +(rows.reduce((a, r) => a + r.t80, 0) / lapT).toFixed(2), carLaps85: +(rows.reduce((a, r) => a + r.t85, 0) / lapT).toFixed(2), carLaps90: +(rows.reduce((a, r) => a + r.t90, 0) / lapT).toFixed(2), stops: rows.flatMap((r) => r.stops), noStop: rows.filter((r) => !r.stops.length).length, player: (() => { const i = race.entries.findIndex((e) => e.isPlayer); return { stops: rows[i].stops.length, max: +rows[i].max.toFixed(2), wearAtStop: rows[i].stops.map((s) => s.wear) }; })(), aiStops: rows.reduce((a, r, i) => a + (race.entries[i].isPlayer ? 0 : r.stops.length), 0), cars: rows.length, worn: race.entries.map((e, i) => ({ code: e.racer.code, box: !!e.pitStop?.box, player: !!e.isPlayer, style: e.driver?.baseStyle?.name ?? '?', bias: +(e.driver?.tyreBias ?? 0).toFixed(2), stops: rows[i].stops.length, max: +rows[i].max.toFixed(2), t90: +rows[i].t90.toFixed(0), lapsDone: +(e.progress / P.length).toFixed(1), ret: !!e.retired, pitResp: stats.get(e).pitResp ?? 0, ab: { m: e.driver?.missedEntry ?? 0, o: e.driver?.offLine ?? 0, b: e.driver?.blockedEntry ?? 0, x: e.driver?.missedBox ?? 0 } })).filter((c) => c.max > 0.88), sc: !!process.env.SC }));
}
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
  if (process.env.BRAKEZONES) console.log((globalThis.__bz?.zones ?? []).map((z) => 'BZ ' + z).join('\n'));
  console.log(boards ? `braking boards broken: ${boards.broken} of ${boards.boards.length}${boardHits.length ? ` (${boardHits.join('; ')})` : ''}` : 'braking boards: none to hit');
  if (process.env.JSON) {
    const all = [...stats.values()], sum = (k) => all.reduce((a, x) => a + x[k], 0);
    const best = Math.min(...all.map((x) => x.best));
    console.log('RESULT ' + JSON.stringify({
      track: id, laps, opponents, level, seed: +(process.env.SEED ?? 1), chaos: +(process.env.CHAOS ?? 0.4), digest,
      time: +race.time.toFixed(1), finished: race.entries.filter((e) => e.finished).length, retired: race.entries.filter((e) => e.retired).length,
      wallTouch: sum('touch'), wallHit: sum('wall'), pinned: sum('pinned'), pinnedTime: +sum('pinnedTime').toFixed(1), respawns: sum('respawn'), offTime: +(sum('off') * dt).toFixed(1),
      touches: CONTACTS.touches, hard: CONTACTS.hard, rear: CONTACTS.rear, rearHard: CONTACTS.rearHard, launches: CONTACTS.launches, punctures: tyreDamage.punctures, wheels: tyreDamage.wheels,
      boards: boards?.broken ?? 0,
      stops: pits.stops, ...tyreFigures(), pitWall: pits.wall, pitTouch: pits.touch, pitQueue: +pits.queue.toFixed(1), pitLaneTime: pits.stops ? +(pits.laneTime / pits.stops).toFixed(2) : null, missedBox: race.entries.reduce((a, e) => a + (e.driver?.missedBox ?? 0), 0), abandoned: race.entries.reduce((a, e) => a + (e.driver?.missedEntry ?? 0) + (e.driver?.offLine ?? 0) + (e.driver?.blockedEntry ?? 0), 0), pitUnsafe: pits.unsafe, pitContacts: pits.contacts, best: best < Infinity ? +best.toFixed(3) : null, yellows: race.flags.stats.yellows, safetyCars: race.flags.stats.safetyCars,
      passes: rm.passes, swaps: rm.swaps, real: rm.real, where: rm.where, failed: rm.failed, byStyle: rm.byStyle, defends: rm.defends, stuckBehind: +rm.stuckBehindPerCarLap.toFixed(2), closePairs: +rm.closePairs.toFixed(1), closeStart: +rm.closeStart.toFixed(1), startTouches: rm.start.touches, startHard: rm.start.hard, stopped: rm.stopped,
    }));
  }
}

if (process.env.HITS) console.log('HITS', JSON.stringify([...globalThis.__hits].sort((a, b) => b[1] - a[1]).slice(0, 400).map(([k, n]) => `${k * 50}:${n}`)));

if (process.env.OFFLOG && globalThis.__off) console.log('OFFBINS ' + JSON.stringify([...globalThis.__off].sort((a, b) => a[0] - b[0]).map(([b, t]) => [b * 50, +t.toFixed(1)])));

if (process.env.SPINLOG) { const by = {}; for (const e of race.entries) { const d = e.driver, k = e.style?.name ?? '?'; const o = (by[k] ??= { snaps: 0, drawn: 0, caught: 0, mistakes: 0 }); o.snaps += d.snaps ?? 0; o.drawn += d.snapsDrawn ?? 0; o.caught += d.snapsCaught ?? 0; o.mistakes += d.mistakes ?? 0; } console.log('SNAPS ' + JSON.stringify(by)); }

if (process.env.WINGLOG) {
  // a half is lost when its level reaches 1 (broken off), an endplate when it passes ENDPLATE_OFF; per cause, the event that did it
  const by = {};
  for (const w of wingLog) {
    const c = (by[w.cause] ??= { events: 0, endplate: 0, half: 0 });
    c.events++;
    if (w.before < 0.4 && w.level >= 0.4 && w.level < 1) c.endplate++;
    if (w.before < 1 && w.level >= 1) c.half++;
  }
  console.log('WING ' + JSON.stringify({ track: id, seed: +(process.env.SEED ?? 1), level, by, lost: wingLog.filter((w) => w.before < 1 && w.level >= 1).map((w) => ({ t: w.t, car: w.car, lap: w.lap, cause: w.cause, before: +w.before.toFixed(2), closing: +w.closing.toFixed(1), depth: +w.depth.toFixed(2) })) }));
}
