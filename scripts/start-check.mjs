// The standing start with a full grid (#152): every car off the line, what happens in the first seconds.
//
//   node scripts/start-check.mjs [track ...]                (default: all tracks)
//   OPP=21 SEEDS=3 SECONDS=30 node scripts/start-check.mjs spa monaco
//
// OPP opponents (default 21: the 22-car grid; the player drives with the AI's own driver), SEEDS seeds,
// SECONDS of racing after the lights go out. Per track (summed over the seeds): touches, hard contacts and
// wall hits in that time, cars still crawling (< 5 m/s) after 12 s that have not left the grid area, the
// least gap between two cars (centre to centre) while the lights hold, and the places the last car made up.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, CONTACTS, LEVELS, teamPace } = await import('../src/ai.js');
const opp = +(process.env.OPP ?? 21), seeds = +(process.env.SEEDS ?? 2), secs = +(process.env.SECONDS ?? 30), level = process.env.LEVEL ?? 'normal';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : TRACKS.map((t) => t.id);
console.log(`${opp + 1}-car standing start, ${secs} s after the lights, ${seeds} seeds, ${level}`);
console.log('track         touches hard wallframes crawling  least-gap(m)  last-car place gain');
for (const id of ids) {
  const P = new TrackPath(TRACKS.find((t) => t.id === id));
  let touches = 0, hard = 0, wall = 0, crawl = 0, gap = Infinity, gain = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const player = new CarPhysics(P, P.gridPose(0));
    const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: opp, laps: 3, level, seed, chaos: 0 });
    player.reset(race.playerGrid());
    race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1, level), seed: 99, look: LEVELS[level].look, margin: LEVELS[level].brake });
    race.player.driver.race = race;
    const before = { t: CONTACTS.touches, h: CONTACTS.hard };
    const dt = 1 / 120;
    let hold = 3.6, t = 0;
    const lastStart = race.entries.length;
    while (t < secs + 3.6) {
      const holding = hold > 0;
      hold -= dt; t += dt;
      const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
      player.step(holding ? { ...ctl, hold: true } : ctl, dt);
      race.stepAI(holding, dt, { resets: true, safetyCar: false });
      for (const e of race.entries) if (e.physics.wallHit > 0.05) wall++;
      if (holding) {
        const es = race.entries;
        for (let a = 0; a < es.length; a++) for (let b = a + 1; b < es.length; b++) gap = Math.min(gap, Math.hypot(es[a].physics.position.x - es[b].physics.position.x, es[a].physics.position.z - es[b].physics.position.z));
      }
    }
    for (const e of race.entries) if (!e.retired && e.physics.speed < 5 && e.progress < P.gridAt + 400) crawl++; // (the grid area: up to 400 m past its start line)
    touches += CONTACTS.touches - before.t; hard += CONTACTS.hard - before.h;
    const last = race.entries.reduce((m, e) => (e.slot > m.slot ? e : m), race.entries[0]);
    gain += lastStart - (race.entries.slice().sort((a, b) => b.progress - a.progress).indexOf(last) + 1);
  }
  console.log(`${id.padEnd(13)} ${String(touches).padStart(7)} ${String(hard).padStart(4)} ${String(wall).padStart(9)} ${String(crawl).padStart(8)} ${gap.toFixed(1).padStart(12)} ${(gain / seeds).toFixed(1).padStart(18)}`);
}
