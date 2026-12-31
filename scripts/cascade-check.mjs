// Cascades between connected parts (#353 stage 5, CarDamage.cascade): one part failing passes damage on once.
//
//   node scripts/cascade-check.mjs
//
// Exits 1 if any check fails.
const { CarDamage, DAMAGE: D, probe } = await import('../src/damage.js');
let failures = 0;
const check = (ok, label, detail = '') => {
  console.log(`  ${ok ? 'pass' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
};
const fresh = () => { const d = new CarDamage(); probe.cause = 'wall'; return d; };
const f = (x) => x.toFixed(2);

{ // a lost endplate weakens its wing half, only that half, once
  const d = fresh();
  d.add('wing', 0, 0.45);
  check(Math.abs(d.wing[0] - (0.45 + D.endplateWeak)) < 1e-9 && d.wing[1] === 0, 'endplate lost: its wing half takes the weakening, the other half none', `${f(d.wing[0])} / ${f(d.wing[1])}`);
  d.add('wing', 0, 0.05);
  check(Math.abs(d.wing[0] - (0.5 + D.endplateWeak)) < 1e-9, 'it happens once: the next small hit adds only itself', f(d.wing[0]));
  const e = d.events.find((x) => x.cause === 'cascade');
  check(!!e && e.part === 'wing', 'the cascade is in the events, tagged as one');
}
{ // a front suspension arm breaks: floor edge on its side, sidepod, and a puncture
  const d = fresh();
  d.add('suspension', 1, 0.65);
  check(d.floor[1] > 0.15 && d.floor[0] === 0, 'front right arm broken: the right floor edge is torn', f(d.floor[1]));
  check(d.sidepod[1] > 0.25 && d.sidepod[0] === 0, 'front right arm broken: the right sidepod is struck', f(d.sidepod[1]));
  check(d.leak[1] > 0, 'front right arm broken: its tyre is punctured');
}
{ // a rear arm: floor and puncture, no sidepod
  const d = fresh();
  d.add('suspension', 2, 0.65);
  check(d.floor[0] > 0.15 && d.sidepod[0] === 0 && d.leak[2] > 0, 'rear left arm broken: left floor edge torn, tyre punctured, sidepod untouched', `${f(d.floor[0])} ${f(d.sidepod[0])}`);
}
{ // a dead power unit takes the rear wing mounts
  const d = fresh();
  d.add('engine', null, 0.97);
  check(d.rearWing === 1, 'engine dead: the rear wing comes off', f(d.rearWing));
  const e = fresh();
  e.add('engine', null, 0.5);
  check(e.rearWing === 0, 'a damaged (not dead) engine leaves the rear wing', f(e.rearWing));
}
{ // an engine cooked by heat alone does not take the rear wing
  const d = fresh();
  d.engine = 0.94;
  d.heatWear = 0.05;
  d.overheat(D.tCritical + 20, 1);
  check(d.engine >= D.engineDead && d.rearWing === 0, 'engine past dead from overheating: the rear wing stays', `${f(d.engine)} ${f(d.rearWing)}`);
  check(probe.cause === 'wall', 'the cause tag is restored after the overheating wear', probe.cause);
}
{ // a floor edge lost lets the air under the other, which does not bounce back
  const d = fresh();
  d.add('floor', 0, 0.65);
  check(Math.abs(d.floor[1] - D.floorSpill) < 1e-9, 'floor edge lost: the other edge loses a little', f(d.floor[1]));
  const e = fresh();
  e.floor = [0.55, 0.58];
  e.add('floor', 0, 0.1);
  check(e.floor[0] >= 0.6 && e.floor[1] > 0.58 && e.floor.every((x) => x <= 1), 'both edges near the limit: the chain ends', `${f(e.floor[0])} / ${f(e.floor[1])}`);
}
{ // a small scrape does not cascade
  const d = fresh();
  d.add('wing', 0, 0.2); d.add('suspension', 0, 0.2); d.add('floor', 0, 0.2);
  check(d.wing[0] === 0.2 && d.floor[1] === 0 && d.sidepod[0] === 0 && d.leak[0] === 0, 'light damage cascades nowhere');
}
process.exit(failures ? 1 : 0);
