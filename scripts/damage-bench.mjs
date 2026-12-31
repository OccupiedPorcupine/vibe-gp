// Damage test bench: scripted impacts into one CarDamage, printing what each one does
// (every part with damage, the tyres' air, a wheel lost, whether the car is wrecked). It is
// the baseline the component damage model (#353) is compared against, stage by stage.
//
//   node scripts/damage-bench.mjs            the table, and a digest of it
//   node scripts/damage-bench.mjs --json     the same as JSON
//
// 1. Wall impacts (CarDamage.impact): the wall's normal in the car frame, from head-on round
//    to the rear, at four speeds into the wall.
// 2. Another car's box hit (hitPart): each box part (nose, wing, rear wing, body, gearbox,
//    tyre) at three hardnesses, and a debris cut on a tyre.
// 3. Landings (landing): each ground point of the car (GROUND) at two speeds, level and tilted.
import { createHash } from 'node:crypto';
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { CarDamage } = await import('../src/damage.js');
const { GROUND } = await import('../src/carShape.js');

const rows = [];
const fmt = (n) => (+n.toFixed(2)).toString();
function summary(d) {
  const out = [];
  const arr = (name, a) => a.forEach((v, i) => { if (v > 0.01) out.push(`${name}${a.length > 1 ? i : ''}=${fmt(v)}`); });
  arr('wing', d.wing); arr('rearWing', [d.rearWing]); arr('floor', d.floor); arr('sidepod', d.sidepod); arr('mirror', d.mirror);
  arr('susp', d.suspension); arr('tyre', d.tyre);
  d.air.forEach((a, i) => { if (a < 1 || d.leak[i] > 0) out.push(`leak${i}`); });
  d.wheelOff.forEach((o, i) => { if (o) out.push(`WHEEL${i}OFF`); });
  if (d.engine > 0.01) out.push(`engine=${fmt(d.engine)}`);
  if (d.undrivable) out.push('WRECKED');
  return out.join(' ') || 'nothing';
}
const row = (group, label, d) => rows.push({ group, label, result: summary(d) });

// 1. walls: the normal's angle from straight ahead (0 head-on, 90 left side, 180 the rear), left and right
for (const [name, deg] of [['head-on', 0], ['front-left corner', 30], ['left side', 90], ['rear-left corner', 150], ['rear', 180], ['rear-right corner', -150], ['right side', -90], ['front-right corner', -30]]) {
  for (const speed of [5, 12, 22, 35]) {
    const d = new CarDamage();
    const a = (deg * Math.PI) / 180;
    d.impact(Math.cos(a), Math.sin(a), speed);
    row('wall', `${name} ${speed} m/s`, d);
  }
}
// 2. another car or a piece of debris on a box part
for (const part of ['nose', 'wing', 'rearWing', 'body', 'gearbox', 'tyre']) {
  for (const side of part === 'tyre' ? [0, 1, 2, 3] : part === 'wing' || part === 'body' || part === 'gearbox' ? [0, 1] : [null]) {
    for (const amount of [0.3, 0.7, 1.2]) {
      const d = new CarDamage();
      d.hitPart(part, side, amount, part === 'nose' ? 2.9 : part === 'body' ? 0.3 : 0);
      row('car', `${part}${side === null ? '' : ' ' + side} hit ${amount}`, d);
    }
  }
}
for (const amount of [0.06, 0.2]) {
  const d = new CarDamage();
  d.hitPart('tyre', 0, amount, 0, true);
  row('debris', `a cut on tyre 0 (${amount})`, d);
}
// 3. landings
for (const g of GROUND) {
  for (const [speed, tilt] of [[5, 0], [9, 0], [6, 0.5]]) {
    const d = new CarDamage();
    d.landing(g, speed, tilt);
    row('landing', `${g.name} ${speed} m/s tilt ${tilt}`, d);
  }
}

const digest = createHash('sha1').update(JSON.stringify(rows)).digest('hex').slice(0, 12);
if (process.argv.includes('--json')) console.log(JSON.stringify({ digest, rows }, null, 1));
else {
  let group = '';
  for (const r of rows) {
    if (r.group !== group) { group = r.group; console.log(`\n== ${group}`); }
    console.log(`${r.label.padEnd(34)} ${r.result}`);
  }
  console.log(`\n${rows.length} cases, digest ${digest}`);
}
