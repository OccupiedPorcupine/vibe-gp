// Component table checks (src/carComponents.js, #353 stage 1):
//   node scripts/component-check.mjs
// 1. every component id is a carParts.js id, once; every part that has no component is one that never breaks;
// 2. every damage field (wing, rearWing, floor, sidepod, mirror, suspension, tyre, engine) is read by some component
//    that owns it;
// 3. after scripted hits, each component's level and 'gone' agree with the CarDamage fields they read.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { COMPONENTS, COMPONENT_IDS, UNBREAKABLE, component } = await import('../src/carComponents.js');
const { PART_IDS } = await import('../src/carParts.js');
const { CarDamage, DAMAGE } = await import('../src/damage.js');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
};

check(new Set(COMPONENT_IDS).size === COMPONENT_IDS.length, 'component ids are unique');
const unknown = COMPONENT_IDS.filter((id) => !PART_IDS.includes(id));
check(!unknown.length, 'every component is a carParts.js part', unknown.join(' '));
check(UNBREAKABLE.every((id) => ['survivalCell', 'halo', 'engineCover', 'tcam', 'noseCams', 'rainLight'].includes(id)), 'only the cell, halo, cover, cameras and light have no component', UNBREAKABLE.join(' '));
const fields = ['wing', 'rearWing', 'floor', 'sidepod', 'mirror', 'suspension', 'tyre', 'engine'];
for (const f of fields) check(COMPONENTS.some((c) => c.group === f && c.own), `a component owns the ${f} level`);

const d = new CarDamage();
d.impact(1, 0, 22); // head-on at 80 km/h
d.impact(0, 1, 15); // then the left side
d.hitPart('gearbox', 1, 0.6);
d.landing({ wheel: 3, part: 'tyre', side: 3 }, 9, 0);
let bad = [];
for (const c of COMPONENTS) {
  const v = d.level(c.id);
  if (!(v >= 0 && v <= 1)) bad.push(`${c.id} level ${v}`);
  if (c.group && c.i !== null && c.group !== 'tyre' && v !== d[c.group][c.i]) bad.push(`${c.id} != ${c.group}[${c.i}]`);
  if (c.group === 'engine' && v !== d.engine) bad.push(`${c.id} != engine`);
}
check(!bad.length, 'levels agree with the damage fields', bad.join('; '));
check(d.gone('frontWingL') === d.broken(0) && d.gone('frontWingR') === d.broken(1), 'a wing half is gone when CarDamage says it broke');
check(d.gone('rearWing') === d.rearWingBroken, 'the rear wing too');
check(d.gone('frontEndplateL') === (d.wing[0] >= 0.4), 'an endplate comes off at 0.4');
d.sidepod[0] = 0.85; check(!d.gone('sidepodL'), 'a crushed sidepod (0.85) is still on');
d.sidepod[0] = 0.92; check(d.gone('sidepodL') && !d.gone('sidepodR'), 'a sidepod fractures at 0.9, only that side');
d.sidepod[0] = 0;
d.loseWheel(2);
check(d.gone('wheelRL') && d.level('wheelRL') === 1, 'a torn-off wheel is gone and fully damaged');
check(component('survivalCell') === undefined && d.level('survivalCell') === 0 && !d.gone('halo'), 'the survival cell and halo never take damage');
check(d.components().length === COMPONENTS.length, 'components() lists them all');
console.log(failures ? `${failures} failed` : 'all ok');
process.exit(failures ? 1 : 0);
