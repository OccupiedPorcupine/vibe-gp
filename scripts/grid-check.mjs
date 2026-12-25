// A player who doesn't move off the grid (src/flags.js): sitting there, never having got
// going (YELLOW.going), it's not a stopped car. No yellow for it and no safety car; once it
// drives off it races on like any other.
//
//   node scripts/grid-check.mjs [trackId=monaco] [seed=1] [holdFor s=30]
//
// Checks: no safety car while it sits there (nor for SC.after s after: one brought out for it
// late); no yellow in its sector for it; it gets going once let go, and is racing 20 s later.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace, raceLaps } = await import('../src/ai.js');
const { SC, YELLOW } = await import('../src/flags.js');

const id = process.argv[2] || 'monaco', seed = +(process.argv[3] ?? 1), holdFor = +(process.argv[4] ?? 30);
const P = new TrackPath(TRACKS.find((t) => t.id === id));
const player = new CarPhysics(P, P.gridPose(0));
const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: +(process.env.OPP ?? 10), laps: raceLaps(5, P.length), seed });
player.reset(race.playerGrid());
race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1), seed: 99 });
race.player.driver.race = race;
const flags = race.flags, me = race.player;
const log = [];
let scAt = null, yellowAt = null, gotGoing = null;
flags.onEvent = (e, kind) => {
  if (!e && kind === 'sc' && scAt === null && race.sinceGreen < holdFor + SC.after + 1) scAt = race.sinceGreen;
  if (e || ['sc', 'scIn', 'green'].includes(kind)) log.push(`${race.sinceGreen.toFixed(1)} s  ${kind}${e ? ` ${e.team.name}` : ''}`);
};
const sector = flags.sectorOf(player.trackS);

const dt = 1 / 120;
let hold = 3.6;
while (race.sinceGreen < holdFor + 20) {
  const holding = hold > 0;
  hold -= dt;
  const sitting = race.sinceGreen < holdFor;
  let ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
  if (sitting) ctl = { steer: 0, throttle: 0, brake: 1, parked: true };
  player.step(holding ? { ...ctl, hold: true } : ctl, dt);
  race.stepAI(holding, dt, { resets: false, safetyCar: true });
  if (sitting && yellowAt === null && flags.trouble(me)) yellowAt = race.sinceGreen;
  if (!sitting && gotGoing === null && player.speed > YELLOW.going) gotGoing = race.sinceGreen;
}

console.log(`${P.def.name}, seed ${seed}: the player sits on the grid for ${holdFor} s`);
for (const l of log) console.log(`  ${l}`);
const checks = [
  ['no safety car for it', scAt === null, scAt === null ? `none to ${(holdFor + SC.after + 1).toFixed(0)} s` : `out at ${scAt.toFixed(1)} s`],
  ['no yellow for it', yellowAt === null, yellowAt === null ? `none (sector ${sector + 1})` : `'${flags.trouble(me) ?? 'trouble'}' at ${yellowAt.toFixed(1)} s`],
  ['gets going', gotGoing !== null, gotGoing !== null ? `past ${YELLOW.going} m/s at ${gotGoing.toFixed(1)} s` : 'never'],
  ['racing', !me.retired && player.speed > YELLOW.going, `${player.speed.toFixed(0)} m/s at ${race.sinceGreen.toFixed(0)} s, lap ${me.lap}`],
];
let ok = true;
for (const [what, pass, info] of checks) {
  ok &&= pass;
  console.log(`  ${pass ? 'pass' : 'FAIL'}  ${what}: ${info}`);
}
console.log(ok ? 'all grid checks pass' : 'GRID CHECKS FAILED');
process.exitCode = ok ? 0 : 1;
