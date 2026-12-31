// Race-car dynamics: a four-wheel planar vehicle model driven by a physical
// tyre model (see tyres.js).
// World: X/Z ground plane, yaw = 0 faces +Z, positive yaw turns toward +X (left).
//
// Per sub-step:
//  1. Aerodynamics: downforce and drag ∝ v² (ClA, CdA), downforce split
//     front/rear by aero balance. Kerbs and grass upset the floor and cut it.
//  2. Vertical loads: the sprung body (heave, pitch and roll: SUSPENSION) rides on four
//     spring-damper corners over the ground under each wheel (kerbs, crests and dips
//     compress or extend them), and the springs' forces are the wheels' loads: weight,
//     downforce and the load transfer, with its real timing. Ridged kerbs and rough grass
//     modulate the load.
//  3. Each wheel: contact-patch velocity → slip angle and slip ratio → combined
//     Magic-Formula force on that wheel's own surface. Wheel spin is integrated
//     semi-implicitly from drive/brake torque against the tyre force, so
//     wheelspin and lock-ups emerge on their own.
//  4. Sum forces and the yaw moment on the chassis and integrate.
// Tyre tread temperature and grass contamination are tracked per wheel.
// Elevation: each wheel reads the ground under itself (the road's height there, and a
// kerb's or sausage kerb's own profile on top: KERB), and the car sits on the plane through
// the four (height, gradeF, gradeL): a wheel on a kerb lifts its corner and rolls the car,
// a change of grade within the wheelbase pitches it. Gravity pulls along the road's slope
// (split into the car's forward and sideways directions; the kerbs' tilt pushes nothing),
// and each axle feels the road's vertical curvature under it: a dip like Eau Rouge
// compresses the car (v²·κ extra), a crest unloads it, the front axle first.
// Collisions: the car is a handful of part boxes (carShape.js), each a plan-view rectangle
// with a height range, pitched and rolled with the body.
//  - Walls (collideWalls, every step): every box still on the car, swept from where it
//    was a step ago so a fast car can't skip through, against the track's walls (up to
//    three passes). The deepest contact pushes the car out and bounces it at the contact
//    point (wallImpact: WALL's bounce, spin, friction along the wall), so a wing corner
//    clipping a wall turns the car and a square hit doesn't.
//  - Other cars: collideCars in ai.js, the same boxes against each other's.
//  - Launches: a front tyre riding up another car's rear tyre throws the car up (launch());
//    in the air (AIR, below) only gravity, drag and the airflow act on it, and it comes down
//    on its ground points (GROUND), the landing hurting what takes it (CarDamage.landing).
// Damage (damage.js): wall impacts, other cars, debris and landings can hurt every part of
// the car. A bent or missing front wing half costs that side's front downforce
// (understeer, and a pull to one side); a broken rear wing costs rear downforce
// (oversteer) but also drag; a damaged floor costs downforce on both axles; crushed
// sidepods add drag and overheat the engine; a hurt power unit / gearbox loses power;
// bent suspension knocks a wheel out of line (toe-out pulls the car, camber costs grip).
// Tyres: a damaged tyre grips less and drags; a punctured one loses its air (slowly or in
// seconds), and flat it grips half as well and drags its rim (DAMAGE.flatGripLoss,
// flatCrr); a wheel locked under braking at speed wears a flat spot into the tread (grip
// lost until new tyres); a wheel torn off leaves no tyre force at that corner, the hub
// scraping the road and the corner sitting lower (wheelOffCrr, wheelOffDrop).
import { CAR_DIMS, WHEELS } from './car.js';
import { KERB_WIDTH, PIT, SAUSAGE } from './trackPath.js';
import { SURFACES, TYRE, COMPOUNDS, tyreForce, tempGrip, wearGrip, peakForce, rollingCoef, tyreWearRate, tyreWork } from './tyres.js';
import { CarDamage, DAMAGE, probe } from './damage.js';
import { carBoxes, boxGone, GROUND } from './carShape.js';

const G = 9.81;
const RHO = 1.225; // air density, kg/m^3

/**
 * What the car decelerates at with the pedal fully on (ABS on, hot tyres and brakes, flat road,
 * 50-320 km/h): a = a0 + a2 v^2 (m/s^2, v in m/s). The AI plans its braking zones with it (profile()
 * in src/ai.js). The constants are the fit printed by `node scripts/brake-check.mjs` ("physics, full
 * pedal: 2.60 g + 0.164e-3 g/(m/s)^2 * v^2"); brake-check fails if they drift more than 3% from what
 * the physics does, so re-fit them there after a change to the tyres, brakes or downforce.
 */
export const BRAKE_FIT = { a0: 2.6 * 9.81, a2: 0.164e-3 * 9.81 };

export const PARAMS = {
  mass: 850, // kg: the mass the handling is tuned at: dryMass + FUEL.ref (the car's own: CarPhysics.mass)
  dryMass: 800, // kg: the minimum, incl. driver
  yawInertia: 1300, // kg·m^2
  pitchInertia: 1200, // kg·m^2 (in the air: pivots and landings)
  rollInertia: 250, // kg·m^2
  cgHeight: 0.29, // m
  rollStiffFront: 0.52, // share of lateral load transfer taken by the front axle
  ClA: 7.5, // downforce coefficient × area, m^2 (≈ 3.8× weight at 300 km/h: more than a real F1 car, for grip)
  CdA: 1.1, // drag coefficient × area, m^2 (1.27 until #145: the car topped out at 324 km/h on the straight where a real one does 349–356 at Monza)
  aeroBalance: 0.45, // share of downforce on the front axle
  rearGrip: 1.05, // rear tyres are wider (405 mm vs 305 mm front): more grip, a stable rear
  // the power unit and gearbox: ENGINE below
  drivetrainEff: 0.92,
  maxAxleTorque: 4700, // N·m at the rear axle: the engine map's torque limit (the low gears; see ENGINE)
  engineBrake: 250, // N·m at the axle with the throttle closed (incl. ERS harvest)
  lsdLock: 45, // N·m per rad/s of left/right wheel-speed difference
  maxBrakeForce: 24000, // N at the tyres at full pedal (≈ 2.9 g): the brakes' torque limit, which sets the stop at speed (the tyres' grip sets it slowly, ABS, TYRE.brakeGripScale)
  brakeBias: 0.57, // front share of brake force
  brakeSteerReserveFront: 0.3, // share of front grip kept for turning at full steering input
  brakeSteerReserveRear: 0.1,
  reverseTorque: 1400, // N·m
  reverseMax: 12, // m/s
  wheelInertiaFront: 0.9, // kg·m^2 per wheel
  wheelInertiaRear: 1.4, // per wheel, incl. driveline
  steerMaxLow: 0.55, // rad of lock at walking pace
  steerMaxHigh: 0.12, // rad of lock at top speed
  steerFadeSpeed: 20, // m/s: lock halves (toward steerMaxHigh) around this speed
  steerSpeed: 3.2, // rad/s steering rack speed
  steerReturn: 5.0,
  throttleRate: 8, // pedal travel per second (keyboard input is on/off)
  brakeRate: 12,
  substeps: 6,
  // stability assist (on with traction control): steers toward the direction
  // of travel and trims the throttle once the car slides past a few degrees
  counterSteer: 1.0, // rad of extra steering per rad of body slip beyond the deadband
  counterDeadband: 0.05, // rad (~3°): normal cornering slip is left alone
  steerSlipTarget: 1.3, // steering assist aims the fronts at this × peak slip angle
  slipCut: 0.07, // rad (~4°) body slip where the throttle starts being trimmed
  lowSpeed: 3, // m/s: slip denominators never go below this (avoids singular slip at rest)
};

const D = CAR_DIMS;
const D_TRACK = D.track;
const A_FRONT = D.frontAxle; // CoG → front axle
const B_REAR = -D.rearAxle; // CoG → rear axle
const L = A_FRONT + B_REAR;

// Summary numbers for tools that need a quick speed profile (scripts/track-check.mjs).
// Lateral grip in m/s^2 ≈ baseGrip + downforceGrip · v^2, measured from the tyre model.
{
  // Steady-state limit on dry asphalt including lateral load transfer (which,
  // through load sensitivity, costs grip), with tyres below their window (60 °C)
  // so the numbers hold on an out-lap and after long straights.
  const m = PARAMS.mass;
  const grip = tempGrip(TYRE.tCold);
  const latAt = (v) => {
    const axle = (m * G + 0.5 * RHO * PARAMS.ClA * v * v) / 2; // per axle, both axles ≈ equal
    let ay = 10;
    for (let k = 0; k < 30; k++) {
      const dT = (m * ay * PARAMS.cgHeight) / (2 * D.track) / 2; // per axle
      const f = peakForce(SURFACES.asphalt, axle / 2 + dT) + peakForce(SURFACES.asphalt, Math.max(0, axle / 2 - dT));
      ay = (2 * f * grip) / m;
    }
    return ay;
  };
  PARAMS.baseGrip = latAt(0);
  PARAMS.downforceGrip = (latAt(70) - PARAMS.baseGrip) / (70 * 70);
  // the lowest full-braking deceleration (slow speed, no downforce): braking
  // zones planned with it never overshoot
  PARAMS.brakeDecel = Math.min((4 * peakForce(SURFACES.asphalt, (m * G) / 4) * grip * TYRE.muLongScale * TYRE.brakeGripScale) / m, PARAMS.maxBrakeForce / m);
}

// In the air (launch() to onLand()): no tyre forces, so the pedals and steering do nothing
// and the yaw rate and horizontal speed carry on, with drag. Gravity pulls the car down;
// downforce fades as the nose rises against the airflow and turns to lift past liftAngle,
// and the floor's share of it (ground effect) fades with height. Pitch and roll rates damp
// slowly, and at speed the airflow turns the nose towards the flight path, like an arrow's
// fletching, and the heading towards the direction of travel (a car kicked into a spin
// turns only part of the way round before it lands). Pitch and roll stop at the cap (no
// full flips); that marks nothing by itself: a car is wrecked only by the damage its
// landing does (CarDamage.undrivable).
// The ground: points of the car (GROUND in carShape.js: the tyres, the diffuser's tail, the
// front wing's feet) that come down on the road get a vertical impulse, with the car's mass
// and its pitch and roll inertia. One end or side on the road while the car turns away from
// it pivots about it (the nose rising on the rear wheels); a hard landing rebounds a little.
// The tyres take over again (onLand) once both axles are back on the road, the car about
// flat against it and settled.
export const AIR = {
  liftAngle: 0.35, // rad (20°) nose-up against the airflow where downforce has gone
  maxLift: 0.6, // lift at most this share of the level downforce
  floorShare: 0.55, // share of the downforce the floor makes from ground effect
  groundEffect: 0.3, // m: the floor's downforce halves this high
  pitchStiff: 0.006, // rad/s² of nose turned to the flight path, per Pa of dynamic pressure per rad
  yawStiff: 0.0175, // rad/s² of heading turned to the direction of travel, per Pa per rad of sideslip
  yawDamp: 0.07, // 1/s of yaw-rate decay per m/s of speed (the sidepods, fin and rear wing)
  rateDamp: 1.5, // 1/s: pitch and roll rates decay this fast
  cap: 1.05, // rad (60°): pitch and roll stop here (no full flips)
  bounceSpeed: 4, // m/s into the road: a landing harder than this rebounds ...
  bounce: 0.2, // ... at this share of the speed
  scrape: 0.4, // friction of the floor or a wing tip sliding on the road (the tyres roll)
  landWindow: 0.03, // s: a tyre's hits this close together are one landing for its damage (the
  //                   suspension and tyre spread a slap over about this long)
  travel: 0.08, // m: in a hard landing (faster than 1 m/s), a tyre this close to the road takes
  //               its share too (the suspension's travel), so a near-level landing lands level
  settleGap: 0.02, // m: back on the tyres with each axle this close to the road ...
  settleTilt: 0.05, // ... pitch and roll this close to the road's (rad) ...
  settleSpeed: 1, // ... moving up or down slower than this (m/s) ...
  settleRate: 0.5, // ... and turning slower than this (rad/s)
};

