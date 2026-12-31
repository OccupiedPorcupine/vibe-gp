// Collision damage for the whole car. Every part that can break has a damage level from
// 0 (intact) to 1 (destroyed / broken off), and each tyre its air, flat spots and wheel:
//   wing[2]        front wing halves (left, right): front downforce. Break off at wingBreak.
//   rearWing       rear wing: rear downforce and drag. Breaks off at rearWingBreak.
//   floor[2]       floor edges (left, right): downforce from the floor (both axles).
//   sidepod[2]     sidepods: drag, and cooling (a crushed radiator costs engine power).
//   mirror[2]      mirrors: break off, taking that mirror's view with them.
//   suspension[4]  per corner (FL, FR, RL, RR): a bent arm knocks the wheel out of line
//                  (toe and camber), costing grip and pulling the car to one side.
//   tyre[4]        per corner: cut or bruised, grips less and drags. A hard enough hit on
//                  it, or a cut from debris on the track, punctures it: air[4] (share left)
//                  leaks away at leak[4] per second, slowly or in seconds by how hard
//                  (puncture()), and a damaged tyre that held can still fail later
//                  (scheduleFailure: a slow leak, sooner the worse it is). Flat, it grips
//                  half as well and drags its rim.
//   spot[4]        flat spots, worn in by a wheel locked under braking at speed (physics.js).
//   wheelOff[4]    a very hard hit square on a wheel tears it off, and its suspension with
//                  it: the car is wrecked.
//   engine         power unit and gearbox (rear-end hits, and heavy hits anywhere): power.
// The monocoque and halo are the survival cell: they never break. A car with broken
// suspension (or a lost wheel) or a dead engine is wrecked: undrivable.
//
// Damage comes from wall impacts (physics.js wallImpact, impact() here), from other cars
// (ai.js collideCars: hitPart() on only the parts whose collision boxes in carShape.js
// touched, by the closing speed at each), from running into debris lying on the track
// (debris.js, hitPart() on the part that reached it first, a cut on a tyre) and from
// landings after a launch (landing(), on the ground point that came down). For a wall
// hit, each part is described by its outermost points on the car. The wall touches the
// car at whichever point sticks out furthest towards it, and the hit then crushes into
// the car to a depth that grows with the speed into the wall: every part with a point inside that depth is hit, harder the
// nearer it is to the first contact. So a head-on hit breaks the front wing, a harder one
// reaches the front tyres; a side swipe catches the wing endplate, both tyres on that
// side and the floor edge, and only a heavy one crushes the sidepod and takes a mirror;
// reversing into a wall breaks the rear wing and then the gearbox; a hard hit square on
// a wheel (wheelOffHit) tears it off.
//
// In the pits: new tyres (every stop) clear tyre damage, punctures and flat spots, and a
// wing change (key F) fits a new front wing. Nothing else can be fixed in a stop; a reset
// (R) gives a fresh car, and switching damage off (B) repairs everything.

import { component, COMPONENT_IDS, ENDPLATE_OFF, FLOOR_EDGE_OFF } from './carComponents.js';
import { ZONES } from './carZones.js';

