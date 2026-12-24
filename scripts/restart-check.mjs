// Restarting a race (src/main.js resetCar): the same field, dealt afresh (Race.deal) and back
// on the grid (Race.reset). Each restart should be a new race: other styles, starting tyres
// and reaction times, and a different first 10 s. Dealing the same seed again should play out
// exactly the same (scripts with a fixed seed are reproducible).
//
//   node scripts/restart-check.mjs [trackId=monaco] [seed=1] [restarts=3]
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace } = await import('../src/ai.js');

const id = process.argv[2] || 'monaco', seed = +(process.argv[3] ?? 1), restarts = +(process.argv[4] ?? 3);
const P = new TrackPath(TRACKS.find((t) => t.id === id));
const player = new CarPhysics(P, P.gridPose(0));
const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: +(process.env.OPP ?? 10), laps: 5, seed });
const playerDriver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
playerDriver.race = race;

/** The race from the grid for 10 s: the deal, and the order and where each car is at the end. */
function run() {
  player.reset(race.playerGrid());
  race.player.driver = playerDriver;
  const deal = race.ai.map((e) => `${e.team.name} ${e.style.name ?? '?'} ${e.physics.compound.name ?? e.physics.compound.id} ${e.driver.reaction.toFixed(3)}`);
  const dt = 1 / 120;
  let hold = 3.6;
  while (race.sinceGreen < 10) {
    const holding = hold > 0;
    hold -= dt;
    const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    race.stepAI(holding, dt, { resets: false, safetyCar: true });
  }
  return { seed: race.seed, deal, order: race.order.map((e) => e.team.name), at: race.entries.map((e) => e.progress.toFixed(3)).join() };
}

const runs = [run()];
for (let i = 0; i < restarts; i++) {
  race.deal();
  race.reset();
  runs.push(run());
}
// the first deal again: the same race, to the millimetre
race.deal(seed);
race.reset();
const again = run();

console.log(`${P.def.name}: a race and ${restarts} restarts, 10 s from the green each`);
runs.forEach((r, i) => console.log(`  ${i ? `restart ${i}` : 'race     '} seed ${String(r.seed).padStart(10)}: ${r.order.slice(0, 6).join(', ')}, ...\n             ${r.deal.slice(0, 3).join(' | ')} | ...`));
const distinct = (f) => new Set(runs.map(f)).size === runs.length;
const checks = [
  ['new seed each restart', distinct((r) => r.seed), runs.map((r) => r.seed).join(', ')],
  ['styles, tyres and reactions dealt afresh', distinct((r) => r.deal.join()), `${new Set(runs.map((r) => r.deal.join())).size} different deals in ${runs.length}`],
  ['a different first 10 s', distinct((r) => r.at), `${new Set(runs.map((r) => r.order.join())).size} different orders at 10 s, ${new Set(runs.map((r) => r.at)).size} different races`],
  ['the same seed plays out the same', again.at === runs[0].at && again.deal.join() === runs[0].deal.join(), again.at === runs[0].at ? 'identical' : 'differs'],
];
let ok = true;
for (const [what, pass, info] of checks) {
  ok &&= pass;
  console.log(`  ${pass ? 'pass' : 'FAIL'}  ${what}: ${info}`);
}
console.log(ok ? 'all restart checks pass' : 'RESTART CHECKS FAILED');
process.exitCode = ok ? 0 : 1;