// The sprung body on the ground (#67): heave, pitch and roll over four corners, each a spring
// and a damper (plus an anti-roll bar per axle and a bump stop), with the tyres taking the
// ground's height as it comes (a first-order lag: the tyre's give and the wheel's own mass
// smooth a kerb's edge and its ridges). The spring rates are chosen for the ride
// frequencies in the issue (heave about 5 Hz at the reference mass; pitch and roll 7-8 Hz,
// stiff and well damped, as a ground-effect car must be) and the front anti-roll bar so that
// steady-state lateral load transfer splits front and rear as PARAMS.rollStiffFront says: the
// handling balance stays as it was, and only the transients (and the road's own shape) change.
// Load transfer under braking or acceleration is exact whatever the rates (statics).
export const SUSPENSION = {
  kFront: 200000, // N/m per corner (a wheel rate: motion ratio included)
  kRear: 230000,
  cFront: 8000, // N·s/m per corner
  cRear: 8800,
  travel: 0.075, // m of compression past rest (with downforce) before the bump stops (the plank)
  stopK: 2e6, // N/m: the bump stop
  stopC: 2e4, // N·s/m
  lag: 0.012, // s: the tyre's response to the ground's height
  stopDamage: 2, // m/s into the bump stop that starts to hurt (a hard landing's quarter-car speed scale)
};
{
  // front anti-roll bar: whatever makes the front axle's share of the roll stiffness
  // PARAMS.rollStiffFront. Springs give 2·k·y² per axle; a bar a (N/m, force per difference of
  // the two wheels' compression) 4·a·y².
  const y2 = D_TRACK * D_TRACK;
  const Kf = 2 * SUSPENSION.kFront * y2, Kr = 2 * SUSPENSION.kRear * y2;
  const share = PARAMS.rollStiffFront;
  SUSPENSION.arbFront = Math.max(0, (share * Kr) / (1 - share) - Kf) / (4 * y2);
}

// Downforce and balance depend on ride height (#68). The floor makes AIR.floorShare of the
// downforce, and its share on each axle follows that axle's ride height: it gains as the floor
// nears the road (RIDE.exp, a power law: a few % per mm of the ~35 mm front ride height) up to
// a stall, where the flow chokes and it falls away to nothing; the wings make the rest and
// don't care. The ride height that counts is measured from where the car sits at that speed
// on a flat road (the nominal downforce held by the springs: floorFactor is 1 there), so a
// flat, level road makes exactly the downforce it did before, at every speed, and handling on
// it is unchanged. It differs as the ride height does: compressions and dips (more), crests
// (less), kerbs, braking dive (the front lower and the rear higher: more front, less rear).
export const RIDE = {
  front: 0.035, // m: the front floor's ride height at its flat-road rest at speed
  rear: 0.05, // m: the rear floor's (the rake)
  exp: 0.65, // floor downforce ∝ ride height^-exp
  stall: 0.012, // m: the front floor chokes below this ... (rear: scaled by rear/front)
  max: 1.6, // ... and no axle's floor makes more than this multiple
};
/** The floor's downforce multiple at ride height h (m) against its reference href. */
function floorFactor(h, href) {
  const R = RIDE, stall = R.stall * (href / R.front);
  const g = Math.min(R.max, Math.pow(href / Math.max(h, stall), R.exp));
  return h >= stall ? g : g * Math.max(0, h / stall) ** 2;
}

// Wall hits (wallImpact): impulses at the contact point.
export const WALL = {
  bounce: 0.3, // the contact point comes off the wall at this share of its closing speed; the
  //              centre at least that share of its own (a car pivoting about its hit corner
  //              while its centre still closes would otherwise get no push off and pin)
  friction: 0.46, // the scrub along the wall, per unit of the push off ...
  scrub: 0.02, // ... plus this much (m/s of the car's speed), so a touch still scrapes. Both act at
  //              the centre: slowing the car, not turning it (friction at the hit corner wedges
  //              the nose of a steep hit into the wall)
  damp: 0.5, // share of the car's rotation a hard hit leaves (crumpling, the tyres scrubbing) ...
  dampSpeed: 10, // ... closing at this many m/s or more; a lighter touch leaves more, a brush all
  spin: 0.25, // share of the rigid car's yaw response the hit gets: the wing and nose crumple
  //             and the contact spreads along the wall (a full share spins cars into a
  //             second hit, and pins them, far more often than real ones)
};

// Kerbs as heights under a wheel (on top of the road; see classifyWheels). A painted kerb
// rises to `height` over `rise` from its inside edge, with ridges across it (`ridge` high,
// SURFACES.kerb.bumpWavelength apart along the track). A sausage kerb is SAUSAGE's hump on
// a 2 cm base (as drawn, track.js); a tyre is lifted to the highest part under its tread
// (`tyreHalf` either side of its centre). The ridges' load ripple (SURFACES.bump) stays: the
// tyre's own give smooths what reaches the car.
export const KERB = { height: 0.02, rise: 0.2, ridge: 0.012, base: 0.02, tyreHalf: 0.17 };

// The power unit and gearbox. Engine revs come from the rear wheels through the gear and the
// final drive, and the engine's torque at those revs, times the overall ratio, drives the
// rear axle (up to maxAxleTorque, the engine map's limit in the low gears, and what traction
// control allows).
// Power: a 2014-2025 hybrid V6. The ICE's fuel flow is capped at 100 kg/h from 10,500 rpm and
// at 0.009·rpm + 5.5 kg/h below it, so its power climbs about with the revs to 10,500 and then
// stays flat; the MGU-K adds 120 kW at any revs (FIA rules, as summarised at
// https://en.wikipedia.org/wiki/Formula_One_engines: "(0.009 × rpm) + 5.5 up to 100 kg/h",
// "120 kW"; ICE about 630 kW). Past peakEnd friction wins and the power falls off toward the
// limiter. ICE + MGU-K = 735 kW, the power this car had as a flat figure before.
// Gearbox: 8 speeds, seamless, automatic: up at `upshift` rpm, down as soon as the lower gear
// would be under `downshift` (so the engine stays high in its band), at most one shift per
// shiftTime. An upshift cuts the torque to shiftCut for cutTime (a seamless shift barely
// interrupts the drive: the next gear engages as the last one lets go). Real ratios aren't
// published; these give about 100 / 140 / 175 / 205 / 235 / 265 / 300 / 340 km/h at the
// upshift, and the top speed (about 324 km/h, set by drag) at about 11,800 rpm in 8th, on the
// power plateau. From a standstill the clutch slips: the engine runs between idle and
// `launch` revs with the throttle until 1st gear catches up with it.
export const ENGINE = {
  icePower: 615000, // W from 10,500 rpm (the full fuel flow) to peakEnd
  ersPower: 120000, // W: MGU-K
  peakEnd: 12000, // rpm: the end of the power plateau
  limiterPower: 0.93, // share of the ICE's power left at the limiter
  idle: 5800, // rpm
  launch: 9000, // rpm: the clutch slips at these revs on full throttle from a standstill
  limiter: 13000, // rpm: no drive at all above it
  upshift: 12300, // rpm
  downshift: 11300, // rpm in the lower gear
  ratios: [4.22, 3.01, 2.41, 2.03, 1.77, 1.57, 1.39, 1.23], // gearbox, 1st to 8th
  finalDrive: 4.0,
  shiftTime: 0.04, // s
  cutTime: 0.025, // s
  shiftCut: 0.6, // share of the drive torque during an upshift
};

// Engine temperature (°C, the coolant): it settles at the air plus a rise set by the load, over the cooling the
// airflow and the radiators give (damage.cooling: crushed sidepods cool less): about 105 °C flat out at speed on a
// sound car, hotter slowly, cooler lifting. De-rated and worn from damage.js tDerate / tCritical, only with damage on.
const ENGINE_TEMP = {
  start: 85, // °C after a reset
  ambient: 35,
  rise: 70, // °C above ambient at full load with full cooling
  idleLoad: 0.25, // share of the load at no throttle
  flowIdle: 0.55, // share of the cooling flow standing still; the rest comes with speed ...
  flowSpeed: 60, // ... up to this many m/s
  tau: 60, // s the temperature takes to settle
};

/** Engine power (W) at `rpm`, full throttle (ICE + MGU-K). */
export function enginePower(rpm) {
  const E = ENGINE;
  const fuel = Math.min(1, (0.009 * rpm + 5.5) / 100);
  const over = Math.max(0, (rpm - E.peakEnd) / (E.limiter - E.peakEnd));
  return E.icePower * fuel * (1 - (1 - E.limiterPower) * over * over) + E.ersPower;
}

/** Engine torque (N·m at the crank) at `rpm`, full throttle; nothing past the limiter. */
export function engineTorque(rpm) {
  const cut = clamp((ENGINE.limiter - rpm) / 100, 0, 1); // the limiter, over its last 100 rpm
  return (enginePower(rpm) * cut) / (Math.max(rpm, 1000) * (Math.PI / 30));
}

// Fuel (#70): the car burns what the engine's fuel flow says (ENGINE: 100 kg/h at full throttle
// from 10,500 rpm, less below), and gets lighter and quicker. A race compresses a Grand Prix's
// fuel into its distance, as wear (wearScale) does a set of tyres': it starts with `race` kg and
// burns it at fuelScale times the real rate, so it finishes near `min` (the FIA's sample).
// No refuelling at pit stops. Driving alone the car keeps `ref` kg, unburnt: the load the
// handling (PARAMS.mass) is tuned at. The fuel sits in a cell at the centre of gravity, so it
// adds little yaw inertia.
export const FUEL = {
  ref: 50, // kg
  race: 100, // kg at a race's start (a GP allows 110 kg: https://en.wikipedia.org/wiki/Formula_One_engines; teams start a little under)
  min: 1, // kg: the car never burns below this
  perKm: 0.41, // kg per km an AI car burns racing at the real rate (measured: 0.39 Spa to 0.49 Monaco)
  maxScale: 25, // at most this many times the real rate (a very short race starts lighter)
  inertia: 0.074, // kg·m² of yaw inertia per kg (a cell about 0.5 m long and 0.8 m wide)
};

