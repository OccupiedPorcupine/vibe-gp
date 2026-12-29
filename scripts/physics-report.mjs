// Physics report: numbers to measure the car by, before and after a physics change (#65).
//
//   node scripts/physics-report.mjs [--track <id>[,<id>...]] [--seeds <n>] [--json <file>] [--no-bench]
//
// Headless, on the real CarPhysics and AIDriver at the game's fixed 1/120 s step, and
// deterministic (fixed seeds) apart from the step-cost benchmark, which is wall-clock time.
// Prints markdown tables:
//  - Straight line, on a flat synthetic strip (two 12 km straights): 0-100 and 0-200 km/h,
//    top speed, and 200-0 and 300-0 km/h braking distances (pedal applied at the speed, the
//    pedal's ramp included; stopped = under 0.5 m/s). Traction control and ABS on, as in the
//    game's defaults. The brakes are put at 500 °C as the pedal goes down (working temperature,
//    BRAKES in physics.js); the cold-brake stops start at 25 °C. The reference fuel load (50 kg).
//  - Cornering, on flat circles (skidpads): the radius is fixed, the target speed rises slowly
//    and the car follows the circle until it can't hold it. Peak steady lateral g (0.5 s
//    average) near 100, 200 and 300 km/h. The radius is searched so the limit falls near the
//    speed asked for. Traction control off (it trims the throttle on body slip), ABS on.
//  - Per track: the AI at `expert` pace (the quickest team's: teamPace(0, 'expert')), alone on
//    track with the reference 50 kg of fuel, unburnt, from a standing start on the pole slot for
//    2 timed laps (the first starts at the line, from the grid; the best is the flying second).
//    Driving mistakes off (they're random by design; the pace wobble stays), damage on,
//    mediums. The median over `--seeds` driver seeds (default 3; one Nordschleife run came out
//    36 s slow from an AI mishap), next to a real-life pole lap (REAL_POLE below, with
//    sources), and speeds at named points (POINTS below).
//  - Slope sensitivity: the same laps with TrackPath.gradeAt and vcurvAt stubbed to 0 on that
//    track (physics sees a flat road; banking stays). The AI's speed plan (racingLine's crest
//    caps and the learned profile in src/tracks/aipace.js) is the same in both, so this
//    measures what the slopes do to the car, not to the AI's plan.
//  - Fuel: the same lone expert laps (real slopes) on a few tracks with 100 kg (a race's start),
//    50 kg (the reference the car is tuned at) and 1 kg (the end) on board, unburnt.
//  - Step cost: physics + AI for 11 cars (Suzuka, expert) over 60 s of racing, per 120 Hz step,
//    mean and p99, the quickest of 3 runs. Machine dependent: compare runs on the same machine.
//
// --json <file> writes everything as JSON too. Nothing is fetched at runtime.
import { writeFileSync } from 'node:fs';
// browser-only globals some modules touch at import time (logos.js builds Path2D objects)
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { TRACKS } = await import('../src/tracks/index.js');
const { TrackPath, angleDiff } = await import('../src/trackPath.js');
const { CarPhysics, PARAMS, FUEL } = await import('../src/physics.js');
const { TEAMS } = await import('../src/teams.js');
const { Race, AIDriver, teamPace } = await import('../src/ai.js');
const { formatTime } = await import('../src/race.js');

const dt = 1 / 120;
const G = 9.81;
const KMH = 3.6;

// --- arguments ---
const args = process.argv.slice(2);
const opt = { tracks: null, seeds: 3, json: null, bench: true };
for (let k = 0; k < args.length; k++) {
  const a = args[k];
  if (a === '--track') opt.tracks = (opt.tracks ?? []).concat(args[++k].split(','));
  else if (a === '--seeds') opt.seeds = Math.max(1, +args[++k]);
  else if (a === '--json') opt.json = args[++k];
  else if (a === '--no-bench') opt.bench = false;
  else {
    console.error(`unknown argument ${a}\nusage: node scripts/physics-report.mjs [--track <id>[,<id>...]] [--seeds <n>] [--json <file>] [--no-bench]`);
    process.exit(1);
  }
}

/**
 * Real-life pole laps (Q3, dry). 2025 where it was dry (the last season of the car generation
 * the game's car is modelled on); otherwise the latest dry one. The Nordschleife's 24h layout
 * has never had an F1 lap.
 */
