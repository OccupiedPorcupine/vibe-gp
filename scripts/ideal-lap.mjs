// Ideal lap: a point-mass lap of the game's own car on a circuit's racing line, a diagnostic for
// how far the AI drives under what the car can do (#145).
//
//   node scripts/ideal-lap.mjs [--track <id>[,<id>...]] [--centre]
//
// For each circuit it prints the ideal lap on the racing line the AI follows (racingLine in
// src/ai.js: the minimum-curvature line), next to the same on the centreline (--centre adds the
// column) and the real pole lap (scripts/physics-report.mjs REAL_POLE). physics-report.mjs uses
// idealLap() / idealSplit() for its "AI vs car limit" columns.
//
// The car is the game's own: PARAMS (mass, ClA, CdA, aero balance, drivetrain efficiency,
// the first-gear torque limit, brake force, rear grip), the power plateau of ENGINE (ICE + MGU-K) and the tyre model (SURFACES.asphalt, the
// load-sensitive peak force, TYRE.muLongScale) at its working temperature, on mediums.
//  - Cornering: the speed where the lateral g the tyres give at that speed (downforce included,
//    with the lateral load transfer's loss through load sensitivity, as the grip summary in
//    physics.js) equals v²·κ; κ is the line's curvature over ±12 m, and the slowest point of
//    a corner holds for ±4 m around it.
//  - Braking (backwards from every corner): the four tyres' peak force at that speed, on the
//    friction ellipse with what the corner is using, capped at the full pedal (maxBrakeForce),
//    plus drag and rolling resistance.
//  - Power (forwards): P·efficiency/v (the first-gear torque limit below ~20 m/s), less drag and
//    rolling resistance, capped by what the rear tyres' friction ellipse leaves after cornering.
// Left out: the transients (turn-in, the weight shifting, the car yawing to settle), the load
// transfer between wheels beyond the grip summary's, the gearbox (shift gaps, the rev limit), brake
// temperature and bias, tyre temperature and wear, the road's slopes and crests, kerbs, and
// where on the road the real line's width is. It is quicker than a driver can be on the first
// lap and about where a perfect one would be: use it to compare circuits and changes, not as a
// lap time to believe to the tenth.
globalThis.location ??= { search: '' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.Path2D ??= class { constructor() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} ellipse() {} rect() {} closePath() {} };
const { PARAMS, ENGINE } = await import('../src/physics.js');
const { SURFACES, TYRE, peakForce, tempGrip } = await import('../src/tyres.js');
const { CAR_DIMS } = await import('../src/car.js');
const { racingLine } = await import('../src/ai.js');

const G = 9.81;
const RHO = 1.225;
const CRR = SURFACES.asphalt.crr;
const WINDOW = 4; // m: the slowest point of a corner governs this far either side
const SPAN = 12; // m: the curvature is the heading change over this far either side of a sample