// Brake temperature (#70): one per axle (two carbon discs and their pads). Braking heats them
// by the work the brakes do (torque × wheel speed); the airflow cools them, faster the faster
// the car goes. Carbon grips poorly cold: below about 200 °C it hardly bites, and it works from
// about 250 °C up to about 1,000 °C (Brembo, in https://www.motogp.com/en/news/2017/03/13/why-do-motogp-bikes-use-carbon-brakes/1020533
// and https://the-race.com/promoted/how-brembo-tailors-brakes-for-all-11-f1-teams). So the brake
// torque is scaled by brakeMu: coldMu at `cold` and below, rising to 1 at `window`, and fading
// past `fade` to fadeMu at `hot`. The full pedal (maxBrakeForce) is more than the tyres can
// take when the brakes are warm, so cool brakes only cost stopping power at high speed (or
// when they are properly cold: the start, a long run on the straights).
export const BRAKES = {
  start: 150, // °C after a reset: warmed on the way to the grid, not yet in the window
  capacity: [4200, 3600], // J/K: front, rear axle
  coolBase: 0.004, // 1/s of the excess over ambient lost standing still ...
  coolSpeed: 0.0009, // ... plus this per m/s of speed (about 13 s to shed two thirds at 300 km/h)
  cold: 50, // °C
  window: 250,
  fade: 1000,
  hot: 1300,
  coldMu: 0.4,
  fadeMu: 0.5,
};

/** Brake friction (share of the warm brakes') at temperature `t` (°C). */
export function brakeMu(t) {
  const B = BRAKES;
  if (t < B.window) {
    const u = clamp((t - B.cold) / (B.window - B.cold), 0, 1);
    return B.coldMu + (1 - B.coldMu) * u * u * (3 - 2 * u);
  }
  if (t <= B.fade) return 1;
  const u = clamp((t - B.fade) / (B.hot - B.fade), 0, 1);
  return 1 - (1 - B.fadeMu) * u * u * (3 - 2 * u);
}

/** Fuel flow at full throttle (kg/s) at `rpm`: the rules' limit (see ENGINE). */
export const fuelFlow = (rpm) => Math.min(100, 0.009 * rpm + 5.5) / 3600;

/** Starting fuel and burn rate for a race of `raceKm`: { startFuel, fuelScale }. */
export function raceFuel(raceKm) {
  const real = FUEL.perKm * Math.max(raceKm, 0.1); // kg the race would burn at the real rate
  const startFuel = Math.min(FUEL.race, FUEL.min + real * FUEL.maxScale);
  return { startFuel, fuelScale: (startFuel - FUEL.min) / real };
}

export class CarPhysics {
  /** track: a TrackPath (centreline, kerbs, wall offsets). */
  constructor(track, pose) {
    this.track = track;
    this.workNorm = tyreWork(track).map((x) => 1 / x); // front, rear axle: see updateTyreState
    this.reset(pose);
  }

  reset(pose) {
    this.trackIndex = -1; // nearest centreline sample (search hint)
    this.reverseArmed = false; // the brake selects reverse only once it has been let go (see step)
    this.trackS = 0; // distance along the lap (m)
    this.lateral = 0; // offset from centreline, + = left
    this.pitDy = 0; // m: the pit lane's eased surface above the road's height at the car's lap distance (#351)
    this.pitIndex = -1; // nearest pit lane sample (search hint)
    this.pitS = 0; // distance along the pit lane (m)
    this.onPitLane = false; // driving in the pit lane (off the track, on the lane)
    this.inPitLane = false; // between the pit speed-limit lines: the limiter is on
    this.onPitLane0 = false; // near the lane last step (use the search hint)
    this.position = { x: pose.x, z: pose.z };
    this.prevPos = { x: pose.x, z: pose.z }; // start of the step, for swept wall collisions
    this.yaw = pose.yaw;
    this.vel = { x: 0, z: 0 };
    this.yawRate = 0;
    this.steerAngle = 0;
    this.speed = 0; // signed forward speed (m/s)
    this.longAccel = 0;
    this.latAccel = 0;
    // rad, + = nose down / left side up. On the ground: the suspension's tilt against the
    // road. In the air: the car's real attitude, measured from the horizon.
    this.pitch = 0;
    this.roll = 0;
    this.heave = 0; // the body's heave (m, + up), without the steady sink under downforce
    this.z = 0; // the sprung body's heave from rest at the reference ride (m, + up) ...
    this.zv = 0; // ... and its speed
    this.groundInit = false; // the wheels' ground lag starts from the ground as it is
    this.air = 0; // m: the car's reference point above the road (0 on the ground)
    this.vy = 0; // m/s: vertical speed, + = up
    this.airborne = false; // from launch() to touchdown
    this.tow = 1; // multiplier on the ground drag: < 1 in another car's slipstream (set from outside each step: applyTow in ai.js)
    this.pitchRate = 0; // rad/s, signs as pitch and roll
    this.rollRate = 0;
    this.contacts = 0; // in the air: GROUND points pressing on the road (0 = clear of it)
    this.launched = false; // launch() since the last step
    this.landHit = null; // the hardest ground hit since leaving the road: { v, pitchRel, rollRel }
    this.firstHit = null; // the first one (the end or side that came down first)
    this.landPush = [0, 0, 0, 0]; // each tyre's push from the road over the last landWindow (N·s)
    this.landDone = [0, 0, 0, 0]; // ... and the share of it its damage has been charged for
    this.height = pose.y ?? 0; // world height of the road under the car
    // the plane the car sits on: through the ground under its four wheels (kerbs included)
    this.gradeF = 0; // slope along the car's heading (+ = uphill)
    this.gradeL = 0; // slope to the car's left (+ = left side higher)
    // the road's own slope under the car (no kerbs): what gravity pulls along
    this.slopeF = 0;
    this.slopeL = 0;
    this.vcurv = 0; // vertical curvature under the car (1/m, + = dip)
    this.vcurvBank = 0; // the banking's share of it (a banked turn presses the car down)
    this.surface = 'asphalt';
    this.gear = 1; // for display: 1..8, or 'R' while reversing
    this.gearIdx = 1; // the gearbox's forward gear, 1..8
    this.revs = ENGINE.idle; // engine speed, rev/min
    this.rpm = ENGINE.idle / ENGINE.limiter; // the same as a share of the limiter (HUD, sound)
    this.shiftTimer = 0; // s until the gearbox can shift again
    this.shiftCutTimer = 0; // s of upshift torque cut left
    this.wallHit = 0; // how hard it last hit a wall (0..1); holds while the car stays touching
    this.wallTouch = false; // touching a wall this step
    this.impact = 0; // hardest hit since the sound last read it (m/s into the wall)
    this.impactSide = 0; // where that hit landed: + = the car's left
    this.scrape = 0; // fastest slide along a wall since the sound last read it (m/s)
    this.throttle = 0; // pedal positions after rate limiting
    this.brake = 0;
    this.downforce = 0;
    this.tc = true; // assists (keyboard input is on/off, so these default on; toggled in Settings)
    this.abs = true; // anti-lock brakes
    this.steerInput = 0;
    this.tcActive = false;
    this.absActive = false;
    this.tcGain = 1;
    this.wheels = WHEELS.map((w) => ({
      ...w,
      omega: 0, // rad/s
      surface: SURFACES.asphalt,
      load: 0,
      kappa: 0,
      alpha: 0,
      slide: 0, // combined slip / peak slip (>1 = sliding)
      peak: 0, // N: the most force the tyre can make (cornering; braking and traction get muLongScale more)
      use: 0, // share of that limit the tyre is using, braking, traction and cornering combined (0..1)
      temp: TYRE.tBlanket,
      dirt: 0,
      wear: 0, // 0 = new tread, 1 = worn out
      wearDist: 0, // what the tread would have worn by distance and sliding alone (see updateTyreState)
      damage: 0, // tyre collision damage (see damage.js)
      susp: 0, // suspension damage at this corner
      toe: 0, // rad of toe from bent suspension
      dist: 0, // rolled distance, drives the kerb-ridge phase
      ground: 0, // world height of the ground under this wheel (road + kerb)
      e: 0, // ... and above the road plane under the car (m)
      eF: 0, // ... as the tyre follows it (lagged), and its speed
      eFv: 0,
      vcurv: 0, // the road's vertical curvature under it (1/m, + = dip)
    }));
    this.compound ??= COMPOUNDS.medium; // a reset keeps the compound, on a fresh set
    this.wearScale ??= 1; // tyre wear rate multiplier (a race sets it from the race distance; see wearRate)
    this.startFuel ??= FUEL.ref; // kg after a reset (a race sets it, and fuelScale, from its distance)
    this.fuelScale ??= 0; // fuel burn rate multiplier: 0 = none (alone)
    this.setFuel(this.startFuel);
    this.engineTemp = ENGINE_TEMP.start; // °C
    this.heatDerate = 1; // power share left from overheating (damage on)
    this.brakeTemp = [BRAKES.start, BRAKES.start]; // °C: front, rear axle
    this.brakeMu = this.brakeTemp.map(brakeMu);
    this.brakeHeat = [0, 0]; // J put in since the last step
    this.damage ??= new CarDamage();
    this.damage.reset(); // a reset is a fresh car
    this.damageOn ??= true; // tools (track-check's autopilot) can turn damage off
  }

  /** Fuel load in kg: the car's mass and yaw inertia follow it. */
  setFuel(kg) {
    const P = PARAMS;
    this.fuel = kg;
    this.mass = P.dryMass + kg;
    this.yawInertia = P.yawInertia + (kg - FUEL.ref) * FUEL.inertia;
  }

  /**
   * Tread fraction a set of `compound` (the one fitted by default) wears per km of clean
   * driving here: the track's tyre life or the compound's own rate, times wearScale. Read
   * fresh every step, so a pit stop onto another compound changes the rate with it.
   */
  wearRate(compound = this.compound) {
    return tyreWearRate(compound, this.track, this.wearScale);
  }

  /** A fresh set of `compound` tyres, warm from the blankets (pit stop). */
  fitTyres(compound) {
    this.compound = compound;
    for (const w of this.wheels) {
      w.temp = TYRE.tBlanket;
      w.dirt = 0;
      w.wear = 0;
      w.wearDist = 0;
    }
    this.damage.repairTyres();
  }