export const DAMAGE = {
  minSpeed: 3, // m/s into the wall before anything breaks (a gentle scrape is free)
  fullSpeed: 22, // m/s into the wall (≈ 80 km/h): a fragile part right at the contact is destroyed
  crushMin: 0.25, // m the car is crushed into at the gentlest damaging hit ...
  crushPerHit: 0.9, // ... plus this per unit of hit (1 = a full-speed hit)

  // front wing
  wingBreak: 0.7, // a wing half this damaged falls off
  wingSideShare: 0.5, // a wall hit square on the side (not head-on) hurts a wing this much as a head-on one: a scraped endplate bends, it takes a nose-first hit to snap it
  frontWingGive: 0.17, // m: how much further out the wall damage treats the front wing than the fitted boxes put it: the damage model was tuned with the wing and nose tip 0.17 m further out, and the wing crumpling ahead of the structure is what keeps a front hit off the tyres
  wingAeroShare: 0.6, // share of its side's front downforce made by each half of the front wing
  bentAeroLoss: 0.6, // fraction of a half's downforce lost per unit damage while still attached
  wingDrag: 0.04, // fraction of the car's drag that comes from the whole front wing
  // rear wing
  rearWingBreak: 0.75,
  rearWingGive: -0.45, // m: likewise for the rear wing (the fitted endplates end 0.45 m short of where the tuning had them; the wing crumpling ahead of the engine and diffuser is what spares them)
  rearWingSideGive: -0.064, // m: the same across the car, inboard: the model's endplates stand 6 cm wider than the tuned ones, and fold in a side hit
  rearWingAeroShare: 0.45, // share of the rear axle's downforce made by the rear wing
  rearWingDrag: 0.25, // fraction of the car's drag from the rear wing (lost when it's gone)
  // floor
  floorAeroShare: 0.5, // share of all downforce made by the floor
  floorLoss: 0.6, // fraction of one side's floor downforce lost at full damage
  // sidepods
  sidepodBreak: 0.9, // a sidepod shell this crushed fractures and comes away as debris (car.js; the cooling and drag follow its level as before)
  sidepodDrag: 0.05, // extra drag per crushed sidepod
  radiatorLoss: 0.35, // share of the engine's cooling lost with both sidepods (the radiators) crushed (physics.js ENGINE_TEMP: the power unit then runs hotter)
  tDerate: 120, // °C: the engine is de-rated from here ...
  tCritical: 140, // ... losing overheatLoss of its power by here; past it the engine wears out (overheatWear a second at 10 °C over)
  overheatLoss: 0.3,
  overheatWear: 0.004,
  // gearbox: a hurt one shifts slowly and loses its top gears
  shiftSlow: 3, // shift time × (1 + this × damage)
  gearLossFrom: 0.5, // damage where the first gear is lost (the highest) ...
  gearLossStep: 0.15, // ... and each further this
  gearsMax: 3, // at most this many
  // suspension
  suspToe: 0.035, // rad of toe-out at full damage (pulls the car toward that side)
  suspCamber: 0.3, // rad of camber shown at full damage
  suspGripLoss: 0.3, // grip lost by the wheel at full damage (wrong camber and toe)
  suspCrr: 0.04, // extra rolling resistance (a dragging, misaligned wheel)
  // tyres
  tyreGripLoss: 0.45,
  // a puncture: a cut or a hard hit on a tyre starts it losing air (CarDamage.puncture), at a rate
  // from slow to fast by how hard; the tyre then costs grip and drags like a damaged one, more so
  punctureHit: 0.45, // a single hit on a tyre this hard (as hitPart's amount) lets the air out
  cutHit: 0.06, // ... a cut (debris on the track: debris.js) this hard
  punctureFull: 0.5, // the hit past punctureHit that makes the fastest leak
  leakSlow: 1 / 120, // share of the air lost per second: a slow puncture (flat in two minutes) ...
  leakFast: 1 / 5, // ... to a fast one (five seconds)
  flatGripLoss: 0.5, // grip lost on a flat tyre
  flatCrr: 0.1, // extra rolling resistance on a flat tyre (the rim on the road)
  failFrom: 0.25, // a tyre damaged past this can fail later: a slow puncture starts some time after the hit
  failAfter: [20, 120], // s from the hit: the more damaged, the sooner
  // flat spots: a locked wheel wears a flat into the tread (physics.js), costing grip until a new set
  spotRate: 0.15, // per second locked
  spotMax: 0.6,
  spotGripLoss: 0.15, // at spotMax 0.6: 9%
  // a wheel torn off: a hit this hard (60 km/h into a wall, square on the wheel) takes the wheel
  wheelOffHit: 0.72,
  wheelOffSquare: 0.9, // for a wall hit: how nearly first at the wall the wheel's face must be (damage.impact)
  wheelOffCrr: 0.5, // the hub and brake disc scraping along the road
  wheelOffDrop: 0.22, // m the corner sits lower with no wheel under it
  tyreCrr: 0.05, // extra rolling resistance coefficient at full damage
  // engine and gearbox
  enginePowerLoss: 0.5, // power lost at full damage
  // undrivable (wrecked): a car with either can't race on
  suspensionBroken: 0.6, // any corner's suspension this damaged
  engineDead: 0.95, // the engine this damaged
  // car-to-car contact (hitPart)
  sidepodCrush: 0.25, // a side hit into the body crushes the sidepod only past this much hit ...
  mirrorCrush: 0.5, // ... and takes the mirror past this much
  noseWing: 0.5, // share of a hit on the nose's tip that each front wing half takes
  diffuser: 0.5, // share of a hit on the gearbox that the floor (diffuser) on that side takes
  // landings (landing()): how hard a corner was hit, as the speed of a quarter of the car
  // landing on it (physics.js: the push it took over a quarter of the car's mass)
  landMin: 3, // m/s: softer than this is free (≈ a 0.5 m drop: the suspension takes it)
  landFull: 8.5, // m/s: a full hit (≈ a 3.7 m drop)
  landTilt: 1.5, // a landing tilted from flat is worse: × (1 + this × sin(tilt))
  landSuspension: 0.8, // a tyre's corner: its suspension, per unit of hit ...
  landFloor: 0.35, // ... the floor on that side (the plank bottoms out) ...
  landTyre: 0.5, // ... and its tyre, by the hit past this
  landShare: 0.3, // share of a tyre's hit the anti-roll bar passes to the other tyre on its axle
  // cascades (CarDamage.cascade, #353 stage 5): what a part failing does to the parts it is mounted to, once each
  endplateWeak: 0.06, // a lost endplate leaves its wing half this much more damaged: the mainplane loses its edge (small: the front wing already breaks easily, #454)
  suspFloor: 0.2, // a broken suspension arm tears into the floor edge on its side ...
  suspSidepod: 0.3, // ... and, on the front, strikes the sidepod
  suspPuncture: 0.6, // ... and the wheel on it is punctured (as a hit this hard)
  floorSpill: 0.1, // a lost floor edge lets the air under the other one: it loses this much
};

