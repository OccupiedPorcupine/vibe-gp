// Front-wing fragility (#454): the player's car clipping the back of another car at 15, 25 and 40 km/h closing,
// on the real physics, and what breaks. Prints a table (no pass/fail on the first run of the numbers);
// with --check it fails if a 15 km/h clip takes the wing half off or a 40 km/h one costs nothing.
//
//   node scripts/wing-check.mjs [--check]
//
// Three hits, each from a car running into the back of another going 40 m/s:
//   endplate  the left endplate onto the other car's right rear tyre (B 1.75 m to A's left)
//   wing      the wing's outer half over the tyre (B 1.45 m to A's left): 0.3 m of tyre across the wing
//   rear      the nose into the back of the car, in line (the nose passes under the rear wing)
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { collideCars } = await import('../src/ai.js');

const DT = 1 / 120, S0 = -120, VB = 40;
const SZ = new TrackPath({ ...TRACKS.find((t) => t.id === 'suzuka'), elevation: undefined });
function car(s, lat, speed) {
  const pose = SZ.poseAt(S0 + s, lat);
  const c = new CarPhysics(SZ, pose);
  c.damageOn = true;
  c.vel.x = Math.sin(pose.yaw) * speed; c.vel.z = Math.cos(pose.yaw) * speed;
  c.speed = speed;
  for (const w of c.wheels) w.omega = speed / w.r;
  return c;
}
const list = (c) => {
  const d = c.damage, out = [];
  for (const k of ['wing', 'rearWing', 'floor', 'sidepod', 'mirror', 'suspension', 'tyre', 'engine']) {
    const v = d[k];
    if (Array.isArray(v)) v.forEach((x, i) => x > 0.02 && out.push(`${k}${v.length === 2 ? 'LR'[i] : i} ${x.toFixed(2)}`));
    else if (v > 0.02) out.push(`${k} ${v.toFixed(2)}`);
  }
  return out.join(', ') || 'none';
};
const hits = [['endplate', 1.75], ['wing', 1.45], ['rear', 0]];
let fail = 0;
console.log('closing km/h  hit        player car (A)                          | car in front (B)');
for (const kmh of [15, 25, 40]) {
  for (const [name, lat] of hits) {
    const v = kmh / 3.6;
    // find the spacing at which A's front reaches B's rear: start 1.5 m short and let it run
    const A = car(0, 0, VB + v), B = car(7.5, lat, VB);
    const field = [{ physics: A }, { physics: B }];
    let minWing = 0, broke = null;
    for (let k = 0; k < 240; k++) {
      A.step({}, DT); B.step({}, DT);
      collideCars(field);
      if (broke === null && A.damage.broken(0)) broke = k;
    }
    console.log(`${String(kmh).padStart(6)}       ${name.padEnd(9)}  ${list(A).padEnd(38)}  | ${list(B)}${broke !== null ? '   [wing half off]' : ''}`);
    if (process.argv.includes('--check')) {
      if (kmh === 15 && A.damage.broken(0)) { fail++; console.log('  FAIL: a 15 km/h clip took the wing half off'); }
      if (kmh === 40 && name === 'endplate' && A.damage.wing[0] === 0) { fail++; console.log('  FAIL: a 40 km/h clip cost nothing'); }
    }
  }
}
process.exit(fail ? 1 : 0);