const REAL_POLE = {
  albertpark: { time: 75.096, who: 'Norris, 2025', src: 'https://en.wikipedia.org/wiki/2025_Australian_Grand_Prix' },
  suzuka: { time: 86.983, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_Japanese_Grand_Prix' },
  jeddah: { time: 87.294, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_Saudi_Arabian_Grand_Prix' },
  montreal: { time: 70.899, who: 'Russell, 2025', src: 'https://en.wikipedia.org/wiki/2025_Canadian_Grand_Prix' },
  monaco: { time: 69.954, who: 'Norris, 2025', src: 'https://en.wikipedia.org/wiki/2025_Monaco_Grand_Prix' },
  barcelona: { time: 71.546, who: 'Piastri, 2025', src: 'https://en.wikipedia.org/wiki/2025_Spanish_Grand_Prix' },
  silverstone: { time: 84.892, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_British_Grand_Prix' },
  spa: { time: 100.562, who: 'Norris, 2025', src: 'https://en.wikipedia.org/wiki/2025_Belgian_Grand_Prix' },
  hungaroring: { time: 75.372, who: 'Leclerc, 2025', src: 'https://en.wikipedia.org/wiki/2025_Hungarian_Grand_Prix' },
  zandvoort: { time: 68.662, who: 'Piastri, 2025', src: 'https://en.wikipedia.org/wiki/2025_Dutch_Grand_Prix' },
  monza: { time: 78.792, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_Italian_Grand_Prix' },
  baku: { time: 101.117, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_Azerbaijan_Grand_Prix' },
  singapore: { time: 89.158, who: 'Russell, 2025', src: 'https://en.wikipedia.org/wiki/2025_Singapore_Grand_Prix' },
  bahrain: { time: 89.841, who: 'Piastri, 2025', src: 'https://en.wikipedia.org/wiki/2025_Bahrain_Grand_Prix' },
  mexico: { time: 75.586, who: 'Norris, 2025', src: 'https://en.wikipedia.org/wiki/2025_Mexico_City_Grand_Prix' },
  shanghai: { time: 90.641, who: 'Piastri, 2025', src: 'https://en.wikipedia.org/wiki/2025_Chinese_Grand_Prix' },
  redbullring: { time: 63.971, who: 'Norris, 2025', src: 'https://en.wikipedia.org/wiki/2025_Austrian_Grand_Prix' },
  istanbul: { time: 82.868, who: 'Hamilton, 2021 Turkish GP (fastest Q3 lap; Bottas started on pole at 1:22.998 after Hamilton\'s grid penalty)', src: 'https://www.formula1.com/en/latest/article/bottas-claims-pole-for-turkish-gp-as-fastest-driver-hamilton-takes-grid.3CPZb4CsFHQMas7ibSfSF3' },
  portimao: { time: 76.652, who: 'Hamilton, 2020 Portuguese GP (the circuit has hosted two GPs; 2021 pole was 1:18.750)', src: 'https://www.fia.com/news/f1-hamilton-edges-bottas-tenth-second-claim-pole-portugal' },
  lusail: { time: 79.387, who: 'Piastri, 2025', src: 'https://www.formula1.com/en/results/2025/races/1275/qatar/qualifying' },
  miami: { time: 86.204, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_Miami_Grand_Prix' },
  cota: { time: 92.51, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_United_States_Grand_Prix' },
  interlagos: { time: 69.511, who: 'Norris, 2025', src: 'https://en.wikipedia.org/wiki/2025_S%C3%A3o_Paulo_Grand_Prix' },
  // 2025's pole (1:47.934) was set on intermediates in the wet
  lasvegas: { time: 92.312, who: 'Russell, 2024', src: 'https://en.wikipedia.org/wiki/2024_Las_Vegas_Grand_Prix' },
  yasmarina: { time: 82.207, who: 'Verstappen, 2025', src: 'https://en.wikipedia.org/wiki/2025_Abu_Dhabi_Grand_Prix' },
  imola: { time: 74.67, who: 'Piastri, 2025', src: 'https://en.wikipedia.org/wiki/2025_Emilia_Romagna_Grand_Prix' },
  nurburgring: { time: 85.269, who: 'Bottas, 2020 Eifel GP', src: 'https://en.wikipedia.org/wiki/2020_Eifel_Grand_Prix' },
};

/**
 * Named points per track, from the corners in its file. min: the slowest point within 75 m of
 * the corner; max: the fastest between the previous named corner and this one (the end of the
 * straight into it); at: the speed `after` metres past the corner.
 */
const POINTS = {
  spa: [
    { name: 'top of Raidillon', type: 'at', corner: 'Raidillon', after: 363 }, // the crest, s ≈ 1300
    { name: 'end of Kemmel', type: 'max', corner: 'Les Combes' },
    { name: 'La Source', type: 'min', corner: 'La Source' },
  ],
  albertpark: [
    { name: 'into Turn 11', type: 'max', corner: 'Turn 11' },
    { name: 'Turn 3', type: 'min', corner: 'Turn 3' },
  ],
  suzuka: [
    { name: 'into the chicane', type: 'max', corner: 'Hitachi Automotive Systems Chicane' },
    { name: 'Spoon', type: 'min', corner: 'Spoon Curve' },
  ],
  montreal: [
    { name: 'into the final chicane', type: 'max', corner: 'Final chicane (T13)' },
    { name: "L'Epingle", type: 'min', corner: "L'Epingle (T10)" },
  ],
  monaco: [
    { name: 'tunnel, into the chicane', type: 'max', corner: 'Nouvelle Chicane' },
    { name: 'Grand Hotel Hairpin', type: 'min', corner: 'Grand Hotel Hairpin' },
  ],
  barcelona: [
    { name: 'into T1', type: 'max', corner: 'Elf (T1)' },
    { name: 'La Caixa (T10)', type: 'min', corner: 'La Caixa (T10)' },
  ],
  silverstone: [
    { name: 'end of the Hangar Straight', type: 'max', corner: 'Stowe' },
    { name: 'Copse', type: 'min', corner: 'Copse' },
    { name: 'Luffield', type: 'min', corner: 'Luffield' },
  ],
  hungaroring: [
    { name: 'into T1', type: 'max', corner: 'Turn 1' },
    { name: 'Turn 4', type: 'min', corner: 'Turn 4' },
  ],
  zandvoort: [
    { name: 'into Tarzan', type: 'max', corner: 'Tarzanbocht' },
    { name: 'Hugenholtz (banked)', type: 'min', corner: 'Hugenholtzbocht' },
  ],
  monza: [
    { name: 'into the Rettifilo', type: 'max', corner: 'Variante del Rettifilo' },
    { name: 'Parabolica (Curva Alboreto)', type: 'min', corner: 'Curva Alboreto' },
  ],
  baku: [
    { name: 'end of the seafront run, into T1', type: 'max', corner: 'Turn 1' },
    { name: 'Castle (T8)', type: 'min', corner: 'Castle (T8)' },
  ],
  singapore: [
    { name: 'Turn 1', type: 'min', corner: 'Turn 1' },
    { name: 'Bay', type: 'min', corner: 'Bay' },
  ],
  bahrain: [
    { name: 'into the T1 hairpin', type: 'max', corner: 'Turn 1' },
    { name: 'Turn 9 hairpin', type: 'min', corner: 'Turn 9' },
  ],
  mexico: [
    { name: 'into Turn 1', type: 'max', corner: 'Turn 1' },
    { name: 'Foro Sol', type: 'min', corner: 'Foro Sol' },
  ],
  shanghai: [
    { name: 'into the T14 hairpin', type: 'max', corner: 'Turn 14' },
    { name: 'Turn 6 hairpin', type: 'min', corner: 'Turn 6' },
  ],
  istanbul: [
    { name: 'into Turn 12', type: 'max', corner: 'Turn 12' },
    { name: 'Turn 8', type: 'min', corner: 'Turn 8' },
  ],
  portimao: [
    { name: 'into Turn 1', type: 'max', corner: 'Turn 1' },
    { name: 'Turn 5 hairpin', type: 'min', corner: 'Turn 5' },
  ],
  lusail: [
    { name: 'into Turn 1', type: 'max', corner: 'Turn 1' },
    { name: 'Turn 6 hairpin', type: 'min', corner: 'Turn 6' },
  ],
  redbullring: [
    { name: 'into the Turn 3 hairpin', type: 'max', corner: 'Turn 3' },
    { name: 'Turn 3 hairpin', type: 'min', corner: 'Turn 3' },
  ],
  miami: [
    { name: 'into Turn 8', type: 'max', corner: 'Turn 8' },
    { name: 'Turn 1', type: 'min', corner: 'Turn 1' },
  ],
  cota: [
    { name: 'into the T12 hairpin', type: 'max', corner: 'Turn 12' },
    { name: 'Turn 1 (top of the climb)', type: 'min', corner: 'Turn 1' },
  ],
  interlagos: [
    { name: 'into the Senna S', type: 'max', corner: 'S do Senna' },
    { name: 'Junção', type: 'min', corner: 'Junção' },
  ],
  lasvegas: [
    { name: 'Turn 1', type: 'min', corner: 'Turn 1' },
    { name: 'end of the Strip', type: 'max', corner: 'Harmon Avenue' },
  ],
  yasmarina: [
    { name: 'into Turn 9', type: 'max', corner: 'Turn 9' },
    { name: 'Turn 5', type: 'min', corner: 'Turn 5' },
  ],
  imola: [
    { name: 'into Tamburello', type: 'max', corner: 'Variante Tamburello' },
    { name: 'Rivazza', type: 'min', corner: 'Rivazza' },
  ],
  nurburgring: [
    { name: 'into the Veedol chicane', type: 'max', corner: 'Veedol-Schikane' },
    { name: 'RAVENOL-S', type: 'min', corner: 'RAVENOL-S' },
  ],
  nordschleife: [
    { name: 'Döttinger Höhe', type: 'max', corner: 'Tiergarten' },
    { name: 'Flugplatz', type: 'at', corner: 'Flugplatz', after: 0 },
    { name: 'Karussell', type: 'min', corner: 'Karussell' },
  ],
};

const median = (xs) => {
  const a = xs.filter((x) => x !== null && Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const fmt = (x, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '--' : x.toFixed(d));
const signed = (x, d = 2) => {
  if (x === null || !Number.isFinite(x)) return '--';
  const t = x.toFixed(d);
  return +t === 0 ? (0).toFixed(d) : `${x > 0 ? '+' : ''}${t}`;
};
const out = { meta: {}, straight: {}, skidpad: [], tracks: [], bench: null };
const tStart = performance.now();

// ---------------------------------------------------------------------------
// Straight line: a flat strip, two 12 km straights joined by 300 m half circles
// ---------------------------------------------------------------------------
function stripTrack() {
  const pts = [], len = 12000, r = 300, n = 12;
  for (let x = 0; x <= len; x += 200) pts.push([x, 0]);
  for (let k = 1; k < n; k++) {
    const a = -Math.PI / 2 + (k / n) * Math.PI;
    pts.push([len + r * Math.cos(a), r + r * Math.sin(a)]);
  }
  for (let x = len; x >= 0; x -= 200) pts.push([x, 2 * r]);
  for (let k = 1; k < n; k++) {
    const a = Math.PI / 2 + (k / n) * Math.PI;
    pts.push([r * Math.cos(a), r + r * Math.sin(a)]);
  }
  return new TrackPath({ id: 'physics-strip', name: 'Physics strip', width: 20, points: pts });
}

/** A car at rest on the strip's first straight, `from` metres along it, pointing down it. */
function stripCar(S, from = 300) {
  const car = new CarPhysics(S, S.poseAt(from, 0));
  car.damageOn = false;
  return car;
}

/** Hold the straight: a gentle correction toward the centreline (it never needs much). */
const holdLine = (car, S) => (car.trackIndex < 0 ? 0 : Math.max(-0.2, Math.min(0.2, -0.02 * car.lateral - 0.5 * angleDiff(car.yaw, S.heading[car.trackIndex]))));

function straightLine(S) {
  const res = {};
  // acceleration, and top speed: full throttle down 11 km of straight
  {
    const car = stripCar(S);
    let t = 0, prev = 0;
    const marks = { 100: null, 200: null, 300: null };
    let vTop = 0, sTop = 0;
    while (car.trackS < 11700 && t < 300) {
      car.step({ throttle: 1, brake: 0, steer: holdLine(car, S) }, dt);
      t += dt;
      const kmh = car.speed * KMH;
      for (const m of Object.keys(marks)) {
        if (marks[m] === null && kmh >= +m) marks[m] = t - dt * ((kmh - m) / Math.max(1e-6, kmh - prev)); // interpolated
      }
      prev = kmh;
      if (car.speed > vTop + 0.01) { vTop = car.speed; sTop = car.trackS - 300; }
    }
    res.t0_100 = marks[100];
    res.t0_200 = marks[200];
    res.t0_300 = marks[300];
    res.topSpeed = vTop * KMH;
    res.topSpeedAt = sTop; // m from the start where it stopped gaining (by 0.01 m/s)
  }
  // braking: up to speed, then off the throttle and full brake, to a stop; warm brakes, and cold
  for (const [v0, key, temp] of [[200, 'brake200', 500], [300, 'brake300', 500], [200, 'brake200cold', 25], [300, 'brake300cold', 25]]) {
    const car = stripCar(S);
    let t = 0;
    while (car.speed * KMH < v0 && t < 60) {
      car.step({ throttle: 1, brake: 0, steer: holdLine(car, S) }, dt);
      t += dt;
    }
    const vStart = car.speed * KMH;
    car.brakeTemp?.fill(temp);
    let dist = 0, tb = 0, peak = 0;
    let x = car.position.x, z = car.position.z;
    while (car.speed > 0.5 && tb < 20) {
      const v = car.speed;
      car.step({ throttle: 0, brake: 1, steer: holdLine(car, S) }, dt);
      tb += dt;
      peak = Math.max(peak, (v - car.speed) / dt / G);
      dist += Math.hypot(car.position.x - x, car.position.z - z);
      x = car.position.x;
      z = car.position.z;
    }
    res[key] = { dist, time: tb, from: vStart, peakG: peak, brakeTemp: car.brakeTemp ? [...car.brakeTemp] : null };
  }
  return res;
}

// ---------------------------------------------------------------------------
// Skidpad: a flat circle of radius R; the target speed climbs until the car can't hold it
// ---------------------------------------------------------------------------
const circles = new Map();
function circleTrack(R) {
  const key = R.toFixed(1);
  if (circles.has(key)) return circles.get(key);
  const pts = [], n = 96;
  for (let k = 0; k < n; k++) {
    const a = (-k / n) * Math.PI * 2; // clockwise on the map, like the oval
    pts.push([+key * Math.cos(a), +key * Math.sin(a)]);
  }
  const P = new TrackPath({ id: 'physics-skidpad', name: 'Skidpad', width: 30, points: pts });
  circles.set(key, P);
  return P;
}

/**
 * Drive a circle of radius R, the target speed rising from v0 by `ramp` m/s per second (slow
 * enough to be about steady). Steering: the wheels along the direction of travel, pure pursuit
 * on the centreline, and an integral term for the slip the tyres need. Returns the peak lateral
 * g (v²/R, 0.5 s average) while the car stayed within 1.5 m of the line and the speed there;
 * `limit` is false if it never lost the line (the limit is above the speeds tried).
 */
function skidpadRun(R, v0, vMax, ramp = 0.25) {
  const P = circleTrack(R);
  R = +R.toFixed(1);
  const car = new CarPhysics(P, P.poseAt(0, 0));
  car.damageOn = false;
  const turn = Math.sign(P.curvature[0]); // + = turning left
  // already rolling round the circle at v0
  car.vel.x = Math.sin(car.yaw) * v0;
  car.vel.z = Math.cos(car.yaw) * v0;
  car.speed = v0;
  car.yawRate = (turn * v0) / R;
  for (const w of car.wheels) w.omega = v0 / w.r;
  const L = 3.6; // wheelbase, m
  let vt = v0, integ = 0, t = 0, avg = (v0 * v0) / R, peak = { g: 0, v: 0 }, lost = false;
  const win = 1 - Math.exp(-dt / 0.5);
  while (t < 600) {
    const v = Math.max(1, Math.hypot(car.vel.x, car.vel.z));
    const course = Math.atan2(car.vel.x, car.vel.z);
    const Ld = 6 + 0.35 * v;
    const tp = P.poseAt(car.trackS + Ld, 0);
    const alpha = angleDiff(Math.atan2(tp.x - car.position.x, tp.z - car.position.z), course);
    integ += -car.lateral * dt;
    const delta = angleDiff(course, car.yaw) + Math.atan((2 * L * Math.sin(alpha)) / Ld) + 0.01 * integ;
    const maxSteer = PARAMS.steerMaxHigh + (PARAMS.steerMaxLow - PARAMS.steerMaxHigh) / (1 + (v / PARAMS.steerFadeSpeed) ** 2);
    const steer = Math.max(-1, Math.min(1, delta / maxSteer));
    const throttle = Math.max(0, Math.min(1, (vt - car.speed) * 0.6 + 0.15));
    car.step({ throttle, brake: 0, steer, tc: false }, dt);
    t += dt;
    if (t > 3) vt = Math.min(vMax, vt + ramp * dt);
    avg += ((v * v) / R - avg) * win;
    if (Math.abs(car.lateral) > 1.5) {
      lost = true;
      break;
    }
    if (t > 3 && avg > peak.g * G) peak = { g: avg / G, v: v * KMH };
    if (vt >= vMax && car.speed >= vMax - 0.3) break;
  }
  return { ...peak, limit: lost, radius: R };
}

/**
 * Peak lateral g with the limit near `kmh`. With downforce the grip grows with v², so on a
 * circle wider than about 1 / (downforce grip per v²) the car never reaches its limit: the
 * radius is bisected for the circle whose limit is at `kmh` (within 3%).
 */
function skidpad(kmh) {
  const v = kmh / KMH;
  let lo = 10, hi = 400, best = null; // radius: limit below kmh / above it (or none)
  for (let it = 0; it < 14; it++) {
    const R = it === 0 ? (v * v) / (1.1 * (PARAMS.baseGrip + PARAMS.downforceGrip * v * v)) : (lo + hi) / 2;
    const r = skidpadRun(R, v * 0.6, v * 1.3);
    if (r.limit && r.v > 0 && (!best || Math.abs(r.v - kmh) < Math.abs(best.v - kmh))) best = r;
    if (r.limit && r.v > 0 && Math.abs(r.v - kmh) < kmh * 0.03) break;
    if (!r.limit || r.v > kmh) hi = R;
    else lo = R;
  }
  return { target: kmh, g: best?.g ?? null, speed: best?.v ?? null, radius: best?.radius ?? null, limit: !!best };
}

// ---------------------------------------------------------------------------
// Per track: the AI's expert laps, alone on track, with real slopes and flattened
// ---------------------------------------------------------------------------
const zero = () => 0;
function setFlat(P, flat) {
  if (flat) P.gradeAt = P.vcurvAt = zero;
  else {
    delete P.gradeAt;
    delete P.vcurvAt;
  }
}

/** Standing start, 2 timed laps; returns both lap times and the best lap's speed trace. */
function aiLaps(P, seed, fuel = FUEL?.ref) {
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[0], player, TEAMS, { opponents: 0, laps: 3, level: 'expert', seed, chaos: 0 });
  Object.assign(player, { startFuel: fuel, fuelScale: 0 }); // not the race's load: this much, unburnt
  player.reset(race.playerGrid());
  const e = race.player;
  const drv = new AIDriver(e, race.line, { pace: teamPace(0, 'expert'), reaction: 0.1, seed });
  drv.style = { ...drv.style, mistakes: 0 };
  e.driver = drv;
  const N = P.N;
  const traces = [new Float32Array(N), new Float32Array(N)];
  const marks = [];
  const lapStats = [{ wall: 0, off: 0 }, { wall: 0, off: 0 }];
  let lastLap = 0;
  const cap = Math.max(600, (3 * P.length) / 15);
  while (race.time < cap) {
    const ctl = drv.drive(race.entries, race.sinceGreen, dt);
    player.step(ctl, dt);
    race.stepAI(false, dt);
    if (e.lap !== lastLap) {
      lastLap = e.lap;
      marks.push(race.time);
      if (marks.length === 3) break;
    }
    const k = marks.length - 1; // 0: first timed lap, 1: the second
    if (k >= 0 && k < 2) {
      traces[k][player.trackIndex] = player.speed;
      if (player.wallTouch) lapStats[k].wall++;
      if (['grass', 'gravel', 'runoff'].includes(player.surface)) lapStats[k].off++;
    }
  }
  const laps = [marks[1] - marks[0], marks[2] - marks[1]].map((x) => (Number.isFinite(x) ? x : null));
  const best = laps[1] !== null && (laps[0] === null || laps[1] <= laps[0]) ? 1 : 0;
  return { laps, best: laps[best], trace: traces[best], wall: lapStats[best].wall, off: lapStats[best].off * dt, vmax: Math.max(...traces[best]) };
}

/** The s of a named corner (its control point projected onto the centreline). */
function cornerS(def, P, name) {
  const c = def.corners?.find((x) => x.name === name);
  if (!c) throw new Error(`${def.id}: no corner named "${name}"`);
  const [x, y] = def.points[c.at];
  return P.query(x, -y).s;
}

function pointSpeed(def, P, trace, pt) {
  const s = cornerS(def, P, pt.corner);
  const idx = (m) => P.wrap(Math.round(m / P.ds));
  if (pt.type === 'at') return trace[idx(s + pt.after)];
  if (pt.type === 'min') {
    let v = Infinity;
    for (let m = s - 75; m <= s + 75; m += P.ds) v = Math.min(v, trace[idx(m)] || Infinity);
    return v;
  }
  // max: from the previous named corner (in lap order) to this one
  const all = def.corners.map((c) => cornerS(def, P, c.name)).sort((a, b) => a - b);
  const before = all.filter((x) => x < s - 1);
  const from = before.length ? before[before.length - 1] : all[all.length - 1] - P.length;
  let v = 0;
  for (let m = from; m <= s; m += P.ds) v = Math.max(v, trace[idx(m)]);
  return v;
}

function trackReport(def) {
  const t0 = performance.now();
  const P = new TrackPath(def);
  const seeds = Array.from({ length: opt.seeds }, (_, k) => k + 1);
  const pts = POINTS[def.id] ?? [];
  const runs = {};
  for (const flat of [false, true]) {
    setFlat(P, flat);
    runs[flat ? 'flat' : 'real'] = seeds.map((seed) => {
      const r = aiLaps(P, seed);
      return { seed, laps: r.laps, best: r.best, wall: r.wall, off: r.off, vmax: r.vmax * KMH, points: pts.map((pt) => pointSpeed(def, P, r.trace, pt) * KMH) };
    });
  }
  setFlat(P, false);
  const sum = (k) => {
    const rs = runs[k];
    return {
      best: median(rs.map((r) => r.best)),
      spread: [Math.min(...rs.map((r) => r.best ?? Infinity)), Math.max(...rs.map((r) => r.best ?? -Infinity))],
      vmax: median(rs.map((r) => r.vmax)),
      points: pts.map((_, j) => median(rs.map((r) => r.points[j]))),
      unclean: rs.filter((r) => r.best === null || r.wall > 0 || r.off > 0.5).length,
    };
  };
  let gi = 0;
  for (let i = 0; i < P.N; i++) if (Math.abs(P.grade[i]) > Math.abs(P.grade[gi])) gi = i;
  return {
    id: def.id,
    name: def.name,
    length: P.length,
    elevationRange: P.elevationRange,
    maxGrade: Math.abs(P.grade[gi]),
    pole: REAL_POLE[def.id] ?? null,
    points: pts.map((p) => p.name),
    real: sum('real'),
    flat: sum('flat'),
    runs,
    seconds: (performance.now() - t0) / 1000,
  };
}

/** The AI's best lap (median of seeds) with `kg` of fuel on board, for each load. */
function fuelReport(def, loads) {
  const P = new TrackPath(def);
  const seeds = Array.from({ length: opt.seeds }, (_, k) => k + 1);
  return { id: def.id, name: def.name, laps: loads.map((kg) => median(seeds.map((seed) => aiLaps(P, seed, kg).best))) };
}

// ---------------------------------------------------------------------------
// Step cost: physics + AI for 11 cars, per 120 Hz step
// ---------------------------------------------------------------------------
function bench() {
  const def = TRACKS.find((t) => t.id === 'suzuka');
  const P = new TrackPath(def);
  const player = new CarPhysics(P, P.gridPose(0));
  const race = new Race(P, TEAMS[TEAMS.length - 1], player, TEAMS, { opponents: 10, laps: 3, level: 'expert', seed: 1 });
  player.reset(race.playerGrid());
  race.player.driver = new AIDriver(race.player, race.line, { pace: teamPace(TEAMS.length - 1, 'expert'), seed: 99 });
  const times = [];
  let hold = 3.6;
  while (race.time < 3.6 + 60) {
    const holding = hold > 0;
    hold -= dt;
    const t = performance.now();
    const ctl = race.player.driver.drive(race.entries, holding ? 0 : race.sinceGreen, dt);
    player.step(holding ? { ...ctl, hold: true } : ctl, dt);
    race.stepAI(holding, dt);
    const ms = performance.now() - t;
    if (!holding) times.push(ms);
  }
  times.sort((a, b) => a - b);
  return { cars: race.entries.length, steps: times.length, mean: times.reduce((a, b) => a + b, 0) / times.length, p99: times[Math.floor(times.length * 0.99)], max: times[times.length - 1] };
}

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------
const defs = TRACKS.filter((t) => t.id !== 'oval' && (!opt.tracks || opt.tracks.includes(t.id)));
const { profileGeoBanner } = await import('../src/trackGeo.js');
for (const def of defs) { const b = profileGeoBanner(def); if (b) { console.log(b); console.error(b); } } // profiles made on another geometry: the lap times below are not the track's
if (opt.tracks) for (const id of opt.tracks) if (!TRACKS.some((t) => t.id === id)) {
  console.error(`Unknown track "${id}". Known: ${TRACKS.map((t) => t.id).join(', ')}`);
  process.exit(1);
}

{
  const t0 = performance.now();
  const S = stripTrack();
  out.straight = straightLine(S);
  out.skidpad = [100, 200, 300].map(skidpad);
  out.meta.carSeconds = (performance.now() - t0) / 1000;
}
const st = out.straight;
console.log('### Straight line (flat strip, TC + ABS on)\n');
console.log('| 0-100 km/h | 0-200 km/h | 0-300 km/h | top speed | 200-0 km/h | 300-0 km/h |');
console.log('|---|---|---|---|---|---|');
const brk = (b) => `${fmt(b.dist)} m, ${fmt(b.time, 2)} s (peak ${fmt(b.peakG, 1)} g)`;
console.log(`| ${fmt(st.t0_100, 2)} s | ${fmt(st.t0_200, 2)} s | ${fmt(st.t0_300, 2)} s | ${fmt(st.topSpeed)} km/h (reached after ${fmt(st.topSpeedAt / 1000, 1)} km) | ${brk(st.brake200)} | ${brk(st.brake300)} |`);
if (st.brake200cold.brakeTemp) {
  const t = (b) => b.brakeTemp.map((x) => x.toFixed(0)).join(' / ');
  console.log(`\nCold brakes (25 °C as the pedal goes down): 200-0 km/h ${brk(st.brake200cold)}, ending at ${t(st.brake200cold)} °C front / rear; 300-0 km/h ${brk(st.brake300cold)} (warm, from 500 °C: ending at ${t(st.brake300)} °C).`);
}
console.log('\n### Cornering (flat skidpad, constant radius, speed rising; TC off)\n');
console.log('| near | peak lateral g | at | radius |');
console.log('|---|---|---|---|');
for (const s of out.skidpad) console.log(`| ${s.target} km/h | ${fmt(s.g, 2)} g${s.limit ? '' : ' (no limit found)'} | ${fmt(s.speed, 0)} km/h | ${fmt(s.radius, 0)} m |`);

console.log(`\n### Per track: AI at expert, alone, best of 2 laps (median of ${opt.seeds} seeds), real slopes vs flattened (gradeAt, vcurvAt = 0)\n`);
console.log('| track | elev. range / max grade | AI lap | real pole | AI / pole | flattened | flat - real | seeds spread | top speed real / flat |');
console.log('|---|---|---|---|---|---|---|---|---|');
const pointRows = [];
for (const def of defs) {
  const r = trackReport(def);
  out.tracks.push(r);
  const pole = r.pole?.time ?? null;
  const ratio = pole && r.real.best ? `${((r.real.best / pole - 1) * 100).toFixed(1)}%`.replace(/^(?!-)/, '+') : '--';
  // a run with wall contact, over 0.5 s off the track, or no lap time
  const warn = r.real.unclean || r.flat.unclean ? ` (unclean runs: real ${r.real.unclean}/${opt.seeds}, flat ${r.flat.unclean}/${opt.seeds})` : '';
  console.log(`| ${r.name} | ${fmt(r.elevationRange, 0)} m / ${fmt(r.maxGrade * 100, 1)}% | ${formatTime(r.real.best)} | ${pole ? `${formatTime(pole)} (${r.pole.who})` : '--'} | ${ratio} | ${formatTime(r.flat.best)} | ${signed(r.flat.best - r.real.best)} s${warn} | ${fmt(r.real.spread[1] - r.real.spread[0], 2)} s | ${fmt(r.real.vmax, 0)} / ${fmt(r.flat.vmax, 0)} km/h |`);
  r.points.forEach((name, j) => pointRows.push(`| ${r.name} | ${name} | ${fmt(r.real.points[j], 0)} | ${fmt(r.flat.points[j], 0)} | ${signed(r.flat.points[j] - r.real.points[j], 0)} |`));
}
if (pointRows.length) {
  console.log('\n### Speeds at named points (km/h, best lap, median of seeds)\n');
  console.log('| track | point | real slopes | flattened | flat - real |');
  console.log('|---|---|---|---|---|');
  for (const row of pointRows) console.log(row);
}
if (defs.length) {
  console.log('\nReal poles (Q3, dry):');
  for (const r of out.tracks) if (r.pole) console.log(`- ${r.name}: ${formatTime(r.pole.time)}, ${r.pole.who}: ${r.pole.src}`);
}

const fuelDefs = defs.filter((d) => ['suzuka', 'monaco', 'spa'].includes(d.id));
if (fuelDefs.length && PARAMS.dryMass) {
  const loads = [100, 50, 1];
  console.log(`\n### Fuel: AI at expert, alone, best of 2 laps (median of ${opt.seeds} seeds), fuel unburnt\n`);
  console.log(`| track | ${loads.map((kg) => `${kg} kg (${PARAMS.dryMass + kg} kg car)`).join(' | ')} | per 10 kg |`);
  console.log(`|---|${loads.map(() => '---|').join('')}---|`);
  for (const def of fuelDefs) {
    const r = fuelReport(def, loads);
    out.fuel = [...(out.fuel ?? []), r];
    const per10 = ((r.laps[0] - r.laps[2]) / (loads[0] - loads[2])) * 10;
    console.log(`| ${r.name} | ${r.laps.map((x) => formatTime(x)).join(' | ')} | ${fmt(per10, 3)} s |`);
  }
}

if (opt.bench) {
  // wall-clock time is at the mercy of whatever else the machine is doing: the quickest of 3
  const runs = [bench(), bench(), bench()];
  out.bench = runs.reduce((a, b) => (b.mean < a.mean ? b : a));
  out.bench.runs = runs.map((r) => ({ mean: r.mean, p99: r.p99 }));
  const b = out.bench;
  console.log(`\n### Step cost (Suzuka, ${b.cars} cars, expert, 60 s of racing; quickest of 3 runs; wall-clock, machine dependent)\n`);
  console.log(`physics + AI per 120 Hz step: mean ${b.mean.toFixed(3)} ms, p99 ${b.p99.toFixed(3)} ms, max ${b.max.toFixed(2)} ms (${b.steps} steps)`);
}
out.meta.seconds = (performance.now() - tStart) / 1000;
out.meta.seeds = opt.seeds;
out.meta.node = process.version;
console.log(`\nran in ${out.meta.seconds.toFixed(0)} s`);
if (opt.json) {
  writeFileSync(opt.json, JSON.stringify(out, (k, v) => (v instanceof Float32Array ? undefined : v), 2));
  console.log(`wrote ${opt.json}`);
}