/**
 * The outermost points (car frame: x forward from the CoG, y left) of each part that can
 * be damaged, and how fragile it is (k: damage at the first contact point of a
 * full-speed hit). i: index into the part's array (side 0 left / 1 right, or corner).
 */
const D = DAMAGE;
const sideY = (s) => (s ? -1 : 1);
const CRASH_STRUCTURE = 0.2; // m: the power unit's reach point sits this far behind the gearbox casing: the rear crash structure it is hit through (the damage model was tuned on it)
/** Where the damage being added comes from, for the events (scripts/ai-check.mjs WINGLOG): set by the caller just before. */
export const probe = { cause: 'wall', closing: 0, depth: 0 };

// The points come from the car model's zones (carZones.js, scripts/fit-zones.mjs; #353 stage 2).
const Zn = ZONES;
export const PARTS = [
  // front wing: the endplate's front (as far out as the mainplane's leading edge: the model's endplate ends 0.2 m behind it, the tuned damage model has them level) and rear ends on its outer face, and the mainplane's leading edge
  ...[0, 1].map((s) => ({ part: 'wing', i: s, k: 1.0, give: D.frontWingGive, pts: [[Zn.frontWingL.x[1], Zn.frontEndplateL.y[1]], [Zn.frontEndplateL.x[0], Zn.frontEndplateL.y[1]], [Zn.frontWingL.x[1], Zn.frontWingL.y[0]]].map(([x, y]) => [x, y * sideY(s)]) })),
  // rear wing: the trailing edge and the endplates' leading edge, both sides
  { part: 'rearWing', i: null, k: 1.2, give: D.rearWingGive, sideGive: D.rearWingSideGive, pts: [[Zn.rearEndplateL.x[0], Zn.rearEndplateL.y[1]], [Zn.rearEndplateL.x[0], -Zn.rearEndplateL.y[1]], [Zn.rearEndplateL.x[1], Zn.rearEndplateL.y[1]], [Zn.rearEndplateL.x[1], -Zn.rearEndplateL.y[1]]] },
  // power unit / gearbox: behind it only the rear crash structure and the wing
  { part: 'engine', i: null, k: 0.6, pts: [[Zn.engineCover.x[0] - CRASH_STRUCTURE, 0], [Zn.engineCover.x[0] + 0.12, 0.2], [Zn.engineCover.x[0] + 0.12, -0.2]] },
  // floor edge, from ahead of the sidepod to the diffuser
  ...[0, 1].map((s) => ({ part: 'floor', i: s, k: 0.55, pts: [[Zn.floor.x[1], Zn.floor.y[1]], [Zn.floorEdgeL.x[1], Zn.floorEdgeL.y[1]], [-0.6, Zn.floorEdgeL.y[1]], [Zn.floorEdgeL.x[0], Zn.floor.y[1]], [Zn.diffuser.x[0], Zn.diffuser.y[1]]].map(([x, y]) => [x, y * sideY(s)]) })),
  ...[0, 1].map((s) => ({ part: 'sidepod', i: s, k: 0.9, pts: [[Zn.sidepodL.x[1], Zn.sidepodL.y[1]], [0.0, Zn.sidepodL.y[1]], [-0.6, Zn.sidepodL.y[1] - 0.01]].map(([x, y]) => [x, y * sideY(s)]) })),
  ...[0, 1].map((s) => ({ part: 'mirror', i: s, k: 1.8, pts: [[(Zn.mirrorL.x[0] + Zn.mirrorL.x[1]) / 2, Zn.mirrorL.y[1] * sideY(s)]] })),
  // wheels: the tyre's outer face, front and back; the suspension behind it
  ...[0, 1, 2, 3].flatMap((c) => {
    const front = c < 2, x = front ? 1.75 : -1.65, r = front ? 0.34 : 0.36, y = (front ? 0.9025 : 0.95) * sideY(c % 2); // the tyre's outer face: track + width / 2 (car.js CAR_DIMS)
    const pts = [[x + r, y], [x, y], [x - r, y], [x + (front ? r : -r), y * 0.82]];
    return [{ part: 'tyre', i: c, k: 0.9, pts }, { part: 'suspension', i: c, k: 0.75, pts }];
  }),
];

