// The AI's ceiling lap (#145): a lone car at the full line speed (top 1) and the plan's full braking (brake 1), no mistakes,
// against the ideal lap (scripts/ideal-lap.mjs), split by class (brake, corner, accel, straight). Then each level's lone lap
// as a share of the ceiling lap, to check that a change to the controller keeps every level's pace share.
//
//   taskpolicy -c utility node scripts/pace-ceiling.mjs [--track a,b,...] [--seeds 2] [--json file]
//   ZONE=silverstone:600-1100 prints the ceiling lap's speed against the ideal lap's every 10 m; CEIL_BRAKE=1.1 changes the ceiling's brake share
//
// Per track: ideal lap, ceiling lap, gap (ceiling / ideal - 1), the gap's split by class, and per level lap / ceiling lap
// (Easy, Normal, Hard, Expert). The tracks default to a spread of nine; the lap is the best of two timed laps from a standing
// start with the fuel the car is tuned at, alone on track.
import { writeFileSync } from 'node:fs';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics, FUEL } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, LEVELS, teamPace, racingLine } = await import('../src/ai.js');
const { idealLap, idealSplit, SPLIT_CLASSES } = await import('./ideal-lap.mjs');

const dt = 1 / 120;
const args = process.argv.slice(2);
const opt = { tracks: ['silverstone', 'spa', 'monza', 'monaco', 'baku', 'singapore', 'interlagos', 'istanbul', 'miami'], seeds: 2, json: null };
for (let k = 0; k < args.length; k++) {
  if (args[k] === '--track') opt.tracks = args[++k].split(',');
  else if (args[k] === '--seeds') opt.seeds = +args[++k];
  else if (args[k] === '--json') opt.json = args[++k];
}

/** Two timed laps from a standing start; the best lap's time and its speed trace. `knobs`: { pace, brake, look }. */
function lap(P, seed, knobs) {
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[0], player, TEAMS, { opponents: 0, laps: 3, level: 'expert', seed, chaos: 0 });
  Object.assign(player, { startFuel: FUEL?.ref, fuelScale: 0 });
  player.reset(race.playerGrid());
  const e = race.player;
  const drv = new AIDriver(e, race.line, { pace: knobs.pace, margin: knobs.brake, look: knobs.look, reaction: 0.1, seed });
  drv.style = { ...drv.style, mistakes: 0 };
  e.driver = drv;
  const traces = [new Float32Array(P.N), new Float32Array(P.N)], extra = [{ lat: new Float32Array(P.N), sf: new Float32Array(P.N), sr: new Float32Array(P.N) }, { lat: new Float32Array(P.N), sf: new Float32Array(P.N), sr: new Float32Array(P.N) }];
  const marks = [];
  let lastLap = 0;
  const cap = Math.max(600, (3 * P.length) / 15);
  while (race.time < cap) {
    player.step(drv.drive(race.entries, race.sinceGreen, dt), dt);
    race.stepAI(false, dt);
    if (e.lap !== lastLap) { lastLap = e.lap; marks.push(race.time); if (marks.length === 3) break; }
    const k = marks.length - 1;
    if (k >= 0 && k < 2) { const ti = player.trackIndex; traces[k][ti] = player.speed; extra[k].lat[ti] = player.lateral; extra[k].sf[ti] = Math.max(player.wheels[0].slide, player.wheels[1].slide); extra[k].sr[ti] = Math.max(player.wheels[2].slide, player.wheels[3].slide); }
  }
  const laps = [marks[1] - marks[0], marks[2] - marks[1]].map((x) => (Number.isFinite(x) ? x : null));
  const best = laps[1] !== null && (laps[0] === null || laps[1] <= laps[0]) ? 1 : 0;
  return { time: laps[best], trace: traces[best], extra: extra[best], line: race.line };
}

const median = (xs) => { const a = xs.filter((x) => x != null).sort((p, q) => p - q); return a.length ? a[Math.floor(a.length / 2)] : null; };
const out = [];
if (process.env.ZONE) { // ZONE=track:from-to: the ceiling lap's speed against the ideal lap's through a stretch, every 10 m
  const [id, rng] = process.env.ZONE.split(':'), [a, b] = rng.split('-').map(Number);
  const P = new TrackPath(TRACKS.find((t) => t.id === id)), ideal = idealLap(P), r = lap(P, 1, { pace: 1, brake: +(process.env.CEIL_BRAKE ?? 1), look: LEVELS.expert.look }), pl = racingLine(P);
  for (let m = a; m <= b; m += 10) { const i = P.wrap(Math.round(m / P.ds)); console.log(m, ideal.cls[i], 'off', (r.extra.lat[i] - r.line.latAt(m)).toFixed(1), 'slide f/r', r.extra.sf[i].toFixed(2), r.extra.sr[i].toFixed(2), 'ideal', (ideal.v[i] * 3.6).toFixed(0), 'ai', (r.trace[i] * 3.6).toFixed(0), 'plan', (pl.vAt(m) * 3.6).toFixed(0)); }
  process.exit(0);
}
const LV = ['easy', 'normal', 'hard', 'expert'];
console.log(`track        ideal    ceiling  gap     ${SPLIT_CLASSES.map((c) => c.padEnd(8)).join('')}| level lap / ceiling lap: ${LV.join(' ')}`);
for (const id of opt.tracks) {
  const def = TRACKS.find((t) => t.id === id);
  if (!def) throw new Error(`no track ${id}`);
  const P = new TrackPath(def);
  const ideal = idealLap(P);
  const seeds = Array.from({ length: opt.seeds }, (_, k) => k + 1);
  const ceil = seeds.map((seed) => lap(P, seed, { pace: 1, brake: +(process.env.CEIL_BRAKE ?? 1), look: LEVELS.expert.look }));
  const ct = median(ceil.map((r) => r.time));
  const split = Object.fromEntries(SPLIT_CLASSES.map((c) => [c, median(ceil.map((r) => (r.time ? idealSplit(P, ideal, r.trace, r.time - ideal.time)[c] : null)))]));
  const levels = Object.fromEntries(LV.map((lv) => [lv, median(seeds.map((seed) => lap(P, seed, { pace: teamPace(0, lv), brake: LEVELS[lv].brake, look: LEVELS[lv].look }).time)) / ct]));
  const row = { id, ideal: ideal.time, ceiling: ct, gap: ct / ideal.time - 1, split, levels };
  out.push(row);
  console.log(`${id.padEnd(12)} ${ideal.time.toFixed(2).padStart(7)} ${ct.toFixed(2).padStart(8)} ${(row.gap * 100).toFixed(1).padStart(5)}%  ${SPLIT_CLASSES.map((c) => (split[c] ?? 0).toFixed(2).padStart(7) + ' ').join('')}| ${LV.map((lv) => levels[lv].toFixed(4)).join(' ')}`);
}
const mean = (f) => out.reduce((a, r) => a + f(r), 0) / out.length;
console.log(`mean gap ${(mean((r) => r.gap) * 100).toFixed(2)}%; ratio ${LV.map((lv) => `${lv} ${mean((r) => r.levels[lv]).toFixed(4)}`).join(', ')}`);
if (opt.json) writeFileSync(opt.json, JSON.stringify(out, null, 1));
