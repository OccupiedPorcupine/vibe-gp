// The safety car as a road car: a Mercedes-AMG GT 63 Pro 4MATIC+ (the F1 safety car since
// July 2026). No three.js here, so the headless scripts use it.
//
//   GT                 the car's numbers: size, mass, power, grip
//   roadCarLine(line, P)  the race's racing line with the GT's own speed profile: corner
//                      speeds from its grip (no downforce to speak of), acceleration from its
//                      power and traction, braking from its brakes. So it's slow in fast
//                      corners (an F1 car corners at three or four g there) and quick on the
//                      straights, as the real one is.
//
// Race.spawnSC (src/ai.js) drives the car round this profile at SC.pace of it (src/flags.js);
// src/safetyCarView.js draws it and carShape.js's GT_SHAPE is its collision shape.

export const GT = {
  length: 4.73, width: 1.98, height: 1.35, // m (width over the wheel arches, mirrors folded)
  wheelbase: 2.7,
  frontAxle: 1.33, rearAxle: -1.37, // m from the centre of mass, forward +
  track: 0.83, // half track: the wheels' centres either side (m)
  wheelR: 0.36, // 21" rims with 295/30 tyres
  mass: 1900, // kg, with the driver and the co-driver
  power: 450e3, // W
  topSpeed: 317 / 3.6, // m/s
  traction: 0.9, // g it can put down accelerating (four-wheel drive)
  grip: 1.25, // g cornering, on track tyres
  brake: 1.25, // g braking
};

const G = 9.81;
// drag + rolling: fitted so the power runs out at the top speed (P = F·v there)
const ROLL = 0.012 * GT.mass * G; // N
const DRAG = (GT.power / GT.topSpeed - ROLL) / GT.topSpeed ** 2; // N per (m/s)²

/** Acceleration at speed v (m/s²): traction-limited low down, power-limited above. */
export function gtAccel(v) {
  const drive = Math.min(GT.traction * G * GT.mass, GT.power / Math.max(v, 1));
  return (drive - ROLL - DRAG * v * v) / GT.mass;
}

/** Braking at speed v (m/s²), with the drag helping. */
const gtBrake = (v) => GT.brake * G + (DRAG * v * v + ROLL) / GT.mass;

/**
 * `line` (racingLine) with the GT's speed profile in place of the F1 car's: the same path
 * (latAt, limits, curvAt) and vAt from the road car's limits. P: the TrackPath.
 */
export function roadCarLine(line, P) {
  const N = P.N, ds = P.ds;
  const v = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    // the tightest point of the corner around here (hairpin apexes are sharper than one sample)
    const k = Math.max(line.curvAt(s - 8, 16), 1e-5);
    let vc = Math.min(GT.topSpeed, Math.sqrt((GT.grip * G) / k));
    // crests unload it (as the F1 line keeps v²·κ well under g there)
    const crest = -P.vcurv[i];
    if (crest > 0) vc = Math.min(vc, Math.sqrt((G * 0.7) / crest));
    v[i] = vc;
  }
  // accelerating out of each corner, then braking into it; twice round for the lap's wrap
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < N; i++) {
      const j = P.wrap(i + 1);
      v[j] = Math.min(v[j], Math.sqrt(v[i] ** 2 + 2 * Math.max(0, gtAccel(v[i])) * ds));
    }
    for (let i = N - 1; i >= 0; i--) {
      const j = P.wrap(i + 1);
      v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * gtBrake(v[j]) * ds));
    }
  }
  const vAt = (s) => {
    const f = (((s % P.length) + P.length) % P.length) / ds;
    const i = Math.floor(f) % N, j = P.wrap(i + 1), t = f - Math.floor(f);
    return v[i] + (v[j] - v[i]) * t;
  };
  // no style variants: the safety car's driver drives this profile as it is
  return { ...line, vlim: v, vAt, variant: undefined };
}
