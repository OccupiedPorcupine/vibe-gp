// Measure how hard a racing lap works the tyres on each circuit and write src/tracks/tyrework.js.
//
//   node scripts/tyre-work.mjs [trackId ...]     (default: every track; the rest are kept)
//
// Tyre wear goes with how hard each tyre works (updateTyreState in src/physics.js): per metre,
// TYRE.wearBase + TYRE.wearWork · use², over the track's TYRE_WORK for that axle. The divisors
// are measured here: headless 3-lap AI races (seeds 41 and 42, every car, the pit lane and the
// grid left out), the distance-weighted mean of wearBase + wearWork · use² on each wheel, the
// larger of each axle's two: [front, rear]. So each axle wears a racing lap as it did when wear
// went with distance alone, on every circuit: race-distance scaling, stint lengths and the
// car's balance as its tyres wear all hold. Within the lap, braking and traction zones wear
// the tread several times as fast as the straights.
// Regenerate after changing the car physics, the AI or a track.
import { writeFileSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };

const SEEDS = [41, 42];
const FILE = new URL('../src/tracks/tyrework.js', import.meta.url);

if (process.argv[2] === '--one') {
  // child: one race, prints { id, d: [m per wheel], work: [sum of work · m per wheel] }
  const [, , , id, seed] = process.argv;
  const { TRACKS } = await import('../src/tracks/index.js');
  const { TrackPath } = await import('../src/trackPath.js');
  const { CarPhysics } = await import('../src/physics.js');
  const { TYRE } = await import('../src/tyres.js');
  const { TEAMS } = await import('../src/teams.js');
  const { Race, AIDriver, teamPace } = await import('../src/ai.js');
  const P = new TrackPath(TRACKS.find((t) => t.id === id));
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { laps: 3, seed: +seed });
  player.reset(race.playerGrid());
  race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
  race.player.driver.race = race;
  const d = [0, 0, 0, 0], work = [0, 0, 0, 0];
  let counting = false;
  const orig = CarPhysics.prototype.updateTyreState;
  CarPhysics.prototype.updateTyreState = function (dt) {
    orig.call(this, dt);
    if (!counting || this.onPitLane) return;
    this.wheels.forEach((w, i) => {
      const m = (w.rollSpeed || 0) * dt;
      d[i] += m;
      work[i] += m * (TYRE.wearBase + TYRE.wearWork * w.use * w.use);
    });
  };
  const dt = 1 / 120;
  let hold = 3.6;
  while (race.finishOrder.length < race.entries.filter((e) => !e.retired).length && race.time < Math.max(1200, (3 * P.length) / 25)) {
    const holding = hold > 0;
    hold -= dt;
    counting = !holding;
    const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    race.stepAI(holding, dt);
  }
  console.log(JSON.stringify({ id, d, work }));
  process.exit(0);
}

const { TRACKS } = await import('../src/tracks/index.js');
const { TYRE_WORK } = await import('../src/tracks/tyrework.js');
const ids = process.argv.length > 2 ? process.argv.slice(2) : TRACKS.map((t) => t.id);
const jobs = ids.flatMap((id) => SEEDS.map((seed) => [id, seed]));
const runs = [];
await new Promise((done) => {
  let next = 0, running = 0;
  const launch = () => {
    if (next >= jobs.length && running === 0) return done();
    while (running < +(process.env.JOBS ?? Math.max(1, cpus().length - 2)) && next < jobs.length) {
      const [id, seed] = jobs[next++];
      running++;
      let out = '';
      const child = spawn(process.execPath, [process.argv[1], '--one', id, String(seed)], { stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.on('data', (b) => (out += b));
      child.on('close', () => {
        running--;
        runs.push(JSON.parse(out.trim().split('\n').pop()));
        console.log(`${id} seed ${seed} done`);
        launch();
      });
    }
  };
  launch();
});
const table = { ...TYRE_WORK };
for (const id of ids) {
  const mine = runs.filter((r) => r.id === id);
  const per = [0, 1, 2, 3].map((i) => mine.reduce((a, r) => a + r.work[i], 0) / mine.reduce((a, r) => a + r.d[i], 0));
  table[id] = [Math.max(per[0], per[1]), Math.max(per[2], per[3])].map((x) => Math.round(x * 1000) / 1000);
  console.log(`${id}: ${per.map((x) => x.toFixed(3)).join(' ')} -> ${table[id]}`);
}
const body = Object.keys(table).sort().map((id) => `  ${id}: [${table[id].join(', ')}],`).join('\n');
const header = readFileSync(FILE, 'utf8').split('export const TYRE_WORK')[0];
writeFileSync(FILE, `${header}export const TYRE_WORK = {\n${body}\n};\n`);
await (await import('./profile-geo.mjs')).recordProfileGeo('tyre', TRACKS.filter((t) => ids.includes(t.id)));