const K = {}; // fragility of each part
for (const p of PARTS) K[p.part] ??= p.k;
const span = (part) => {
  const xs = PARTS.filter((p) => p.part === part).flatMap((p) => p.pts.map(([x]) => x));
  return [Math.min(...xs), Math.max(...xs)];
};
const SIDEPOD = span('sidepod'), MIRROR = span('mirror'), WING = span('wing');

/** Damage state of one car. Side index 0 = left, 1 = right; corners in wheel order (FL, FR, RL, RR). */
export class CarDamage {
  constructor() {
    this.reset();
  }

  reset() {
    this.heatWear = 0; // engine wear from overheating not yet added (add() ignores less than 0.02)
    this.wing = [0, 0];
    this.rearWing = 0;
    this.floor = [0, 0];
    this.sidepod = [0, 0];
    this.mirror = [0, 0];
    this.suspension = [0, 0, 0, 0];
    this.tyre = [0, 0, 0, 0];
    this.air = [1, 1, 1, 1]; // share of the air left in each tyre
    this.leak = [0, 0, 0, 0]; // share of the air lost per second (0: not punctured)
    this.failAt = [Infinity, Infinity, Infinity, Infinity]; // clock time a damaged tyre starts to leak
    this.spot = [0, 0, 0, 0]; // flat spots
    this.wheelOff = [false, false, false, false];
    this.clock = 0;
    this.engine = 0;
    this.events = []; // { part, side, before, level } of hits since the last read (for the HUD)
  }

