// Breakable braking boards (#234, src/boards.js) on the real physics at 120 Hz:
//
//   node scripts/boards-check.mjs [trackId ...]       (default: spa silverstone monaco; exits 1 on any failure)
//
// On each circuit, for a braking board on the run-off (and one on top of a barrier, where there is one):
// 1. A car driven off the road straight into a run-off board breaks it, at speed and slowly. It loses
//    only the small knock (BOARDS.knock of its speed, nothing like a wall) and takes no damage.
// 2. A car passing a metre clear of a board doesn't break it, and neither does a car on the road
//    beside a board mounted on top of the barrier (it stands over the wall, above the cars).
// 3. A broken board stays broken (another car through the spot doesn't count it again), and
//    reset() (a restart, a new race) puts every board back up.
// 4. Cheap: a car on the racing line has a board in its cell on only a few spots round the lap.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath, cellKey } = await import('../src/trackPath.js');
const { CarPhysics } = await import('../src/physics.js');
const { racingLine } = await import('../src/ai.js');
const { planFurniture } = await import('../src/furniturePlan.js');
const { BoardField, BOARDS } = await import('../src/boards.js');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
};
const DT = 1 / 120;
const damageTotal = (c) => {
  const d = c.damage;
  return [...d.wing, d.rearWing, ...d.floor, ...d.sidepod, ...d.mirror, ...d.suspension, ...d.tyre, d.engine].reduce((a, b) => a + b, 0);
};

/** A car at (x, z) heading for (tx, tz) at `speed`, coasting. */
function carAt(P, x, z, tx, tz, speed) {
  const yaw = Math.atan2(tx - x, tz - z);
  const q = P.query(x, z);
  const c = new CarPhysics(P, { x, z, y: P.heightAt(q.s, q.lateral), yaw });
  c.damageOn = true;
  c.vel.x = Math.sin(yaw) * speed;
  c.vel.z = Math.cos(yaw) * speed;
  c.speed = speed;
  for (const w of c.wheels) w.omega = speed / w.r;
  return c;
}

/**
 * Drive `car` (coasting, wheel straight) for up to `seconds`, the boards stepped after it as in
 * the game, stopping 0.4 s after it breaks one (the car would go on into the barrier behind it).
 * Returns { broke (how many), at (its speed just before the step it broke one), after, dmg, events
 * (its damage 0.03 s after the hit: any the board did, and none yet from a barrier close behind it:
 * on Montreal's narrow run-off a car at 162 km/h is into the barrier 0.1 s after the board) }.
 */
function drive(field, car, seconds) {
  const out = { broke: 0, at: null, after: null, dmg: null, events: null };
  let hitT = null;
  let until = seconds;
  for (let t = 0; t < until; t += DT) {
    car.step({ throttle: 0, brake: 0, steer: 0 }, DT);
    const v0 = Math.hypot(car.vel.x, car.vel.z);
    const n = field.step([car]);
    if (n && out.at === null) {
      out.at = v0;
      out.after = Math.hypot(car.vel.x, car.vel.z);
      until = Math.min(until, t + 0.4); // then stop, before it reaches the barrier behind
      hitT = t;
    }
    if (hitT !== null && out.dmg === null && t >= hitT + 0.03) {
      out.dmg = damageTotal(car);
      out.events = car.damage.events.length;
    }
    out.broke += n;
  }
  return out;
}

