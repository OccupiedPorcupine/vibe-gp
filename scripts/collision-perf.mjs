// How long collision takes (#19): collideCars() (every pair of cars, src/ai.js) and
// collideWalls() (each car against the walls, src/physics.js) in a race with resets on, per
// physics step (1/120 s), against the whole step of the field (Race.stepAI: driving, physics
// and collision). The game races at most 11 cars (the player and ten AI); a field of 20 (the
// teams again) shows how it grows. Target: collision under about 0.1 ms a step.
//
//   node scripts/collision-perf.mjs [tracks=monaco,spa,suzuka] [seconds=150] [fields=11,20]
//   SPIKES=1: every step whose collision took over 0.5 ms (V8 recompiling, mostly)
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, CONTACTS } = await import('../src/ai.js');

const tracks = (process.argv[2] || 'monaco,spa,suzuka').split(',');
const seconds = +(process.argv[3] ?? 150);
const fields = (process.argv[4] || '11,20').split(',').map(Number);

// collideWalls: time each call (CarPhysics.step calls it as a method)
let wallMs = 0, wallCalls = 0;
const walls = CarPhysics.prototype.collideWalls;
CarPhysics.prototype.collideWalls = function (...a) {
  const t0 = performance.now();
  const r = walls.apply(this, a);
  wallMs += performance.now() - t0;
  wallCalls++;
  return r;
};
CONTACTS.timing = true;

const us = (ms) => (ms * 1000).toFixed(1).padStart(6);
const pct = (l, q) => l[Math.min(l.length - 1, Math.floor(l.length * q))];
console.log(`collision time per physics step (µs), ${seconds} s of racing from the green, resets on`);
let worst = 0;
for (const id of tracks) {
  for (const n of fields) {
    const P = new TrackPath(TRACKS.find((t) => t.id === id));
    const player = new CarPhysics(P, P.gridPose(0));
    const teams = n > TEAMS.length ? Array.from({ length: n }, (_, i) => TEAMS[i % TEAMS.length]) : TEAMS;
    const playerTeam = TEAMS[TEAMS.length - 1];
    const race = new Race(P, playerTeam, player, teams, { opponents: n - 1, laps: 20, seed: 1 });
    player.reset(race.playerGrid());
    race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
    race.player.driver.race = race;
    const dt = 1 / 120;
    let hold = 3.6;
    const cars = [], wall = [], step = [];
    while (race.sinceGreen < seconds) {
      const holding = hold > 0;
      hold -= dt;
      const c0 = CONTACTS.ms, w0 = wallMs, t0 = performance.now();
      const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
      player.step(holding ? { ...ctl, hold: true } : ctl, dt);
      race.stepAI(holding, dt, { resets: true, safetyCar: true });
      const t1 = performance.now();
      if (holding) continue;
      cars.push(CONTACTS.ms - c0);
      wall.push(wallMs - w0);
      step.push(t1 - t0);
      if (process.env.SPIKES && cars.at(-1) + wall.at(-1) > 0.5) console.log(`  spike at ${race.sinceGreen.toFixed(2)} s: collideCars ${us(cars.at(-1))} collideWalls ${us(wall.at(-1))}`);
    }
    const both = cars.map((c, i) => c + wall[i]);
    const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    const sorted = (l) => [...l].sort((a, b) => a - b);
    const [sc, sw, sb] = [sorted(cars), sorted(wall), sorted(both)];
    worst = Math.max(worst, mean(both));
    console.log(`${id.padEnd(13)} ${String(race.entries.length).padStart(2)} cars  collideCars ${us(mean(cars))} (p99 ${us(pct(sc, 0.99))})  collideWalls ${us(mean(wall))} (p99 ${us(pct(sw, 0.99))})  both ${us(mean(both))} (p99 ${us(pct(sb, 0.99))}, max ${us(sb.at(-1))})  of a step ${us(mean(step))}: ${((100 * mean(both)) / mean(step)).toFixed(1)}%`);
  }
}
console.log(worst < 0.1 ? `pass  collision under 0.1 ms a step on average (worst ${us(worst)} µs)` : `FAIL  collision over 0.1 ms a step on average (worst ${us(worst)} µs)`);
process.exitCode = worst < 0.1 ? 0 : 1;