  repairWing() {
    this.wing[0] = this.wing[1] = 0;
  }

  /** New tyres: no damage, a full set of air, no flat spots (a lost wheel stays lost: the car is wrecked). */
  repairTyres() {
    this.tyre.fill(0);
    this.air.fill(1);
    this.leak.fill(0);
    this.failAt.fill(Infinity);
    this.spot.fill(0);
  }

  /** Time passes: a damaged tyre may start to leak, and a punctured one loses air. */
  step(dt) {
    this.clock += dt;
    for (let c = 0; c < 4; c++) {
      if (this.failAt[c] <= this.clock) {
        this.failAt[c] = Infinity;
        this.startLeak(c, D.leakSlow);
      }
      if (this.leak[c] > 0 && this.air[c] > 0) this.air[c] = Math.max(0, this.air[c] - this.leak[c] * dt);
    }
  }

  /** How flat tyre c is (0 full .. 1 flat). */
  flat(c) {
    return 1 - this.air[c];
  }

  startLeak(c, rate) {
    if (this.leak[c] > 0 || this.wheelOff[c]) return;
    this.leak[c] = rate;
    this.events.push({ part: 'puncture', side: c, before: 0, level: 1 });
  }

  /** A hit of `amount` (hitPart's scale) on tyre c: a hard one, or a cut, lets the air out, faster the harder. */
  puncture(c, amount, cut = false) {
    const from = cut ? D.cutHit : D.punctureHit;
    if (amount < from) return;
    const t = Math.min(1, (amount - from) / D.punctureFull);
    this.startLeak(c, D.leakSlow + (D.leakFast - D.leakSlow) * t * t);
  }

  /** The wheel at corner c comes off, taking its suspension with it. */
  loseWheel(c) {
    if (this.wheelOff[c]) return;
    this.wheelOff[c] = true;
    this.tyre[c] = 1;
    this.suspension[c] = 1;
    this.leak[c] = 0;
    this.events.push({ part: 'wheel', side: c, before: 0, level: 1 });
  }

  broken(side) {
    return this.wing[side] >= D.wingBreak;
  }

  get rearWingBroken() {
    return this.rearWing >= D.rearWingBreak;
  }

  /** Fraction of one front wing half's downforce that is lost (0..1). */
  wingLoss(side) {
    const d = this.wing[side];
    return d >= D.wingBreak ? 1 : d * D.bentAeroLoss;
  }

  /** Fraction of the rear wing's downforce that is lost (0..1). */
  get rearWingLoss() {
    return this.rearWingBroken ? 1 : this.rearWing * D.bentAeroLoss;
  }

  /** Front wing health as a single number for the HUD (1 = perfect, 0 = both halves gone). */
  get wingHealth() {
    return 1 - (this.wingLoss(0) + this.wingLoss(1)) / 2;
  }

  /** Multipliers the physics applies (aero, drag, power), all 1 on an undamaged car. */
  get aero() {
    const floor = 1 - D.floorAeroShare * D.floorLoss * (this.floor[0] + this.floor[1]) / 2;
    return {
      floor, // all downforce
      rear: 1 - D.rearWingAeroShare * this.rearWingLoss, // rear downforce
      drag: 1 - D.wingDrag * (this.wingLoss(0) + this.wingLoss(1)) / 2 - D.rearWingDrag * this.rearWingLoss
        + D.sidepodDrag * (this.sidepod[0] + this.sidepod[1]),
      power: 1 - D.enginePowerLoss * this.engine,
    };
  }

  /** Share of the engine's cooling left: the radiators sit in the sidepods, so crushed ones cool it less. */
  get cooling() {
    return 1 - D.radiatorLoss * (this.sidepod[0] + this.sidepod[1]) / 2;
  }