const ids = process.argv.slice(2);
for (const id of ids.length ? ids : ['spa', 'silverstone', 'monaco']) {
  const P = new TrackPath(TRACKS.find((t) => t.id === id));
  const plan = planFurniture(P, racingLine(P));
  const field = new BoardField(P, plan.boards);
  console.log(`\n${id}: ${field.boards.length} boards (${plan.boards.filter((b) => b.mount === 'runoff').length} on the run-off)`);
  // the first board on the run-off with a clear run at it from the road (a straight bit): the straight line the
  // car takes from the road's edge 45 m before it must stay short of the barrier's track face (on Jeddah's first
  // board, in a bay where the barrier steps back, the car hit the nearer barrier first, #256)
  const clearRun = (board) => {
    const b = board.plan, i = b.ground.i, side = Math.sign(b.ground.lat);
    const from = P.wrap(i - Math.round(45 / P.ds)), lat0 = side * (P.hwI[from] - 1.2);
    const sx = P.px[from] + P.leftX(from) * lat0, sz = P.pz[from] + P.leftZ(from) * lat0;
    for (let u = 0; u <= 1; u += 0.02) {
      const q = P.query(sx + (b.x - sx) * u, sz + (b.z - sz) * u);
      const k = P.wrap(Math.round(q.s / P.ds));
      if (Math.sign(q.lateral) === side && Math.abs(q.lateral) > (side > 0 ? P.wallL : P.wallR)[k] - 1.0 - (u > 0.9 ? 1 : 0)) return false;
    }
    return true;
  };
  const runoff = field.boards.find((b) => b.plan.mount === 'runoff' && clearRun(b));
  if (!runoff && field.boards.some((b) => b.plan.mount === 'runoff')) console.log(`note ${id}: no run-off board has a clear run at it from the road (they stand in a bay behind the end of a barrier): the run-off tests are skipped`);
  if (runoff) {
    const b = runoff.plan, i = b.ground.i, side = Math.sign(b.ground.lat);
    const from = P.wrap(i - Math.round(45 / P.ds)); // 45 m before it, on the road's edge on its side
    const lat0 = side * (P.hwI[from] - 1.2);
    const sx = P.px[from] + P.leftX(from) * lat0, sz = P.pz[from] + P.leftZ(from) * lat0;
    for (const speed of [45, 15]) {
      field.reset();
      const car = carAt(P, sx, sz, b.x, b.z, speed);
      const r = drive(field, car, 45 / speed + 3);
      check(r.broke === 1 && runoff.broken, `${id}: a car into the ${b.face} board at ${(speed * 3.6).toFixed(0)} km/h breaks it`, `broke ${r.broke}`);
      if (r.at !== null) {
        const lost = 1 - r.after / r.at;
        check(lost > 0 && lost <= BOARDS.knock + 1e-9, `${id}:   it only takes the small knock`, `${(lost * 100).toFixed(1)}% of its speed, ${((r.at - r.after) * 3.6).toFixed(1)} km/h`);
      }
      check(r.dmg === 0 && r.events === 0, `${id}:   and no damage`, `damage ${r.dmg?.toFixed(3)}, ${r.events} events, 0.03 s after the hit`);
      // another car through the same spot: it's down already
      const again = carAt(P, sx, sz, b.x, b.z, speed);
      check(drive(field, again, (45 / speed) * 1.3).broke === 0 && field.broken === 1, `${id}:   a broken board stays broken (another car through it counts nothing)`);
    }
    // passing a metre clear of it, on its track side. The car drives the straight chord between a point 45 m
    // before the board and one 40 m after it, so on a bend the chord cuts inside the road's own offset curve
    // (Imola's first run-off board: the chord passed 1.6 m from the board where the offset curve is 2.9 m, #256):
    // the lateral offset is moved until the chord's closest approach to the board is half a car (1 m) + 1 m
    // + the board's half width
    field.reset();
    {
      const to = P.wrap(i + Math.round(40 / P.ds));
      const need = b.hw + 1.0 + 1.0;
      const ends = (clear) => [P.px[from] + P.leftX(from) * clear, P.pz[from] + P.leftZ(from) * clear, P.px[to] + P.leftX(to) * clear, P.pz[to] + P.leftZ(to) * clear];
      const gap = (clear) => { // the chord's closest approach to the board's centre
        const [ax, az, bx, bz] = ends(clear), dx = bx - ax, dz = bz - az;
        const u = Math.max(0, Math.min(1, ((b.x - ax) * dx + (b.z - az) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(b.x - (ax + dx * u), b.z - (az + dz * u));
      };
      let clear = side * (Math.abs(b.ground.lat) - need); // the offset curve, 1 m clear of the board's near edge
      for (let k = 0; k < 30 && Math.abs(gap(clear) - need) > 0.02; k++) clear -= side * (need - gap(clear)); // out from (or in towards) the board
      const [ax, az, bx, bz] = ends(clear);
      const car = carAt(P, ax, az, bx, bz, 40);
      check(drive(field, car, 2.5).broke === 0, `${id}: a car passing a metre clear of the board leaves it standing`, `chord ${gap(clear).toFixed(2)} m from its centre`);
    }
    // reset: every board back
    for (const x of field.boards) x.broken = true;
    field.broken = field.boards.length;
    const was = field.reset();
    check(was.length === field.boards.length && field.broken === 0 && field.boards.every((x) => !x.broken), `${id}: reset() puts every board back up`, `${was.length} restored`);
  }
  // a board on top of a barrier: a car on the road at the kerb beside it goes under its overhang
  const wall = field.boards.find((x) => x.plan.mount === 'wall');
  if (wall) {
    field.reset();
    const b = wall.plan, i = b.ground.i, side = Math.sign(b.ground.lat);
    const from = P.wrap(i - Math.round(40 / P.ds)), to = P.wrap(i + Math.round(40 / P.ds));
    const lat = (k) => side * (P.hwI[k] + 0.6); // its wheels on the kerb
    const car = carAt(P, P.px[from] + P.leftX(from) * lat(from), P.pz[from] + P.leftZ(from) * lat(from), P.px[to] + P.leftX(to) * lat(to), P.pz[to] + P.leftZ(to) * lat(to), 40);
    check(drive(field, car, 2).broke === 0, `${id}: a car at the kerb beside the ${b.face} board on the barrier goes under it`);
  }
  // cheap: along the racing line, the share of spots where a car has any board to test at all
  {
    const line = racingLine(P);
    let some = 0, tests = 0;
    for (let i = 0; i < P.N; i++) {
      const lat = line.latAt(i * P.ds);
      const x = P.px[i] + P.leftX(i) * lat, z = P.pz[i] + P.leftZ(i) * lat;
      const list = field.grid.get(cellKey(Math.floor(x / 8), Math.floor(z / 8)));
      if (list) { some++; tests += list.length; }
    }
    check(some / P.N < 0.1, `${id}: on the racing line a car has a board to test on only a few spots`, `${((100 * some) / P.N).toFixed(1)}% of the lap, ${(tests / P.N).toFixed(2)} box tests a step on average`);
  }
}
console.log(failures ? `\n${failures} failures` : '\nall ok');
process.exit(failures ? 1 : 0);