  step(input, dt) {
    const P = PARAMS;
    if (input.tc !== undefined) this.tc = input.tc;

    // --- where the car is, and the surfaces under each wheel (once per step) ---
    const alt = this.height + this.air; // in the air: the car's own height, whatever the road does
    this.locate();
    this.classifyWheels(this.trackIndex);
    this.sampleSlope();
    // in the air the car keeps its own height whatever the road does; but launch() measured
    // air from the road where the car was at the start of the last step, so straight after
    // a launch it stays measured from the road (else an uphill launch starts in the road)
    if (this.airborne && !this.launched) this.air = alt - this.height;
    this.launched = false;
    this.prevPos.x = this.position.x;
    this.prevPos.z = this.position.z;

    // input.hold: up on the jacks in the pit box. The car stays put and the pedals do
    // nothing (the brake would otherwise select reverse at a standstill).
    const yaw0 = this.yaw;
    // input.parked: a retired car, abandoned with the brakes on. It sits still but a hit can
    // shove it, the locked tyres scrubbing it to a stop (the brake doesn't select reverse)
    this.parked = !!input.parked;
    const hold = input.hold && !this.airborne; // the jacks and the brakes hold a car on the ground only
    if (hold) {
      this.holdStill();
      input = { ...input, throttle: 0, brake: 0 };
    }
    // a brake held through a release (off the jacks, the lights going out, a reset) only
    // holds the car on its brakes: reverse needs the pedal let go and pressed again
    if (hold) this.reverseArmed = false;
    else if (!input.brake) this.reverseArmed = true;

    // --- pedals (rate limited); the pit limiter closes the throttle above the limit ---
    const limited = this.inPitLane && this.speed > PIT.speedLimit - 0.3;
    this.throttle = approach(this.throttle, limited ? 0 : input.throttle ?? 0, P.throttleRate * dt);
    this.brake = approach(this.brake, input.brake ?? 0, P.brakeRate * dt);

    // --- steering (speed sensitive, rate limited) ---
    const absV = Math.abs(this.speed);
    const maxSteer = P.steerMaxHigh + (P.steerMaxLow - P.steerMaxHigh) / (1 + (absV / P.steerFadeSpeed) ** 2);
    const steerIn = input.steer ?? 0;
    this.steerInput = steerIn;
    let target = steerIn * maxSteer;
    this.slipAngle = 0;
    if (absV > 3) {
      const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
      const vx = this.vel.x * sn + this.vel.z * cs, vy = this.vel.x * cs - this.vel.z * sn;
      // slide measured at the rear axle (the CoG slips inward naturally in slow
      // corners, which is not a slide); + = rear moving to the left of where it points
      this.slipAngle = Math.atan2(vy - this.yawRate * B_REAR, Math.abs(vx));
      if (this.tc && vx > 3) {
        // steering assist: aim the front wheels at peak-grip slip angle relative
        // to where the front axle is actually travelling, so full lock is the
        // tightest turn the tyres can make (no scrubbing past the peak)
        if (steerIn !== 0) {
          const thetaF = Math.atan2(vy + this.yawRate * A_FRONT, vx);
          const aPk = (this.wheels[0].surface.peakAlpha + this.wheels[1].surface.peakAlpha) / 2;
          target = clamp(Math.abs(steerIn) * thetaF + steerIn * aPk * P.steerSlipTarget, -maxSteer, maxSteer);
        }
        // countersteer: point the front wheels toward where the car is going
        const excess = Math.sign(this.slipAngle) * Math.max(0, Math.abs(this.slipAngle) - P.counterDeadband);
        target = clamp(target + excess * P.counterSteer, -P.steerMaxLow, P.steerMaxLow);
      }
    }
    const rate = !input.steer && !this.tc ? P.steerReturn : P.steerSpeed;
    const ds = target - this.steerAngle;
    this.steerAngle += Math.sign(ds) * Math.min(Math.abs(ds), rate * maxSteer * dt * 2.5);

    // --- dynamics ---
    const n = P.substeps;
    const h = dt / n;
    this.dmgAero = this.damage.aero;
    if (this.damageOn) this.damage.step(dt); // a punctured tyre leaks, a damaged one may start to
    this.updateEngineTemp(dt);
    this.tcActive = false;
    this.absActive = false;
    for (let k = 0; k < n; k++) {
      if (this.airborne) this.substepAir(h);
      else this.substep(h);
    }

    this.collideWalls(yaw0);
    this.updateTyreState(dt);
    this.updateBrakes(dt);
    if (this.fuelScale > 0 && this.throttle > 0 && this.fuel > FUEL.min) {
      this.setFuel(Math.max(FUEL.min, this.fuel - this.throttle * fuelFlow(this.revs) * this.fuelScale * dt));
    }

    // --- derived values for HUD / visuals ---
    const f = { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
    this.speed = this.vel.x * f.x + this.vel.z * f.z;
    // on the ground pitch, roll and heave are the sprung body's own (substep); the heave drawn
    // leaves out the steady sink under downforce (the car is drawn at its ride height)
    const sink = this.downforce / (2 * (SUSPENSION.kFront + SUSPENSION.kRear));
    this.heave = this.airborne ? 0 : clamp(this.z + sink, -0.06, 0.06);
    // parked, or held on the brakes, and all but stopped: static friction holds it, even on
    // a steep slope
    const onBrakes = this.parked || (!this.reverseArmed && this.brake > 0 && this.throttle === 0);
    if (onBrakes && !this.airborne && Math.hypot(this.vel.x, this.vel.z) < 0.3 && Math.abs(this.yawRate) < 0.15) {
      this.vel.x = this.vel.z = 0;
      this.yawRate = 0;
      this.speed = 0;
      if (this.still) {
        // it didn't move last step either: undo the slope's nudge within this one
        this.position.x = this.prevPos.x;
        this.position.z = this.prevPos.z;
        this.yaw = yaw0;
      }
      this.still = true;
    } else this.still = false;
    if (hold) {
      this.holdStill();
      this.position.x = this.prevPos.x;
      this.position.z = this.prevPos.z;
      this.yaw = yaw0;
    }
    this.updateGearbox(dt);
  }

  /** Stop all motion (car held stationary, e.g. on the jacks during a pit stop). */
  holdStill() {
    this.vel.x = this.vel.z = 0;
    this.yawRate = 0;
    this.speed = 0;
    this.throttle = this.brake = 0;
    for (const w of this.wheels) w.omega = 0;
  }

  /**
   * Leave the ground: vy (m/s, + up), pitchRate and rollRate (rad/s, + = nose down, left side
   * up). The single way a car takes off. While already in the air, adds to the current speed
   * and rates. In the air pitch and roll are measured from the horizon, so they take in the
   * road's slope here and the car's attitude doesn't jump.
   */
  launch({ vy = 0, pitchRate = 0, rollRate = 0 } = {}) {
    this.vy += vy;
    this.pitchRate += pitchRate;
    this.rollRate += rollRate;
    if (this.airborne) return;
    this.airborne = true;
    this.vy = vy;
    this.pitchRate = pitchRate;
    this.rollRate = rollRate;
    this.z = this.zv = 0;
    // it leaves with its tyres on the road (the suspension's tilt dips one end a little)
    const sp = Math.sin(this.pitch), sr = Math.sin(this.roll);
    let air = 0;
    for (const g of GROUND) if (g.wheel !== null) air = Math.max(air, -(g.h - sp * g.x + sr * g.y + this.below(g)));
    this.air = air + 1e-6;
    this.contacts = 0;
    this.landHit = this.firstHit = null;
    this.landPush.fill(0);
    this.landDone.fill(0);
    this.launched = true;
    this.pitch -= Math.atan(this.gradeF);
    this.roll += Math.atan(this.gradeL);
    this.still = false;
    // a kick that turns one end or side into the road: the road pushes back at once, and it
    // pivots about the tyres there (no hit: they were on the road already)
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    this.groundContact(PARAMS.substeps / 120, this.vel.x * sin + this.vel.z * cos, sin, cos, true);
  }

  /**
   * Back on the tyres after a flight (the landing's hits, damage and rebound happen as the car
   * comes down: groundContact). vyImpact: the hardest hit's speed into the road (m/s);
   * pitchRel, rollRel: the car's attitude against the road at that hit.
   */
  onLand(vyImpact, pitchRel, rollRel) {
    // the springs take over from where the tyres are: the body is as the four wheels' ground
    // sets it (heave, pitch and roll against the road plane, a least-squares fit through the
    // four residuals), at rest, as the landing's impulses have taken the motion. So the
    // springs start as they would be on the ground (the road's flat there or not), with no jump
    // in attitude and no load swing from the handoff
    {
      const W = this.wheels;
      let sx = 0, sxx = 0, se = 0, sxe = 0, syy = 0, sye = 0;
      for (const w of W) {
        sx += w.x; sxx += w.x * w.x; se += w.e; sxe += w.x * w.e;
        syy += w.y * w.y; sye += w.y * w.e;
      }
      const slope = (4 * sxe - sx * se) / (4 * sxx - sx * sx);
      this.pitch = clamp(-slope, -0.1, 0.1);
      this.z = clamp((se - slope * sx) / 4, -0.1, 0.1);
      this.roll = clamp(sye / syy, -0.1, 0.1);
    }
    this.zv = 0;
    this.groundInit = false;
    this.airborne = false;
    this.air = 0;
    this.vy = 0;
    this.pitchRate = 0;
    this.rollRate = 0;
  }

  /**
   * In the air: the car's GROUND points against the road (see AIR). Each point that is in the
   * road and moving into it gets an impulse up, with the car's mass and pitch and roll inertia
   * (a few passes, so several points share a flat landing); a hard landing rebounds a little,
   * and a floor or wing tip sliding on the road scrapes speed off. Each hit damages what it
   * landed on, and hands the car back to the tyres once it has settled on them. quiet: only
   * the pushes (at a launch: no hits, no damage, no settling).
   */
  groundContact(h, vx, sin, cos, quiet = false) {
    const P = PARAMS, A = AIR, m = this.mass;
    // the attitude against the road, and how fast the road under the car rises or falls
    const pRel = this.pitch + Math.atan(this.gradeF), rRel = this.roll - Math.atan(this.gradeL);
    const sp = Math.sin(pRel), sr = Math.sin(rRel), cp = Math.cos(this.pitch), cr = Math.cos(this.roll);
    const vRoad = vx * this.gradeF + (this.vel.x * cos - this.vel.z * sin) * this.gradeL;
    // the road under a point: the plane through the ground under the wheels, and how far the
    // road under the point drops below it (below())
    const height = (g) => this.air + g.h - sp * g.x + sr * g.y + this.below(g);
    const speed = (g) => this.vy - cp * this.pitchRate * g.x + cr * this.rollRate * g.y - vRoad; // + = up
    const touching = (this.touching ??= []);
    touching.length = 0;
    for (const g of GROUND) {
      if (boxGone(this, g.def)) continue;
      const depth = -height(g);
      const vin = -speed(g); // into the road
      // at a launch the tyres are all on the road (pitch and roll are only the suspension's tilt)
      const reach = quiet && g.wheel !== null ? A.travel : 0;
      if (depth >= -reach && vin > 0) touching.push({ g, depth: Math.max(0, depth), vin, J: 0 });
    }
    // a hard landing: the tyres not quite down yet take their share through the suspension
    if (touching.length) {
      for (const g of GROUND) {
        if (g.wheel === null || touching.some((c) => c.g === g)) continue;
        const vin = -speed(g);
        if (vin > 1 && height(g) < A.travel) touching.push({ g, depth: 0, vin, J: 0 });
      }
    }
    this.contacts = touching.length;
    for (const w of this.wheels) w.load = 0;
    if (!quiet) {
      // each tyre's push over the last landWindow, and what its damage has covered, fading
      const fade = Math.exp(-h / A.landWindow);
      for (let c = 0; c < 4; c++) {
        this.landPush[c] *= fade;
        this.landDone[c] *= fade;
      }
    }
    if (!touching.length) return;

    // impulses: each point stops going into the road (or rebounds, if it hit hard)
    // (sequential impulses: each point's total push may be taken back by later passes, as
    // long as it stays a push, so several points share it instead of one overshooting)
    // (alternating the order each pass, so no point takes more for coming first)
    for (let pass = 0; pass < 8; pass++) {
      for (let k = 0; k < touching.length; k++) {
        const c = touching[pass % 2 ? touching.length - 1 - k : k];
        const g = c.g;
        const target = c.vin > A.bounceSpeed ? A.bounce * c.vin : 0;
        const ax = g.x * cp, ay = g.y * cr;
        const total = Math.max(0, c.J + (target - speed(g)) / (1 / m + (ax * ax) / P.pitchInertia + (ay * ay) / P.rollInertia));
        const J = total - c.J;
        if (J === 0) continue;
        this.vy += J / m;
        this.pitchRate -= (J * ax) / P.pitchInertia; // pushed up ahead of the CoG: nose up (−)
        this.rollRate += (J * ay) / P.rollInertia; // pushed up on the left: left up (+)
        c.J = total;
      }
    }
    if (quiet) return;
    // out of the road, and what each point felt
    let lift = 0, worst = null;
    const tilt = Math.max(Math.abs(pRel), Math.abs(rRel));
    for (const c of touching) {
      const g = c.g;
      lift = Math.max(lift, c.depth);
      if (g.wheel !== null) this.wheels[g.wheel].load = c.J / h;
      else {
        // the floor or a wing tip scraping along the road
        const v = Math.hypot(this.vel.x, this.vel.z);
        if (v > 0) {
          const dv = Math.min(v, (A.scrape * c.J) / m);
          this.vel.x -= (this.vel.x / v) * dv;
          this.vel.z -= (this.vel.z / v) * dv;
        }
      }
      // a tyre: how hard its suspension was hit, the push it took as the speed of a quarter of
      // the car landing on it (a flat landing: the speed it came down at; a nose slapping down
      // as the car pivots on its rear wheels: less than the nose's own speed, since only the
      // car's turn about the rear wheels is stopped), less the rebound's share. The tail or
      // a wing tip breaks from the speed it hits the road at.
      if (g.wheel !== null) this.landPush[g.wheel] += c.J / (c.vin > A.bounceSpeed ? 1 + A.bounce : 1);
      else if (this.damageOn) { probe.cause = 'landing'; this.damage.landing(g, c.vin, tilt); }
      if (!worst || c.vin > worst.vin) worst = c;
    }
    // each tyre's hit: its push over the window (the anti-roll bars share it with the other
    // tyre on its axle), as the speed of a quarter of the car; damage for what it adds to the
    // part already charged for (in steps big enough to count)
    if (this.damageOn) {
      const push = this.landPush, done = this.landDone, q = m / 4;
      for (let c = 0; c < 4; c++) {
        const hit = ((1 - DAMAGE.landShare) * push[c] + DAMAGE.landShare * push[c ^ 1]) / q;
        if (hit - done[c] / q < 0.15) continue;
        probe.cause = 'landing';
        this.damage.landing(GROUND[c], hit, tilt, done[c] / q);
        done[c] = hit * q;
      }
    }
    this.air += lift;
    if (worst.vin > (this.landHit?.v ?? 0)) this.landHit = { v: worst.vin, pitchRel: pRel, rollRel: rRel };
    this.firstHit ??= { v: worst.vin, pitchRel: pRel, rollRel: rRel };
    if (worst.vin > this.impact) {
      // for the sound: the hit, and on which side (level: both)
      this.impact = worst.vin;
      this.impactSide = Math.abs(rRel) < A.settleTilt ? 0 : Math.sign(worst.g.y);
    }

    // settled on the tyres: both axles on the road, about flat against it, and still
    const near = (c) => height(GROUND[c]) < A.settleGap;
    if ((near(0) || near(1)) && (near(2) || near(3)) && Math.abs(pRel) < A.settleTilt && Math.abs(rRel) < A.settleTilt
      && Math.abs(this.vy - vRoad) < A.settleSpeed
      && Math.abs(this.pitchRate) < A.settleRate && Math.abs(this.rollRate) < A.settleRate) {
      const hit = this.landHit ?? { v: 0, pitchRel: pRel, rollRel: rRel };
      this.onLand(hit.v, hit.pitchRel, hit.rollRel);
    }
  }

  /**
   * How far the road under GROUND point g lies below the plane the car sits on (m; − = above
   * it). A wheel: the ground under it (sampled each step). Elsewhere (the diffuser's tail, the
   * front wing's feet): the road's curve through the two axles, falling away beyond them over
   * a crest (vcurv < 0) and rising in a dip.
   */
  below(g) {
    if (g.wheel !== null) {
      const w = this.wheels[g.wheel];
      return this.height + this.gradeF * w.x + this.gradeL * w.y - w.ground;
    }
    const xf = this.wheels[0].x, xr = this.wheels[2].x;
    return -0.5 * this.vcurv * (g.x - xf) * (g.x - xr);
  }

  /** A sub-step in the air: ballistic, with drag and aero, and no tyre forces. */
  substepAir(h) {
    const P = PARAMS, A = AIR;
    const m = this.mass;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const vx = this.vel.x * sin + this.vel.z * cos;
    const qd = 0.5 * RHO * vx * vx;
    const da = this.dmgAero;
    // angle of attack: how far the nose is up from the flight path
    const gamma = Math.atan2(this.vy, Math.max(Math.abs(vx), 1));
    const aoa = -this.pitch - gamma;
    const ge = 1 / (1 + (Math.max(0, this.air) / A.groundEffect) ** 2);
    const shape = clamp(1 - aoa / A.liftAngle, -A.maxLift, 1); // 1 = full downforce, < 0 = lift
    const downforce = qd * P.ClA * da.floor * (1 - A.floorShare + A.floorShare * ge) * shape;
    this.downforce = downforce;
    // drag opposes the motion (a car yawing in the air no longer points where it goes)
    const v = Math.hypot(this.vel.x, this.vel.z);
    const k = (0.5 * RHO * v * P.CdA * da.drag) / m; // drag / (m v)
    const ex = -k * v * Math.sign(vx); // felt along the car, for the load transfer on landing

    // straight on, slowing with drag. The yaw rate carries on, but at speed the airflow turns
    // the heading towards the direction of travel (sideslip: + = moving to the car's left)
    this.vel.x -= k * this.vel.x * h;
    this.vel.z -= k * this.vel.z * h;
    const slip = Math.atan2(this.vel.x * cos - this.vel.z * sin, this.vel.x * sin + this.vel.z * cos);
    this.yawRate += (A.yawStiff * 0.5 * RHO * v * v * slip - A.yawDamp * v * this.yawRate) * h;
    this.yaw += this.yawRate * h;
    this.position.x += this.vel.x * h;
    this.position.z += this.vel.z * h;
    this.vy += (-G - downforce / m) * h;
    this.air += this.vy * h;

    // pitch and roll: slow damping, and the airflow turning the nose to the flight path
    this.pitchRate += (A.pitchStiff * qd * aoa - A.rateDamp * this.pitchRate) * h;
    this.rollRate -= A.rateDamp * this.rollRate * h;
    this.pitch += this.pitchRate * h;
    this.roll += this.rollRate * h;
    if (Math.abs(this.pitch) >= A.cap) {
      this.pitch = Math.sign(this.pitch) * A.cap;
      if (this.pitchRate * this.pitch > 0) this.pitchRate = 0;
    }
    if (Math.abs(this.roll) >= A.cap) {
      this.roll = Math.sign(this.roll) * A.cap;
      if (this.rollRate * this.roll > 0) this.rollRate = 0;
    }

    // the wheels spin freely and carry no load
    for (const w of this.wheels) {
      w.load = 0;
      w.fy = 0;
      w.slide = 0;
      w.use = 0;
      w.slipPower = 0;
      w.rollSpeed = 0;
    }
    const ks = 1 - Math.exp(-h / 0.04);
    this.longAccel += (ex - this.longAccel) * ks;
    this.latAccel += (0 - this.latAccel) * ks;

    this.groundContact(h, vx, sin, cos);
  }

  substep(h) {
    const P = PARAMS;
    const m = this.mass;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // car frame: f = forward, l = left
    const vx = this.vel.x * sin + this.vel.z * cos;
    const vy = this.vel.x * cos - this.vel.z * sin;
    const r = this.yawRate;

    // aerodynamics
    let aeroLoss = 0;
    for (const w of this.wheels) aeroLoss += w.surface.aeroLoss / 4;
    const qd = 0.5 * RHO * vx * vx;
    // damage: the floor scales all downforce, the rear wing the rear's, and each front
    // wing half its side's front downforce
    const dmg = this.damage;
    const da = this.dmgAero;
    const downforce = qd * P.ClA * (1 - aeroLoss) * da.floor;
    const lossL = dmg.wingLoss(0) * DAMAGE.wingAeroShare, lossR = dmg.wingLoss(1) * DAMAGE.wingAeroShare;
    // each axle's floor against its ride height: the nominal downforce held by the springs is
    // the ride height's reference (the one this speed has on a flat road), and the body's heave
    // and pitch move it
    const Wh = this.wheels, SUR = SUSPENSION, RD = RIDE;
    const nomF = (qd * P.ClA * P.aeroBalance) / 2, nomR = (qd * P.ClA * (1 - P.aeroBalance)) / 2; // per wheel
    // the body corner above the road plane (the heave and pitch, the left and right averaging
    // the roll out): a kerb under a wheel lifts that side of the body, it doesn't lower the floor
    const rhF = RD.front + nomF / SUR.kFront + this.z - this.pitch * A_FRONT;
    const rhR = RD.rear + nomR / SUR.kRear + this.z + this.pitch * B_REAR;
    const fs = AIR.floorShare;
    const kF = 1 - fs + fs * floorFactor(rhF, RD.front), kR = 1 - fs + fs * floorFactor(rhR, RD.rear);
    this.rideF = rhF;
    this.rideR = rhR;
    const aeroF = (downforce * P.aeroBalance * kF) / 2;
    const aeroFL = aeroF * (1 - lossL), aeroFR = aeroF * (1 - lossR);
    const aeroR = downforce * (1 - P.aeroBalance) * da.rear * kR;
    const drag = qd * P.CdA * da.drag * this.tow * Math.sign(vx); // (tow: the slipstream, set by Race.stepAI, see applyTow)
    this.downforce = aeroR + aeroFL + aeroFR;

    // vertical loads: the springs' and dampers' forces (SUSPENSION). Each corner's compression
    // is the ground under its wheel (lagged: the tyre's give) against the body's corner, from
    // the body's heave, pitch and roll; the static weight on it (less on a slope) is the
    // preload, and the load transfer comes out of the body's motion, with its real timing.
    const W = this.wheels, SU = SUSPENSION;
    const cosSlope = 1 / Math.sqrt(1 + this.slopeF * this.slopeF + this.slopeL * this.slopeL);
    const mg = m * G * cosSlope;
    const v2 = vx * vx + vy * vy;
    const kLag = this.groundInit ? 1 - Math.exp(-h / SU.lag) : 1;
    const F = (this.cornerF ??= [0, 0, 0, 0]);
    const aeroW = [aeroFL, aeroFR, aeroR / 2, aeroR / 2]; // the downforce on the body at each wheel
    const th = this.pitch, ph = this.roll, thv = this.pitchRate, phv = this.rollRate;
    for (let i = 0; i < 4; i++) {
      const w = W[i];
      const d = (w.e - w.eF) * kLag;
      w.eFv = this.groundInit ? d / h : 0; // the ground's speed under the tyre
      w.eF += d;
      // compression: the ground up (or the body corner down) squeezes the spring
      w.c = w.eF - (this.z - th * w.x + ph * w.y) - (w.off ? DAMAGE.wheelOffDrop : 0); // no wheel: the corner sits lower
      w.cv = w.eFv - (this.zv - thv * w.x + phv * w.y);
      const k = w.front ? SU.kFront : SU.kRear, cc = w.front ? SU.cFront : SU.cRear;
      let f = (w.front ? B_REAR : A_FRONT) / L / 2 * mg + k * w.c + cc * w.cv;
      if (w.c > SU.travel) {
        f += SU.stopK * (w.c - SU.travel) + SU.stopC * Math.max(0, w.cv);
        if (!w.stopped && w.cv > SU.stopDamage && this.damageOn) { probe.cause = 'landing'; this.damage.landing(GROUND[i], w.cv, 0); }
        w.stopped = true;
      } else w.stopped = false;
      F[i] = f;
    }
    this.groundInit = true;
    // the anti-roll bars: a force in proportion to the difference of the two wheels' compression
    for (let a = 0; a < 4; a += 2) {
      const bar = (a === 0 ? SU.arbFront : 0) * (W[a].c - W[a + 1].c);
      F[a] += bar;
      F[a + 1] -= bar;
    }
    for (let i = 0; i < 4; i++) F[i] = Math.max(0, F[i]);
    const loads = F;

    // per-wheel load and grip; also what each tyre can take longitudinally,
    // given the cornering force it is already making (friction ellipse)
    for (let i = 0; i < 4; i++) {
      const w = W[i];
      const S = w.surface;
      let fz = Math.max(0, loads[i]);
      if (S.bump) fz *= 1 + S.bump * Math.sin((w.dist / S.bumpWavelength) * Math.PI * 2) * Math.min(Math.abs(vx) / 8, 1);
      w.load = fz;
      const c = this.compound;
      w.damage = dmg.tyre[i];
      w.flat = dmg.flat(i); // a puncture: grip down and drag up as the air goes
      w.spot = dmg.spot[i];
      w.off = dmg.wheelOff[i]; // torn off: no tyre, the hub scraping
      w.susp = dmg.suspension[i];
      w.toe = Math.sign(w.y) * DAMAGE.suspToe * w.susp; // bent arm: the wheel toes out
      w.grip = c.grip * tempGrip(w.temp, c.tOpt) * (1 - TYRE.dirtGripLoss * w.dirt) * wearGrip(w.wear)
        * (1 - DAMAGE.tyreGripLoss * w.damage) * (1 - DAMAGE.flatGripLoss * w.flat) * (1 - DAMAGE.spotGripLoss * w.spot)
        * (1 - DAMAGE.suspGripLoss * w.susp) * (w.front ? 1 : P.rearGrip) * (w.off ? 0 : 1);
      const peak = peakForce(S, fz) * w.grip;
      w.peak = peak;
      const used = peak > 0 ? Math.min(1, Math.abs(w.fy || 0) / peak) : 1;
      w.capX = peak * TYRE.muLongScale * Math.sqrt(Math.max(0.1, 1 - used * used));
    }

    // drive torque (rear axle). Traction control caps it at what the rear tyres
    // can transmit and trims it further if they still spin up.
    const wRear = (W[2].omega + W[3].omega) / 2;
    let axleTorque = 0;
    let brakeForce = P.maxBrakeForce * this.brake;
    if (this.throttle > 0) {
      if (vx >= -0.5) {
        const E = ENGINE;
        const ratio = E.ratios[this.gearIdx - 1] * E.finalDrive;
        // revs from the rear wheels; below the clutch's slip revs the clutch slips
        const revs = Math.max((wRear * ratio * 30) / Math.PI, E.idle + (E.launch - E.idle) * this.throttle);
        const pw = da.power * this.heatDerate; // engine / gearbox damage, overheating from crushed sidepods (radiators)
        const cut = this.shiftCutTimer > 0 ? E.shiftCut : 1;
        axleTorque = this.throttle * pw * cut * Math.min(P.maxAxleTorque, engineTorque(revs) * ratio * P.drivetrainEff);
        if (this.tc) axleTorque = Math.min(axleTorque, (W[2].capX + W[3].capX) * D.rearRadius) * this.tcGain;
      } else brakeForce = Math.max(brakeForce, P.maxBrakeForce * 0.5 * this.throttle); // throttle while rolling back = brake
    } else if (wRear > 1) axleTorque = -P.engineBrake;
    if (this.brake > 0 && vx <= 0.5 && this.throttle === 0 && !this.parked && this.reverseArmed) {
      brakeForce = 0; // stopped: the brake key selects reverse
      if (vx > -P.reverseMax) axleTorque = -P.reverseTorque * this.brake;
    }
    const lsd = P.lsdLock * (W[2].omega - W[3].omega);

    // gravity along the road's slope (its sine: the slope's tangent overstated it, by 1.5% at 17%)
    let FX = -drag - m * G * this.slopeF * cosSlope, FY = -m * G * this.slopeL * cosSlope, MZ = 0;
    let spin = 0;
    for (let i = 0; i < 4; i++) {
      const w = W[i];
      const S = w.surface;
      const fz = w.load, grip = w.grip;

      // contact-patch velocity in the wheel frame
      const delta = (w.front ? this.steerAngle : 0) + w.toe;
      const cd = Math.cos(delta), sd = Math.sin(delta);
      const cvx = vx - r * w.y, cvy = vy + r * w.x;
      const wvx = cvx * cd + cvy * sd;
      const wvy = -cvx * sd + cvy * cd;
      const den = Math.max(Math.abs(wvx), P.lowSpeed);
      const tanA = wvy / den;

      // wheel torques
      let tDrive = 0;
      if (!w.front) tDrive = axleTorque / 2 + (i === 2 ? -lsd : lsd);
      const brakeShare = w.front ? P.brakeBias : 1 - P.brakeBias;
      const axle = w.front ? 0 : 1;
      let tBrake = (brakeForce * brakeShare * w.r * this.brakeMu[axle]) / 2;
      // anti-lock brakes: cap pressure at what this tyre can take,
      // keeping some grip in reserve for cornering while the driver steers
      if (this.abs && tBrake > 0) {
        const reserve = Math.abs(this.steerInput) * (w.front ? P.brakeSteerReserveFront : P.brakeSteerReserveRear);
        const aeroShare = w.load > 1 ? Math.min(1, Math.max(0, aeroW[i] / w.load)) : 0; // the share of this wheel's load that is downforce
        const cap = w.capX * TYRE.brakeGripScale * (1 - TYRE.brakeAeroLoss * aeroShare) * w.r * (1 - reserve); // braking has less grip than traction
        if (tBrake > cap) {
          tBrake = cap;
          this.absActive = true;
        }
      }
      const I = w.front ? P.wheelInertiaFront : P.wheelInertiaRear;

      // semi-implicit wheel spin: linearise Fx(ω) about the current ω
      const kap0 = (w.omega * w.r - wvx) / den;
      // a wheel locked under braking at speed wears a flat spot into the tread
      if (kap0 < -0.85 && wvx > 20 && fz > 500 && this.damageOn && !w.off) dmg.spot[i] = Math.min(DAMAGE.spotMax, dmg.spot[i] + DAMAGE.spotRate * h);
      const f0 = tyreForce(S, kap0, tanA, fz, grip).fx;
      const eps = 1e-3;
      const f1 = tyreForce(S, kap0 + eps, tanA, fz, grip).fx;
      const dFdOmega = Math.max(0, (f1 - f0) / eps) * (w.r / den);
      const crr = rollingCoef(S, wvx) + DAMAGE.tyreCrr * w.damage + DAMAGE.suspCrr * w.susp + DAMAGE.flatCrr * w.flat + (w.off ? DAMAGE.wheelOffCrr : 0);
      const rollT = crr * fz * w.r * Math.tanh(w.omega * w.r / 0.5);
      const Ieff = I + h * w.r * w.r * dFdOmega;
      let om = w.omega + (h * (tDrive - f0 * w.r - rollT)) / Ieff;
      // brakes oppose rotation but cannot reverse it within a step
      const dB = (tBrake * h) / Ieff;
      if (Math.abs(om) <= dB) om = 0;
      else om -= Math.sign(om) * dB;
      // with ABS the wheels never lock: braking can't slow a wheel past peak-grip slip
      if (this.abs && tBrake > 0 && wvx > 0.5) {
        const minOmega = (wvx * (1 - S.peakKappa)) / w.r;
        if (om < minOmega) {
          om = Math.min(minOmega, w.omega + (h * (tDrive - f0 * w.r - rollT)) / Ieff);
          this.absActive = true;
        }
      }
      this.brakeHeat[axle] += tBrake * 0.5 * (Math.abs(w.omega) + Math.abs(om)) * h; // the brakes' work
      w.omega = om;

      // final tyre forces at the new wheel speed
      const kappa = (om * w.r - wvx) / den;
      const tf = tyreForce(S, kappa, tanA, fz, grip);
      w.kappa = kappa;
      w.alpha = Math.atan(tanA);
      w.slide = tf.slide;
      w.fy = tf.fy;
      w.slipPower = Math.abs(tf.fx * (om * w.r - wvx)) + Math.abs(tf.fy * wvy);
      // on the friction ellipse: the longitudinal axis is muLongScale longer
      w.use = w.peak > 0 ? Math.min(1, Math.hypot(tf.fx / TYRE.muLongScale, tf.fy) / w.peak) : 0;
      w.rollSpeed = Math.abs(wvx);

      // traction control cuts torque on wheelspin
      if (!w.front && kappa > 0 && tf.slide > 1.1) spin = Math.max(spin, tf.slide);

      // rolling resistance acts along the wheel against its motion
      const fRoll = -crr * fz * Math.tanh(wvx / 0.5);
      const fxw = tf.fx + fRoll, fyw = tf.fy;
      const fxc = fxw * cd - fyw * sd;
      const fyc = fxw * sd + fyw * cd;
      FX += fxc;
      FY += fyc;
      MZ += w.x * fyc - w.y * fxc;
    }
    const slipOver = Math.abs(this.slipAngle || 0) / P.slipCut;
    if (this.tc && slipOver > 1 && this.throttle > 0) spin = Math.max(spin, 1 + (slipOver - 1) * 2);
    if (this.tc && spin > 0 && this.throttle > 0) {
      this.tcGain = Math.max(0.1, this.tcGain - h * 12 * (spin - 1));
      this.tcActive = true;
    } else this.tcGain = Math.min(1, this.tcGain + h * 3);

    // integrate the chassis
    const ex = FX / m, ey = FY / m;
    this.vel.x += (sin * ex + cos * ey) * h;
    this.vel.z += (cos * ex - sin * ey) * h;
    this.yawRate += (MZ / this.yawInertia) * h;
    this.yaw += this.yawRate * h;
    this.position.x += this.vel.x * h;
    this.position.z += this.vel.z * h;
    for (const w of W) w.dist += w.rollSpeed * h;

    // accelerations felt by the chassis (load transfer next step); the
    // suspension smooths them a little
    const ks = 1 - Math.exp(-h / 0.04);
    this.longAccel += (ex - this.longAccel) * ks;
    this.latAccel += (ey - this.latAccel) * ks;

    // the sprung body: heave, pitch and roll from the springs' forces, the downforce on it, the
    // road's curvature under each axle (a dip presses the car down, a crest lets it rise: the
    // pull of the curve's frame, v²κ of each axle's share of the weight), and the
    // accelerations of the chassis at the height of the centre of gravity
    {
      let fz = 0, mPitch = 0, mRoll = 0;
      for (let i = 0; i < 4; i++) {
        const w = W[i], net = F[i] - aeroW[i];
        fz += net;
        mPitch += -net * w.x; // + = nose down
        mRoll += net * w.y; // + = left up
      }
      const kF = (W[0].vcurv + W[1].vcurv) / 2 + this.vcurvBank, kR = (W[2].vcurv + W[3].vcurv) / 2 + this.vcurvBank;
      const fcF = ((m * B_REAR) / L) * v2 * kF, fcR = ((m * A_FRONT) / L) * v2 * kR;
      fz -= mg + fcF + fcR;
      mPitch += fcF * A_FRONT - fcR * B_REAR - m * ex * P.cgHeight;
      mRoll += m * ey * P.cgHeight;
      this.zv = clamp(this.zv + (fz / m) * h, -8, 8);
      this.z = clamp(this.z + this.zv * h, -0.25, 0.25);
      this.pitchRate = clamp(this.pitchRate + (mPitch / P.pitchInertia) * h, -8, 8);
      this.pitch = clamp(this.pitch + this.pitchRate * h, -0.15, 0.15);
      this.rollRate = clamp(this.rollRate + (mRoll / P.rollInertia) * h, -8, 8);
      this.roll = clamp(this.roll + this.rollRate * h, -0.15, 0.15);
    }
  }

  /**
   * Position along the lap. In the pit lane the lap distance comes from the lane's own
   * mapping, since the nearest bit of track can be a different part of the circuit.
   */
  locate() {
    const T = this.track, pit = T.pit;
    const { x, z } = this.position;
    let q = T.query(x, z, this.trackIndex);
    this.onPitLane = this.inPitLane = false;
    this.pitDy = 0;
    if (pit) {
      const pq = pit.query(x, z, this.onPitLane0 ? this.pitIndex : -1);
      this.pitIndex = pq.j;
      this.pitS = pq.s;
      const across = pq.lateral * pit.outer; // + towards the garages
      const nearLane = pq.j > 0 && pq.j < pit.N - 1 && across >= -PIT.hw - 1 && across <= pit.outerHw(pq.j) + 1;
      if (nearLane && Math.abs(q.lateral) > T.hwI[q.i] + KERB_WIDTH) {
        this.onPitLane = true;
        const s = pit.lapS(pq.s);
        const i = T.wrap(Math.round(s / T.ds));
        q = { i, s, lateral: (x - T.px[i]) * T.leftX(i) + (z - T.pz[i]) * T.leftZ(i) };
        // the lane's surface is eased where the track beside it jumps in height (#351): ride on that
        this.pitDy = pit.py[pq.j] - T.heightAt(s, q.lateral);
      }
      this.inPitLane = this.onPitLane && pq.s >= pit.limitStart && pq.s <= pit.limitEnd;
      this.onPitLane0 = nearLane;
    }
    this.trackIndex = q.i;
    this.trackS = q.s;
    this.lateral = q.lateral;
  }

  /**
   * The road's slope under the car (along the track and across any banking: what gravity
   * pulls along), and the plane the car sits on: the plane through the road under its four
   * wheels (classifyWheels); the ground under each wheel (kerbs on top) against that plane.
   */
  sampleSlope() {
    const T = this.track;
    const s = this.trackS;
    const grade = T.gradeAt(s), bank = T.bankAt(s, this.lateral);
    const i = this.trackIndex;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // the slope: along the track tangent, plus the banking across it; onto the car's axes
    const gx = grade * T.tx[i] + bank * T.leftX(i), gz = grade * T.tz[i] + bank * T.leftZ(i);
    this.slopeF = sin * gx + cos * gz;
    this.slopeL = cos * gx - sin * gz;
    // a banked turn presses the car into the road: v² k sin(bank) of extra load, like a dip
    // (the down-slope pull of slopeL supplies the rest of what makes banking fast)
    const k = T.curvature[i];
    this.vcurvBank = (-Math.sign(bank * k) * Math.abs(bank * k)) / Math.hypot(1, bank);
    this.vcurv = T.vcurvAt(s) + this.vcurvBank;
    // the car sits on the road's own plane under its wheels (a least-squares fit through the
    // road's height under each of the four: x forward, y left, from the CoG), so a change of
    // grade or banking within the wheelbase pitches or rolls it rigidly; what lies on top of
    // the road under each wheel (a kerb, a sausage kerb) and the little the four don't
    // share goes through the springs
    const W = this.wheels;
    let sx = 0, sxx = 0, sz = 0, sxz = 0, syy = 0, syz = 0;
    for (const w of W) {
      sx += w.x; sxx += w.x * w.x; sz += w.road; sxz += w.x * w.road;
      syy += w.y * w.y; syz += w.y * w.road;
    }
    this.gradeF = (4 * sxz - sx * sz) / (4 * sxx - sx * sx);
    this.height = (sz - this.gradeF * sx) / 4;
    this.gradeL = syz / syy;
    for (const w of W) {
      w.ground = w.road + w.kerb;
      w.e = w.ground - (this.height + this.gradeF * w.x + this.gradeL * w.y);
    }
  }

  /**
   * The ground under one wheel (world position wx, wz; nearest centreline sample i at lateral
   * offset lat, lap distance s): the road's height there, a kerb's profile on top (KERB), and
   * the road's vertical curvature.
   */
  groundUnder(w, i, lat, s, surface) {
    const T = this.track;
    const road = T.heightAt(s, lat) + this.pitDy;
    let h = 0; // the kerb's own height on top
    const off = Math.abs(lat), left = lat > 0;
    if (surface === 'kerb') {
      const into = off - T.hwI[i];
      h += KERB.height * Math.min(1, Math.max(0, into / KERB.rise))
        + KERB.ridge * 0.5 * (1 - Math.cos((s / SURFACES.kerb.bumpWavelength) * Math.PI * 2));
    }
    // a sausage kerb: lifted onto the highest part of the hump under the tread
    if ((left ? T.sausageL : T.sausageR)?.[i]) {
      const half = SAUSAGE.width / 2, d = Math.abs(off - (T.sausageLatI[i] + half)) - KERB.tyreHalf;
      if (d < half) {
        const u = Math.max(0, d) / half;
        h += KERB.base + SAUSAGE.height * Math.cos((u * Math.PI) / 2) ** 2;
      }
    }
    w.road = road;
    w.kerb = h;
    w.vcurv = T.vcurvAt(s);
  }

  /** Which surface each tyre's contact patch is on. */
  classifyWheels(i0) {
    const T = this.track, pit = T.pit;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const counts = { asphalt: 0, kerb: 0, grass: 0, gravel: 0, sausage: 0, runoff: 0 };
    for (const w of this.wheels) {
      const wx = this.position.x + sin * w.x + cos * w.y;
      const wz = this.position.z + cos * w.x - sin * w.y;
      // the nearest centreline sample is within a sample or two of the CoG's
      const along = (wx - T.px[i0]) * T.tx[i0] + (wz - T.pz[i0]) * T.tz[i0];
      const i = T.wrap(i0 + Math.round(along / T.ds));
      const lat = (wx - T.px[i]) * T.leftX(i) + (wz - T.pz[i]) * T.leftZ(i);
      let s = T.surfaceAt(i, lat);
      if ((s === 'grass' || s === 'gravel' || s === 'runoff') && pit && this.pitIndex >= 0) {
        const j0 = this.pitIndex;
        const a = (wx - pit.px[j0]) * pit.tx[j0] + (wz - pit.pz[j0]) * pit.tz[j0];
        const j = Math.min(Math.max(j0 + Math.round(a / pit.ds), 0), pit.N - 1);
        const pl = (wx - pit.px[j]) * pit.leftX(j) + (wz - pit.pz[j]) * pit.leftZ(j);
        if (pit.onLane(j, pl)) s = 'asphalt';
      }
      w.surface = SURFACES[s];
      counts[s]++;
      // the ground under it: at its own distance along the lap (from sample i0, which the
      // CoG is nearest: the wheels' own nearest samples can lie either side of the start line)
      this.groundUnder(w, i, lat, i0 * T.ds + along, s);
    }
    // the car's overall surface: whatever most wheels are on, the worse one on a tie
    this.surface = counts.gravel >= 2 ? 'gravel' : counts.grass + counts.gravel >= 2 ? 'grass'
      : counts.sausage >= 1 ? 'sausage' : counts.runoff >= 2 ? 'runoff' : counts.kerb >= 2 ? 'kerb' : 'asphalt';
  }

  /** Brake temperatures: heated by the brakes' work, cooled by the airflow (see BRAKES). */
  updateBrakes(dt) {
    const B = BRAKES;
    const cool = (B.coolBase + B.coolSpeed * Math.abs(this.speed)) * dt;
    for (let a = 0; a < 2; a++) {
      const t = this.brakeTemp[a] + this.brakeHeat[a] / B.capacity[a];
      this.brakeTemp[a] = t - (t - TYRE.tAmbient) * Math.min(1, cool);
      this.brakeMu[a] = brakeMu(this.brakeTemp[a]);
      this.brakeHeat[a] = 0;
    }
  }

  /** Tread temperature and grass contamination, per wheel. */
  updateTyreState(dt) {
    const v = Math.abs(this.speed);
    for (const w of this.wheels) {
      // the brake disc soaks heat into the wheel rim and the tread (#250): more at the front, which brakes more
      const axle = w.front ? 0 : 1, soak = Math.max(0, this.brakeTemp[axle] - w.temp) * TYRE.brakeSoak[axle];
      const heat = (TYRE.slipHeat * (w.slipPower || 0) + TYRE.flexHeat * w.load * (w.rollSpeed || 0)) * (w.front ? 1 : TYRE.rearHeat) + soak;
      let cool = (TYRE.coolBase + TYRE.coolSpeed * v) * (w.temp - TYRE.tAmbient);
      if (w.surface === SURFACES.grass || w.surface === SURFACES.gravel) cool += TYRE.coolGrass * (w.temp - TYRE.tAmbient);
      w.temp += ((heat - cool) / (TYRE.heatCapacity * (1 - TYRE.wornHeat * w.wear))) * dt;
      const d = (w.rollSpeed || 0) * dt;
      if (w.surface.dirt > 0) w.dirt += (1 - w.dirt) * Math.min(1, w.surface.dirt * d);
      else w.dirt *= Math.exp(-d / TYRE.dirtCleanLength);
      // Wear comes from how hard the tyre works, not just how far it rolls. use is the force it
      // carries against its limit, braking, traction and cornering together (the friction
      // ellipse), so hard braking and hard acceleration count as much as cornering does. Below
      // the limit the tread's slip grows with that force, so the rubber it scrubs off per metre
      // (force × slip) goes with use²: twice the force, four times the wear. A small base
      // covers the rolling alone, and sliding past the limit adds its own on top. use rather
      // than slipPower (that energy in watts): slipPower grows with downforce and speed, so
      // the fast sweepers would swamp the braking and traction zones it is meant to show.
      // workNorm divides by the track's racing average for the axle (tyreWork), so a lap there
      // wears each axle as before: stint lengths and the car's balance as it wears hold on
      // every circuit (the rears, which drive the car, would otherwise wear well ahead of the
      // fronts on a track of long straights, and the car would grow loose).
      const work = (TYRE.wearBase + TYRE.wearWork * w.use * w.use) * this.workNorm[w.front ? 0 : 1] + TYRE.wearSlide * Math.max(0, w.slide - 0.8);
      w.wear = Math.min(1, w.wear + (d / 1000) * this.wearRate() * work);
      // the same by distance and sliding alone: over a lap the two agree on average (workNorm),
      // but this one goes evenly round it, so the AI's pit planning reads it (read part-way
      // round, the real wear depends on which corners are still to come)
      w.wearDist = Math.min(1, w.wearDist + (d / 1000) * this.wearRate() * (1 + TYRE.wearSlide * Math.max(0, w.slide - 0.8)));
    }
  }

  /**
   * The car's collision boxes (carShape.js) against the barrier segments (track walls, pit
   * wall, pit lane walls). Each box is swept from where it was at the start of the step
   * (prevPos, heading yaw0), so a fast car can't skip through a wall in one step and the
   * nose and wings are swept along their own arc while the car turns. The deepest contact
   * of any box pushes the car out and bounces it, at the contact point: the middle of the
   * boxes touching that wall about as deep (both front wing halves on a square hit), so a
   * wing corner clipping a wall turns the car and a square hit doesn't.
   */
  collideWalls(yaw0 = this.yaw) {
    const T = this.track;
    const p = this.position;
    const pose = (this.prevPose ??= { position: null, yaw: 0, height: 0, shape: this.shape }); // (the same fields as the safety car's: one object layout for the JIT)
    pose.position = this.prevPos;
    pose.yaw = yaw0;
    pose.height = this.height;
    const prev = carBoxes(pose, (this.prevBoxes ??= []));
    let hit = false;
    for (let iter = 0; iter < 3; iter++) {
      const boxes = carBoxes(this);
      let best = null;
      const found = (this.wallFound ??= []);
      found.length = 0;
      for (let k = 0; k < boxes.length; k++) {
        const b = boxes[k], from = hit ? b : prev[k];
        if (boxGone(this, b.def)) continue; // it broke off: nothing there to hit the wall
        const c = T.wallContactBox(b, from.cx, from.cz, this.height);
        if (!c) continue;
        found.push(c);
        if (!best || c.depth > best.depth) best = c;
      }
      if (!best) break;
      hit = true; // later contacts sweep from where this one left the car
      // where it hits: the boxes on the same wall within 2 cm of the deepest, by depth
      let px = 0, pz = 0, wsum = 0;
      for (const c of found) {
        if (c.nx * best.nx + c.nz * best.nz < 0.95 || c.depth < best.depth - 0.02) continue;
        const w = c.depth - best.depth + 0.02;
        px += c.px * w;
        pz += c.pz * w;
        wsum += w;
      }
      this.wallImpact(best.nx, best.nz, best.depth, px / wsum, pz / wsum); // normal pointing into the wall
      this.prevPos.x = p.x;
      this.prevPos.z = p.z;
    }
    this.wallTouch = hit;
    if (!hit) this.wallHit = Math.max(0, this.wallHit - 0.05);
  }

  /**
   * Push the car out of a wall (nx, nz = unit normal pointing into the wall) and bounce it
   * off at the contact point (px, pz): impulses on the car (its mass, and its yaw inertia
   * softened by WALL.spin), so an off-centre hit turns it. The closing speed is the contact
   * point's (a spinning car's swinging tail hits harder than its centre moves).
   */
  wallImpact(nx, nz, pen, px = this.position.x, pz = this.position.z) {
    const P = PARAMS;
    const p = this.position;
    p.x -= nx * pen;
    p.z -= nz * pen;
    this.scrape = Math.max(this.scrape, Math.abs(this.vel.z * nx - this.vel.x * nz));
    // the contact point from the centre; a +yaw rotation moves it along (rz, −rx)
    const rx = px - p.x, rz = pz - p.z;
    const kn = rz * nx - rx * nz;
    const vc = this.vel.x * nx + this.vel.z * nz; // the centre's closing speed
    const vn = vc + this.yawRate * kn; // the contact point's
    const close = Math.max(vn, vc);
    if (close <= 0) return;
    if (close > this.impact) {
      this.impact = close;
      this.impactSide = nx * Math.cos(this.yaw) - nz * Math.sin(this.yaw);
    }
    this.yawRate *= 1 - (1 - WALL.damp) * Math.min(1, close / WALL.dampSpeed); // a hard hit kills most of the rotation
    const im = 1 / this.mass, ii = WALL.spin / this.yawInertia;
    const apply = (dx, dz, j) => {
      this.vel.x += dx * j * im;
      this.vel.z += dz * j * im;
      this.yawRate += (rz * dx - rx * dz) * j * ii;
    };
    // bounce off the wall-normal part, at the contact point (after the damping): this
    // turns the car
    const vn1 = this.vel.x * nx + this.vel.z * nz + this.yawRate * kn;
    const jn = vn1 > 0 ? ((1 + WALL.bounce) * vn1) / (im + kn * kn * ii) : 0;
    apply(nx, nz, -jn);
    // and the centre comes off the wall at least as fast as the bounce would send it on
    // its own: else a car turning about the corner it hit leans on the wall, its centre
    // still closing while the corner isn't, until it stops there
    const vc1 = this.vel.x * nx + this.vel.z * nz, out = -WALL.bounce * Math.max(vc, 0);
    const lift = Math.max(0, vc1 - out); // m/s
    this.vel.x -= nx * lift;
    this.vel.z -= nz * lift;
    // friction along the wall scales with the bounce, so a glancing scrape costs a little
    // and a head-on hit costs a lot (a light touch still scrapes some speed off). It acts
    // at the centre: it slows the car but doesn't turn it, as at a corner it drags the nose
    // back, turning it into the wall to wedge it there
    const tx = -nz, tz = nx;
    const vs = this.vel.x * tx + this.vel.z * tz;
    const sc = Math.min(Math.abs(vs), WALL.friction * (jn * im + lift) + WALL.scrub);
    this.vel.x -= tx * Math.sign(vs) * sc;
    this.vel.z -= tz * Math.sign(vs) * sc;
    this.wallHit = Math.min(1, Math.max(this.wallHit, close / 20));
    // which way the wall faces the car decides which front parts take the hit
    if (this.damageOn) {
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      probe.cause = 'wall';
      this.damage.impact(nx * sin + nz * cos, nx * cos - nz * sin, close);
    }
  }

  /** The engine's temperature (see ENGINE_TEMP) and, with damage on, what it costs. */
  updateEngineTemp(dt) {
    const T = ENGINE_TEMP;
    const flow = T.flowIdle + (1 - T.flowIdle) * Math.min(1, Math.max(0, this.speed) / T.flowSpeed);
    const cooling = this.damageOn ? this.damage.cooling : 1;
    const target = T.ambient + (T.rise * (T.idleLoad + (1 - T.idleLoad) * this.throttle)) / (flow * cooling);
    this.engineTemp += (target - this.engineTemp) * (1 - Math.exp(-dt / T.tau));
    this.heatDerate = this.damageOn ? this.damage.overheat(this.engineTemp, dt) : 1;
  }

  /** The automatic gearbox (see ENGINE), and the engine's revs for the HUD and the sound. */
  updateGearbox(dt) {
    const E = ENGINE;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.shiftCutTimer = Math.max(0, this.shiftCutTimer - dt);
    // engine revs per unit of gearbox ratio, from the driven wheels (wheelspin shows on the revs)
    const k = (Math.max(0, (this.wheels[2].omega + this.wheels[3].omega) / 2) * E.finalDrive * 30) / Math.PI;
    let g = this.gearIdx;
    const top = this.damageOn ? 8 - this.damage.gearsLost : 8; // a hurt gearbox has lost its top gears
    const shiftTime = this.damageOn ? E.shiftTime * this.damage.shiftSlow : E.shiftTime;
    if (g > top) g = top;
    if (this.shiftTimer === 0) {
      if (g < top && k * E.ratios[g - 1] >= E.upshift) {
        g++;
        this.shiftCutTimer = E.cutTime;
      } else if (g > 1 && k * E.ratios[g - 2] < E.downshift) g--;
      if (g !== this.gearIdx) {
        this.gearIdx = g;
        this.shiftTimer = shiftTime;
      }
    }
    this.gear = this.speed < -0.5 ? 'R' : g;
    this.revs = Math.min(E.limiter, Math.max(k * E.ratios[g - 1], E.idle + (E.launch - E.idle) * this.throttle));
    this.rpm = this.revs / E.limiter;
  }
}

function approach(x, target, step) {
  return x < target ? Math.min(target, x + step) : Math.max(target, x - step);
}

function clamp(x, a, b) {
  return Math.max(a, Math.min(b, x));
}