  /** Top gears the gearbox has lost (0 when it's sound). */
  get gearsLost() {
    return this.engine < D.gearLossFrom ? 0 : Math.min(D.gearsMax, 1 + Math.floor((this.engine - D.gearLossFrom) / D.gearLossStep));
  }

  /** Shift time multiplier: a hurt gearbox is slow. */
  get shiftSlow() {
    return 1 + D.shiftSlow * this.engine;
  }

  /** Power unit at `temp` °C for dt s: de-rate factor (1 = none), and past tCritical it wears the engine. */
  overheat(temp, dt) {
    if (temp > D.tCritical) {
      this.heatWear += D.overheatWear * dt * (temp - D.tCritical) / 10;
      if (this.heatWear >= 0.02) {
        const cause = probe.cause;
        probe.cause = 'overheat';
        this.add('engine', null, this.heatWear);
        probe.cause = cause;
        this.heatWear = 0;
      }
    }
    return 1 - D.overheatLoss * Math.min(1, Math.max(0, (temp - D.tDerate) / (D.tCritical - D.tDerate)));
  }

  /**
   * Wrecked: too badly damaged to race on, and it can't pit for it (broken suspension or a
   * dead engine). The one definition of a wrecked car: ai.js retires or respawns an AI car,
   * and main.js tells the player. How the car is lying (pitch, roll) doesn't come into it.
   */
  get undrivable() {
    return this.suspension.some((x) => x >= D.suspensionBroken) || this.engine >= D.engineDead;
  }

  /**
   * Damage level of a component (carParts.js id; see carComponents.js), 0 intact .. 1 destroyed:
   * the level of the group it reads (wing half, corner, ...). The worse of the two sides for a
   * wing or the floor, and 1 for a wheel torn off. 0 for an id that doesn't break.
   */
  level(id) {
    const c = component(id);
    if (!c || !c.group) return 0;
    if (c.group === 'tyre' && this.wheelOff[c.i]) return 1;
    const v = this[c.group];
    if (c.i !== null) return v[c.i];
    if (typeof v === 'number') return v;
    return Math.max(...v); // both halves of a wing, the floor's two edges: the worse side
  }

  /** Has the component come away (broken off, torn off, or failed past its limit)? */
  gone(id) {
    const c = component(id);
    if (!c) return false;
    if (c.group === 'tyre') return this.wheelOff[c.i];
    return c.off !== null && this.level(id) >= (typeof c.off === 'string' ? D[c.off] : c.off);
  }

  /** Every component's { id, level, gone } (the HUD, the studio and the bench read this). */
  components() {
    return COMPONENT_IDS.map((id) => ({ id, level: this.level(id), gone: this.gone(id) }));
  }

  /** Is anything at all damaged? */
  get any() {
    return this.wing.some((d) => d > 0) || this.rearWing > 0 || this.floor.some((d) => d > 0) || this.sidepod.some((d) => d > 0)
      || this.mirror.some((d) => d > 0) || this.suspension.some((d) => d > 0) || this.tyre.some((d) => d > 0) || this.engine > 0
      || this.air.some((a) => a < 1) || this.spot.some((d) => d > 0) || this.wheelOff.some(Boolean);
  }

