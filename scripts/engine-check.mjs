// Engine temperature, overheating and the gearbox's damage effects (#353 stage 4), on the real CarPhysics.
//
//   node scripts/engine-check.mjs
//
// 1. A sound car flat out at 80 m/s settles near 105 °C and is never de-rated; lifting, it cools; standing at idle it stays cool.
// 2. Crushed sidepods (the radiators): the hotter it settles, the sooner and harder it is de-rated (a quarter or half
//    crushed costs next to nothing); past the critical temperature the engine wears out.
// 3. A hurt gearbox shifts slowly and loses its top gears.
// 4. With damage off none of it costs anything.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { DAMAGE } = await import('../src/damage.js');

let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`); };
const P = new TrackPath(TRACKS.find((t) => t.id === 'monza'));
const make = (damageOn = true) => { const c = new CarPhysics(P, P.gridPose(0)); c.damageOn = damageOn; return c; };
/** Run the temperature model for `s` seconds at a fixed speed and throttle. */
function soak(c, speed, throttle, s, dt = 1 / 60) {
  c.speed = speed; c.throttle = throttle;
  let derateAt = null, wornAt = null;
  for (let t = 0; t < s; t += dt) {
    c.updateEngineTemp(dt);
    if (derateAt === null && c.heatDerate < 1) derateAt = t;
    if (wornAt === null && c.damage.engine > 0) wornAt = t;
  }
  return { temp: c.engineTemp, derate: c.heatDerate, derateAt, wornAt };
}

console.log('a sound car');
{
  let r = soak(make(), 80, 1, 600);
  check(r.temp > 100 && r.temp < 110 && r.derate === 1, 'flat out at 80 m/s settles near 105 °C, no de-rate', `${r.temp.toFixed(0)} °C`);
  r = soak(make(), 20, 1, 20);
  check(r.derate === 1, 'slow and flat out for 20 s (a hairpin exit, a restart): no de-rate', `${r.temp.toFixed(0)} °C`);
  const c = make(); soak(c, 80, 1, 300);
  r = soak(c, 80, 0, 300);
  check(r.temp < 85, 'lifting it cools', `${r.temp.toFixed(0)} °C`);
  r = soak(make(), 0, 0, 600);
  check(r.temp < 75, 'at idle it stays cool', `${r.temp.toFixed(0)} °C`);
}
console.log('crushed sidepods (radiators), flat out at 80 m/s');
for (const lv of [0.25, 0.5, 0.75, 1]) {
  const c = make(); c.damage.sidepod = [lv, lv];
  const r = soak(c, 80, 1, 1800);
  console.log(`    sidepods ${lv}: settles ${r.temp.toFixed(0)} °C, power ×${r.derate.toFixed(2)}${r.derateAt !== null ? `, de-rated after ${r.derateAt.toFixed(0)} s` : ''}${r.wornAt !== null ? `, engine wearing after ${r.wornAt.toFixed(0)} s (engine ${c.damage.engine.toFixed(2)} at 30 min)` : ''}`);
  if (lv === 0.25) check(r.derate === 1, 'a quarter-crushed pair costs nothing', `${r.temp.toFixed(0)} °C`);
  if (lv === 1) check(r.derate < 1 && r.wornAt !== null, 'both crushed: de-rated, and in the end it wears the engine', `${r.temp.toFixed(0)} °C`);
}
{
  const c = make(); c.damage.sidepod = [0.5, 0.5];
  const r = soak(c, 80, 1, 3000);
  check(r.derate > 0.95 && c.damage.engine < 0.05, 'half-crushed: at most a trace of de-rate, the engine is fine', `${r.temp.toFixed(0)} °C, power ×${r.derate.toFixed(2)}, engine ${c.damage.engine.toFixed(2)}`);
}
console.log('the gearbox');
for (const e of [0, 0.3, 0.5, 0.65, 0.8, 1]) {
  const c = make(); c.damage.engine = e;
  console.log(`    damage ${e}: shift ×${c.damage.shiftSlow.toFixed(2)}, ${c.damage.gearsLost} top gear${c.damage.gearsLost === 1 ? '' : 's'} lost`);
}
{
  const c = make(); c.damage.engine = 0.7; c.gearIdx = 8; c.speed = 60; c.step({ throttle: 1 }, 1 / 120);
  check(c.gearIdx <= 6, 'a gearbox 0.7 hurt is held to 6th', `gear ${c.gearIdx}`);
  const ok = make(); ok.damage.engine = 0; check(ok.damage.gearsLost === 0 && ok.damage.shiftSlow === 1, 'a sound one loses nothing');
}
console.log('damage off');
{
  const c = make(false); c.damage.sidepod = [1, 1]; c.damage.engine = 1;
  const r = soak(c, 80, 1, 1800);
  check(r.derate === 1 && c.damage.engine === 1 && r.wornAt === 0, 'no de-rate, no wear', `${r.temp.toFixed(0)} °C`);
}
process.exit(failures ? 1 : 0);