/** The car's limits at speed v (m/s), from PARAMS and the tyre model. */
function carLimits(c) {
  const grip = tempGrip(TYRE.tOpt);
  const dfAt = (v) => 0.5 * RHO * c.ClA * v * v;
  // steady lateral acceleration at v: both axles, the lateral load transfer's cost through load sensitivity
  const latAt = (v) => {
    const axle = (c.mass * G + dfAt(v)) / 2;
    let ay = 10;
    for (let k = 0; k < 30; k++) {
      const dT = (c.mass * ay * c.cgHeight) / (2 * CAR_DIMS.track) / 2;
      const f = peakForce(SURFACES.asphalt, axle / 2 + dT) + peakForce(SURFACES.asphalt, Math.max(0, axle / 2 - dT));
      ay = (2 * f * grip) / c.mass;
    }
    return ay;
  };
  const tab = [];
  for (let v = 0; v <= 120; v += 2) tab.push(latAt(v));
  const ay = (v) => {
    const x = Math.min(v / 2, tab.length - 1.001), i = Math.floor(x);
    return tab[i] + (tab[i + 1] - tab[i]) * (x - i);
  };
  const drag = (v) => 0.5 * RHO * c.CdA * v * v + CRR * (c.mass * G + dfAt(v));
  // longitudinal force the tyres can add at v, given the lateral acceleration `a` in use
  const ellipse = (a, v) => Math.sqrt(Math.max(0, 1 - (a / ay(v)) ** 2));
  const L = CAR_DIMS.frontAxle - CAR_DIMS.rearAxle;
  const rearShare = CAR_DIMS.frontAxle / L; // static weight on the rear axle
  const axleLoad = (v, rear) => {
    const w = c.mass * G * (rear ? rearShare : 1 - rearShare);
    const df = dfAt(v) * (rear ? 1 - c.aeroBalance : c.aeroBalance);
    return w + df;
  };
  const tyreX = (v, rear) => 2 * peakForce(SURFACES.asphalt, axleLoad(v, rear) / 2) * grip * TYRE.muLongScale * (rear ? c.rearGrip : 1);
  return {
    ay,
    drag,
    /** forward acceleration (m/s²) at speed v with lateral acceleration a in use */
    accel(v, a) {
      const eng = Math.min((c.power * c.drivetrainEff) / Math.max(v, 1), c.maxAxleTorque / CAR_DIMS.rearRadius);
      return (Math.min(eng, tyreX(v, true) * ellipse(a, v)) - drag(v)) / c.mass;
    },
    /** braking deceleration (m/s²) at v with lateral acceleration a in use */
    brake(v, a) {
      const aeroShare = dfAt(v) / (dfAt(v) + c.mass * G); // the downforce share of the load: braking gets only part of the grip it gives
      const f = Math.min(c.maxBrakeForce, (tyreX(v, true) + tyreX(v, false)) * TYRE.brakeGripScale * (1 - TYRE.brakeAeroLoss * aeroShare) * ellipse(a, v)); // braking has less grip than traction
      return (f + drag(v)) / c.mass;
    },
  };
}

/** The line's geometry: X, Z, the length of each step, the curvature (1/m). `lat` null: the centreline. */
function lineGeometry(P, lat) {
  const N = P.N;
  const X = new Float64Array(N), Z = new Float64Array(N), seg = new Float64Array(N), head = new Float64Array(N), k = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const o = lat ? lat[i] : 0;
    X[i] = P.px[i] + P.leftX(i) * o;
    Z[i] = P.pz[i] + P.leftZ(i) * o;
  }
  for (let i = 0; i < N; i++) {
    const j = P.wrap(i + 1);
    seg[i] = Math.hypot(X[j] - X[i], Z[j] - Z[i]) || P.ds;
    head[i] = Math.atan2(X[j] - X[i], Z[j] - Z[i]);
  }
  for (let i = 0; i < N; i++) {
    const h = Math.max(1, Math.round(SPAN / P.ds));
    const a = P.wrap(i - h), c = P.wrap(i + h);
    let span = 0;
    for (let m = -h; m < h; m++) span += seg[P.wrap(i + m)];
    k[i] = Math.max(Math.abs(Math.atan2(Math.sin(head[c] - head[a]), Math.cos(head[c] - head[a]))) / span, 1e-5);
  }
  return { seg, k };
}

/**
 * The ideal lap of TrackPath `P`. `on`: 'racing' (the AI's racing line, default) or 'centre'.
 * `car`: overrides of the PARAMS the lap uses. Returns { time, vmax (km/h), v (m/s per sample), seg, k, cls }.
 */