  /**
   * A wall impact. fwd / left: the wall normal (pointing from the car into the wall)
   * in the car's frame, as forward and left components; speed: m/s into the wall.
   */
  impact(fwd, left, speed) {
    const hit = Math.min(1.5, (speed - D.minSpeed) / (D.fullSpeed - D.minSpeed));
    if (hit <= 0) return;
    // how far each point reaches towards the wall; the furthest one touches it first
    const reach = ([x, y], p) => (x + (p.give ?? 0)) * fwd + (y + Math.sign(y) * (p.sideGive ?? 0)) * left; // (a wing's give moves it along the car, its side give across it: see DAMAGE.frontWingGive)
    let first = -Infinity;
    for (const p of PARTS) for (const q of p.pts) first = Math.max(first, reach(q, p));
    const depth = D.crushMin + D.crushPerHit * hit;
    let off = null; // the wheel torn off by a hard hit square on it
    for (const p of PARTS) {
      let e = 0; // 1 = at the first contact, 0 = just beyond the crush depth
      for (const q of p.pts) e = Math.max(e, 1 - (first - reach(q, p)) / depth);
      if (p.part === 'wing') e *= D.wingSideShare + (1 - D.wingSideShare) * Math.max(0, fwd);
      if (e > 0) this.add(p.part, p.i, hit * p.k * e);
      if (p.part === 'tyre' && hit * p.k * e >= D.punctureHit) this.puncture(p.i, hit * p.k * e);
      if (p.part === 'tyre' && hit >= D.wheelOffHit && e >= D.wheelOffSquare && e > (off?.e ?? 0)) off = { c: p.i, e };
    }
    if (off) this.loseWheel(off.c); // the one that met the wall first
    // a big hit anywhere shakes the power unit and the gearbox
    if (hit > 0.6) this.add('engine', null, (hit - 0.6) * 0.25);
  }

  /**
   * Another car hit one of this car's parts: one of the collision boxes in carShape.js.
   * part and side as in BOXES ('body', 'gearbox', 'nose', 'wing', 'rearWing' or 'tyre';
   * side 0 left / 1 right, or the corner for a tyre); amount: how hard (0 = too slow to
   * break anything, 1 = a full-speed hit right on it), scaled here by each part's
   * fragility; x: where along the car it landed (m forward of the CoG).
   *   body     the floor edge on that side; a harder hit also crushes the sidepod, and
   *            takes the mirror if it lands beside the cockpit
   *   gearbox  the power unit and gearbox, and the diffuser (floor) on that side
   *   nose     the survival cell doesn't break, but a hit on its tip, over the front
   *            wing, bends both wing halves
   *   wing, rearWing  that wing;  tyre  the tyre and its suspension
   */
  hitPart(part, side, amount, x = 0, cut = false) {
    if (!(amount > 0)) return;
    switch (part) {
      case 'wing':
      case 'rearWing':
        this.add(part, part === 'wing' ? side : null, amount * K[part]);
        break;
      case 'tyre':
        this.add('tyre', side, amount * K.tyre);
        this.add('suspension', side, amount * K.suspension);
        this.puncture(side, amount * K.tyre, cut);
        if (!cut && amount >= D.wheelOffHit) this.loseWheel(side);
        break;
      case 'body':
        this.add('floor', side, amount * K.floor);
        if (x > SIDEPOD[0] - 0.3 && x < SIDEPOD[1] + 0.1) this.add('sidepod', side, (amount - D.sidepodCrush) * K.sidepod);
        if (x > MIRROR[0] - 0.5 && x < MIRROR[1] + 0.5) this.add('mirror', side, (amount - D.mirrorCrush) * K.mirror);
        break;
      case 'gearbox':
        this.add('engine', null, amount * K.engine);
        this.add('floor', side, amount * D.diffuser * K.floor);
        break;
      case 'nose':
        if (x > WING[0]) for (const s of [0, 1]) this.add('wing', s, amount * D.noseWing * K.wing);
        break;
    }
  }

  /**
   * The car came down on the road at one of its ground points (GROUND in carShape.js);
   * speed: how hard (m/s). For a tyre, the push its suspension took, as the speed of a
   * quarter of the car landing there (physics.js shares it with the other tyre on the axle
   * first); for the tail or a wing tip, the speed it hit the road at. tilt (rad): how far
   * from flat it was against the road, the larger of pitch and roll. Suspension and the floor take a landing first, the tyre too on a hard
   * one; a tilted landing (nose first, on one wheel) puts it all through fewer points and is
   * worse. On a tail or wing tip: the floor (diffuser) or that wing.
   */
  landing(point, speed, tilt = 0, from = 0) {
    // from: a hit this corner has already been charged for in the same landing (it's growing)
    const k = 1 + D.landTilt * Math.sin(Math.min(Math.abs(tilt), Math.PI / 2));
    const hitAt = (v) => Math.min(1.5, Math.max(0, (v * k - D.landMin) / (D.landFull - D.landMin)));
    const hit = hitAt(speed), was = hitAt(from);
    if (hit <= was) return;
    const past = (x, t) => Math.max(0, x - t);
    if (point.wheel !== null) {
      const c = point.wheel;
      this.add('suspension', c, (hit - was) * D.landSuspension);
      this.add('floor', c % 2, (hit - was) * D.landFloor);
      this.add('tyre', c, (past(hit, D.landTyre) - past(was, D.landTyre)) * K.tyre);
    } else if (point.part === 'floor') {
      this.add('floor', point.side, (hit - was) * K.floor);
      this.add('engine', null, (past(hit, 0.6) - past(was, 0.6)) * 0.25); // a hard hit on the tail shakes the gearbox
    } else if (point.part === 'wing') this.add('wing', point.side, (hit - was) * K.wing);
  }

  /**
   * A tyre damaged without being punctured can fail later: some of them (the more damaged,
   * the likelier, from a hash of the tyre and the hit: no dice, so a race is reproducible)
   * start a slow leak some time on, sooner the worse they are.
   */
  scheduleFailure(c, level) {
    const dice = (Math.sin((level * 1000 + c * 7 + this.clock) * 12.9898) * 43758.5453) % 1;
    if (Math.abs(dice) >= Math.min(1, (level - D.failFrom) / 0.5)) return;
    this.failAt[c] = this.clock + D.failAfter[1] - (D.failAfter[1] - D.failAfter[0]) * Math.min(1, level);
  }

  add(part, side, amount) {
    if (amount < 0.02) return;
    const get = () => (side === null ? this[part] : this[part][side]);
    const before = get();
    let after = Math.min(1, before + amount);
    // broken off: nothing left to bend
    if ((part === 'wing' && after >= D.wingBreak) || (part === 'rearWing' && after >= D.rearWingBreak) || (part === 'mirror' && after >= 0.6)) after = 1;
    if (after === before) return;
    if (side === null) this[part] = after;
    else this[part][side] = after;
    if (part === 'tyre' && after >= D.failFrom && before < D.failFrom) this.scheduleFailure(side, after);
    this.events.push({ part, side, before, level: after, amount, cause: probe.cause, closing: probe.closing, depth: probe.depth });
    this.cascade(part, side, before, after);
  }

  /**
   * Failures pass on along the connections between parts (once, as the level crosses its limit; a part
   * that has already gone cannot fail again, so the chain ends): a lost endplate weakens its wing half,
   * a broken suspension arm tears the floor edge on that side, the front one also strikes the sidepod
   * and punctures its tyre, a dead power unit takes the rear wing mounts with it, a lost floor edge lets
   * the air under the other one. (A crushed sidepod exposing its radiator is the cooling in
   * physics.js updateEngineTemp, which already reads the sidepod's level.)
   */
  cascade(part, side, before, after) {
    const crossed = (level) => before < level && after >= level;
    const cause = probe.cause;
    probe.cause = 'cascade';
    if (part === 'wing' && crossed(ENDPLATE_OFF)) this.add('wing', side, D.endplateWeak);
    else if (part === 'suspension' && crossed(D.suspensionBroken)) {
      this.add('floor', side % 2, D.suspFloor);
      if (side < 2) this.add('sidepod', side, D.suspSidepod);
      this.puncture(side, D.suspPuncture);
    } else if (part === 'engine' && crossed(D.engineDead) && cause !== 'overheat') this.add('rearWing', null, 1); // (a cooked engine does not tear its mounts)
    else if (part === 'floor' && crossed(FLOOR_EDGE_OFF)) this.add('floor', 1 - side, D.floorSpill);
    probe.cause = cause;
  }
}