export function idealLap(P, { on = 'racing', car = {} } = {}) {
  const c = { power: ENGINE.icePower + ENGINE.ersPower, ...PARAMS, ...car }; // the power plateau: ICE + MGU-K
  const lim = carLimits(c);
  const N = P.N;
  const { seg, k } = lineGeometry(P, on === 'racing' ? racingLine(P).lat : null);
  const v = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 30;
    for (let it = 0; it < 25; it++) s = Math.min(110, Math.sqrt(lim.ay(s) / k[i]));
    v[i] = s;
  }
  const w = Math.max(1, Math.round(WINDOW / P.ds));
  const src = Float64Array.from(v);
  for (let i = 0; i < N; i++) {
    let m = src[i];
    for (let q = -w; q <= w; q++) m = Math.min(m, src[P.wrap(i + q)]);
    v[i] = m;
  }
  const latUse = (i, s) => Math.min(s * s * k[i], 0.98 * lim.ay(s));
  for (let pass = 0; pass < 3; pass++) {
    for (let i = N - 1; i >= 0; i--) {
      const j = P.wrap(i + 1);
      const d = lim.brake(v[j], latUse(j, v[j]));
      v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * d * seg[i]));
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < N; i++) {
      const j = P.wrap(i + 1);
      const a = lim.accel(v[i], latUse(i, v[i]));
      v[j] = Math.min(v[j], Math.sqrt(Math.max(0, v[i] * v[i] + 2 * a * seg[i])));
    }
  }
  let time = 0, vmax = 0;
  const cls = new Array(N);
  for (let i = 0; i < N; i++) {
    const j = P.wrap(i + 1);
    time += seg[i] / ((v[i] + v[j]) / 2);
    vmax = Math.max(vmax, v[i]);
    const dv = v[j] - v[P.wrap(i - 1)];
    cls[i] = dv < -0.15 ? 'brake' : k[i] > 1 / 450 ? 'corner' : dv > 0.15 ? 'accel' : 'straight';
  }
  return { time, vmax: vmax * 3.6, v, seg, k, cls };
}

export const SPLIT_CLASSES = ['brake', 'corner', 'accel', 'straight'];

/**
 * Where the AI's lap goes: `trace` is the AI's speed (m/s) at each centreline sample. Seconds per class of
 * the ideal lap's samples (braking zones, corners, accelerating zones, straights) that the AI takes beyond the
 * ideal, both over the line's own step lengths, scaled so they add to the whole gap `gap` (s) (the AI's real path
 * wanders about the line: its own lap time is the truth, the trace only says where).
 */
export function idealSplit(P, ideal, trace, gap) {
  const t = { brake: 0, corner: 0, accel: 0, straight: 0 };
  for (let i = 0; i < P.N; i++) t[ideal.cls[i]] += ideal.seg[i] / Math.max(trace[i], 3) - ideal.seg[i] / ideal.v[i];
  const sum = SPLIT_CLASSES.reduce((s, c) => s + t[c], 0);
  const f = sum > 0 ? gap / sum : 0;
  for (const c of SPLIT_CLASSES) t[c] *= f;
  return t;
}

// ---------------------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const { TRACKS } = await import('../src/tracks/index.js');
  const { TrackPath } = await import('../src/trackPath.js');
  const args = process.argv.slice(2);
  let ids = null, centre = false;
  for (let a = 0; a < args.length; a++) {
    if (args[a] === '--track') ids = args[++a].split(',');
    else if (args[a] === '--centre') centre = true;
    else { console.error('usage: node scripts/ideal-lap.mjs [--track <id>[,<id>...]] [--centre]'); process.exit(1); }
  }
  const { REAL_POLE } = await import('./real-poles.mjs');
  const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
  console.log(`| track | ideal lap (racing line) | top speed |${centre ? ' ideal lap (centreline) |' : ''} real pole | ideal / pole |`);
  console.log(`|---|---|---|${centre ? '---|' : ''}---|---|`);
  for (const def of TRACKS) {
    if (ids && !ids.includes(def.id)) continue;
    const P = new TrackPath(def);
    const r = idealLap(P);
    const pole = REAL_POLE[def.id]?.time;
    const cl = centre ? idealLap(P, { on: 'centre' }) : null;
    console.log(`| ${def.name} | ${fmt(r.time)} | ${r.vmax.toFixed(0)} km/h |${cl ? ` ${fmt(cl.time)} |` : ''} ${pole ? fmt(pole) : '--'} | ${pole ? `${((r.time / pole - 1) * 100).toFixed(1)}%` : '--'} |`);
  }
}
