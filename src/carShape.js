// The car's collision shape: a handful of 2.5D boxes, one per part. Each box is a
// rectangle in plan view that turns with the car's heading, plus a height range above the
// road. That is nearly as cheap as 2D, and it keeps the low front wing and the high rear
// wing apart: a nose can slide under a rear wing and hit the gearbox and rear tyres instead.
//
//   BOXES               the box table, in the car frame (x forward from the CoG, y left,
//                       h above the road)
//   carBoxes(car, out?) a car's boxes in world space (cached until the car moves); a car
//                       with a `shape` (GT_SHAPE: the safety car) has that shape's boxes
//   HULL, carHull()     one box around them all, for a cheap first test
//   boxOverlap(a, b)    separating-axis test of two world boxes: depth, normal and contact
//                       point, or null
//   boxCorners(b, out?) a world box's four plan-view corners
//   boxGone(car, def)   the part a box stands for has broken off the car
//   GROUND              the points the car meets the ground with, off its tyres (landings)
//
// Box positions come from the car model's component zones (carZones.js) and the wheel layout
// (WHEELS in car.js), so each part's position is defined in one place: press O in a race to see the boxes.

import { WHEELS } from './car.js';
import { ZONES } from './carZones.js';

// The boxes are fitted to the car model's component zones (carZones.js: the bounding box of
// each part of the model file, scripts/fit-zones.mjs; #353 stage 2). A few numbers the zones
// can't give (a box's outline is not a part's) are set here, each from the file's width profile.
const Z = ZONES;
const union = (...ids) => ({
  x: [Math.min(...ids.map((i) => Z[i].x[0])), Math.max(...ids.map((i) => Z[i].x[1]))],
  y: [Math.min(...ids.map((i) => Z[i].y[0])), Math.max(...ids.map((i) => Z[i].y[1]))],
  h: [Math.min(...ids.map((i) => Z[i].h[0])), Math.max(...ids.map((i) => Z[i].h[1]))],
});
const NOSE = { halfWidth: 0.2 }; // the tub's half width from the nose back to where it widens (the file's survival cell: 0.21 m at 1.45, 0.16 m at its tip)
const BODY_FRONT = 1.2; // m: where the body (tub, sidepods, floor) gives way to the narrow nose: the survival cell is 0.52 m out here and 0.21 m at 1.45
const TAIL_TOP = 0.81; // m: the engine cover's height over the gearbox (at 1.55 m behind the CoG; it rises to 1.04 m at the cockpit)
// the floor narrows behind the sidepods to the diffuser: the body is two boxes, the full-width floor
// and sidepods, and the narrow gearbox behind
const WAIST = Z.diffuser.x[1];
const podSide = union('sidepodL', 'sidepodR', 'floorEdgeL', 'floorEdgeR');
const bodyBox = { x: [WAIST, BODY_FRONT], y: [-podSide.y[1], podSide.y[1]], h: [0, Math.max(Z.sidepodL.h[1], Z.engineCover.h[1])] }; // (down to the road: the plank and the floor skirts, a thin piece of debris)
const tailBox = { x: [Z.engineCover.x[0], WAIST], y: [-Z.engineCover.y[1], Z.engineCover.y[1]], h: [0, TAIL_TOP] };
const noseBox = { x: [BODY_FRONT, Z.nose.x[1]], y: [-NOSE.halfWidth, NOSE.halfWidth], h: [Z.survivalCell.h[0], 0.6] };
const wingBox = union('frontWingL', 'frontFlapL', 'frontEndplateL'); // one half (the right is its mirror)
// the rear wing over its endplates' span and length, from the main plane up: the model's endplates
// run on down past the beam wing (to 0.37 m), but those thin lower halves stay out of the box, so a
// nose still slides under the wing to the gearbox
const rearBox = { ...union('rearWing', 'rearFlap', 'rearEndplateL', 'rearEndplateR'), h: [union('rearWing', 'rearFlap').h[0], union('rearWing', 'rearFlap', 'rearEndplateL', 'rearEndplateR').h[1]] };
const CORNER = ['FL', 'FR', 'RL', 'RR'];

/**
 * The car's boxes in the car frame: x forward from the CoG, y left, h above the road.
 * part and i name the damage part (CarDamage) a box stands for, with i its side (0 left,
 * 1 right) or corner (FL, FR, RL, RR). 'body' covers the floor and sidepods, 'gearbox' the
 * power unit, gearbox and diffuser behind them, and 'nose' is the survival cell, which never
 * breaks. BOXES[0] is always the body.
 * kind: 'solid' parts push cars apart, 'fragile' ones (wings) mostly break, 'wheel's push.
 */
export const BOXES = [
  { name: 'body', part: 'body', i: null, kind: 'solid', x0: bodyBox.x[0], x1: bodyBox.x[1], y0: bodyBox.y[0], y1: bodyBox.y[1], h0: bodyBox.h[0], h1: bodyBox.h[1] },
  { name: 'gearbox', part: 'gearbox', i: null, kind: 'solid', x0: tailBox.x[0], x1: tailBox.x[1], y0: tailBox.y[0], y1: tailBox.y[1], h0: tailBox.h[0], h1: tailBox.h[1] },
  { name: 'nose', part: 'nose', i: null, kind: 'solid', x0: noseBox.x[0], x1: noseBox.x[1], y0: noseBox.y[0], y1: noseBox.y[1], h0: noseBox.h[0], h1: noseBox.h[1] },
  { name: 'wingL', part: 'wing', i: 0, kind: 'fragile', x0: wingBox.x[0], x1: wingBox.x[1], y0: NOSE.halfWidth, y1: wingBox.y[1], h0: wingBox.h[0], h1: wingBox.h[1] },
  { name: 'wingR', part: 'wing', i: 1, kind: 'fragile', x0: wingBox.x[0], x1: wingBox.x[1], y0: -wingBox.y[1], y1: -NOSE.halfWidth, h0: wingBox.h[0], h1: wingBox.h[1] },
  { name: 'rearWing', part: 'rearWing', i: null, kind: 'fragile', x0: rearBox.x[0], x1: rearBox.x[1], y0: rearBox.y[0], y1: rearBox.y[1], h0: rearBox.h[0], h1: rearBox.h[1] },
  ...WHEELS.map((w, c) => ({
    name: `wheel${CORNER[c]}`, part: 'tyre', i: c, kind: 'wheel',
    x0: w.x - w.r, x1: w.x + w.r, y0: w.y - w.w / 2, y1: w.y + w.w / 2, h0: 0, h1: 2 * w.r,
  })),
];

/**
 * Where the car meets the ground when it isn't sitting on its four tyres (in the air: a
 * pivot on one end or side, a landing): each tyre's outer edge under its axle, the
 * diffuser's two trailing corners (the floor's rake lifts them TAIL off the road) and the
 * front wing's endplate feet. Car frame (x forward, y left, h above the road with the car
 * sitting level). wheel: the corner (FL, FR, RL, RR) or null; part / side: what a hard
 * landing there damages; def: the BOXES entry it belongs to (gone with it, see boxGone).
 */
const TAIL = 0.1;
const box = (name) => BOXES.find((b) => b.name === name);
export const GROUND = [
  ...WHEELS.map((w, c) => ({
    name: `wheel${CORNER[c]}`, x: w.x, y: w.y + (Math.sign(w.y) * w.w) / 2, h: 0, wheel: c, part: 'tyre', side: c, def: box(`wheel${CORNER[c]}`),
  })),
  ...[0, 1].map((s) => ({ name: `tail${s ? 'R' : 'L'}`, x: tailBox.x[0], y: s ? tailBox.y[0] : tailBox.y[1], h: TAIL, wheel: null, part: 'floor', side: s, def: box('gearbox') })),
  ...[0, 1].map((s) => {
    const def = box(s ? 'wingR' : 'wingL');
    return { name: `wingTip${s ? 'R' : 'L'}`, x: def.x1, y: s ? def.y0 : def.y1, h: def.h0, wheel: null, part: 'wing', side: s, def };
  }),
];

/**
 * True when the part a box stands for has broken off the car (a front wing half or the
 * rear wing), so it is no longer there to touch walls or other cars.
 */
export function boxGone(car, def) {
  if (def.part === 'wing') return !!car.damage?.broken(def.i);
  return def.part === 'rearWing' && !!car.damage?.rearWingBroken;
}

/** One box around all of BOXES: if two cars' hulls don't overlap, none of their boxes do. */
export const HULL = BOXES.reduce((h, d) => ({
  name: 'hull', part: null, i: null, kind: 'hull',
  x0: Math.min(h.x0, d.x0), x1: Math.max(h.x1, d.x1), y0: Math.min(h.y0, d.y0), y1: Math.max(h.y1, d.y1), h0: Math.min(h.h0, d.h0), h1: Math.max(h.h1, d.h1),
}), { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, h0: Infinity, h1: -Infinity });

// each box's centre and half sizes in the car frame
const local = (d) => ({ mx: (d.x0 + d.x1) / 2, my: (d.y0 + d.y1) / 2, hx: (d.x1 - d.x0) / 2, hy: (d.y1 - d.y0) / 2 });
const hullOf = (boxes) => boxes.reduce((h, d) => ({
  ...h, x0: Math.min(h.x0, d.x0), x1: Math.max(h.x1, d.x1), y0: Math.min(h.y0, d.y0), y1: Math.max(h.y1, d.y1), h0: Math.min(h.h0, d.h0), h1: Math.max(h.h1, d.h1),
}), { name: 'hull', part: null, i: null, kind: 'hull', x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, h0: Infinity, h1: -Infinity });
/** A shape: its box table, and each box's and the hull's centre and half sizes. */
const shape = (boxes, hull = hullOf(boxes)) => ({ boxes, local: boxes.map(local), hull, hullLocal: local(hull) });
const F1_SHAPE = shape(BOXES, HULL);

/**
 * The safety car's shape (src/safetyCar.js GT: a GT coupé, 4.73 × 1.98 × 1.35 m, 2.7 m
 * wheelbase), for a car with `shape: GT_SHAPE`: the body from the splitter to the bumper,
 * the cabin over it, the rear wing on its stalks and the four wheels in their arches. It
 * takes no damage, so its parts are all 'body' (none of them break off).
 */
export const GT_SHAPE = (() => {
  const L = 4.73, front = 2.33, wb = 2.7, fa = 1.33, tr = 0.83, r = 0.36, tw = 0.3;
  const body = { part: 'body', i: null, kind: 'solid' };
  return shape([
    { name: 'body', ...body, x0: front - L, x1: front, y0: -0.97, y1: 0.97, h0: 0.1, h1: 0.98 },
    { name: 'cabin', ...body, x0: -1.55, x1: 0.55, y0: -0.72, y1: 0.72, h0: 0.98, h1: 1.35 },
    { name: 'rearWing', ...body, x0: front - L, x1: front - L + 0.42, y0: -0.86, y1: 0.86, h0: 0.98, h1: 1.42 },
    ...[fa, fa, fa - wb, fa - wb].map((x, c) => {
      const y = c % 2 ? -tr : tr;
      return { name: `wheel${CORNER[c]}`, part: 'tyre', i: c, kind: 'wheel', x0: x - r, x1: x + r, y0: y - tw / 2, y1: y + tw / 2, h0: 0, h1: 2 * r };
    }),
  ]);
})();

const cache = new WeakMap(); // car → { x, z, yaw, h, gf, gl, air, pitch, roll, boxes }

/**
 * The car's boxes in world space: { cx, cz, fx, fz, hx, hy, h0, h1, def }. Centre
 * (cx, cz); unit forward axis (fx, fz) = (sin yaw, cos yaw), left axis (fz, −fx); half
 * length hx, half width hy; world heights h0, h1 (the box's above the road, where the road
 * is the height under the car carried along its slope, gradeF / gradeL, to the box's
 * centre; in the air instead the car's height, road + air, tilted by pitch and roll from
 * the horizon: −sin(pitch)·x + sin(roll)·y at its centre, its range widened to take in its
 * tilted ends); def its BOXES entry. In BOXES order.
 *
 * Without `out`, the boxes are cached on the car and only worked out again once it has
 * moved, so a car is transformed once per step however many pairs it is tested in. The
 * returned objects are reused: read them, don't keep or change them. With `out`, fills
 * that array (and its objects) instead.
 */
export function carBoxes(car, out) {
  const p = car.position, yaw = car.yaw, h = car.height ?? 0, gf = car.gradeF ?? 0, gl = car.gradeL ?? 0;
  // pitch and roll: from the horizon in the air, the sprung body's against the road on the ground
  // (with its heave, without the steady sink under downforce that the boxes' heights allow for)
  const air = car.air ?? 0, pitch = car.pitch ?? 0, roll = car.roll ?? 0, heave = car.airborne ? 0 : car.heave ?? 0;
  if (!out) {
    let c = cache.get(car);
    if (c && c.x === p.x && c.z === p.z && c.yaw === yaw && c.h === h && c.gf === gf && c.gl === gl
      && c.air === air && c.pitch === pitch && c.roll === roll && c.heave === heave) return c.boxes;
    if (!c) cache.set(car, (c = { boxes: [] }));
    c.x = p.x; c.z = p.z; c.yaw = yaw; c.h = h; c.gf = gf; c.gl = gl;
    c.air = air; c.pitch = pitch; c.roll = roll; c.heave = heave;
    out = c.boxes;
  }
  const sh = car.shape ?? F1_SHAPE;
  for (let k = 0; k < sh.boxes.length; k++) place((out[k] ??= {}), car, sh.boxes[k], sh.local[k]);
  out.length = sh.boxes.length;
  return out;
}

/** The car's HULL in world space (same format as carBoxes), into `out`. */
export function carHull(car, out = {}) {
  const sh = car.shape ?? F1_SHAPE;
  return place(out, car, sh.hull, sh.hullLocal);
}

function place(b, car, def, l) {
  const p = car.position;
  // On the ground: the road under the box, i.e. the height under the car plus the slope out
  // to the box's centre (so two cars on a hill stay level with each other), and the sprung
  // body's heave, pitch and roll on its springs (a few mm to a few cm).
  // In the air: the car's own height (road + air), tilted by its pitch (+ = nose down) and
  // roll (+ = left side up), which are measured from the horizon; the road's slope no longer
  // matters. The box's centre rises or drops, and its height range widens to take in its
  // tilted ends and sides.
  let h = car.height ?? 0, ext = 0;
  if (car.airborne) {
    const sp = Math.sin(car.pitch ?? 0), sr = Math.sin(car.roll ?? 0);
    h += (car.air ?? 0) - sp * l.mx + sr * l.my;
    ext = Math.abs(sp) * l.hx + Math.abs(sr) * l.hy;
  } else {
    const sp = Math.sin(car.pitch ?? 0), sr = Math.sin(car.roll ?? 0);
    h += (car.gradeF ?? 0) * l.mx + (car.gradeL ?? 0) * l.my + (car.heave ?? 0) - sp * l.mx + sr * l.my;
    ext = Math.abs(sp) * l.hx + Math.abs(sr) * l.hy;
  }
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw); // forward; left is (fz, -fx)
  b.cx = p.x + fx * l.mx + fz * l.my;
  b.cz = p.z + fz * l.mx - fx * l.my;
  b.fx = fx; b.fz = fz;
  b.hx = l.hx; b.hy = l.hy;
  b.h0 = h + def.h0 - ext; b.h1 = h + def.h1 + ext;
  b.def = def;
  return b;
}

/** A world box's plan-view corners, as [x, z, x, z, ...]: front left, front right, rear right, rear left. */
export function boxCorners(b, out = new Array(8)) {
  const ax = b.fx * b.hx, az = b.fz * b.hx; // half length along forward
  const bx = b.fz * b.hy, bz = -b.fx * b.hy; // half width along left
  out[0] = b.cx + ax + bx; out[1] = b.cz + az + bz;
  out[2] = b.cx + ax - bx; out[3] = b.cz + az - bz;
  out[4] = b.cx - ax - bx; out[5] = b.cz - az - bz;
  out[6] = b.cx - ax + bx; out[7] = b.cz - az + bz;
  return out;
}

// scratch space for the contact point: a's corners clipped against b (at most 8 points)
const polyA = new Float64Array(16), polyB = new Float64Array(16), cornersA = new Array(8);

/**
 * Overlap of two world boxes (from carBoxes): a separating-axis test over the four plan
 * axes (each box's forward and left) plus their height ranges. Boxes that only touch
 * don't overlap. Returns null, or { depth, nx, nz, px, pz }: how far they overlap along
 * the axis they overlap least on, that axis as the unit normal pointing from a to b
 * (moving b by depth along it separates them), and the contact point: the centre of the
 * area where the two rectangles overlap.
 */
export function boxOverlap(a, b) {
  if (a.h1 <= b.h0 || b.h1 <= a.h0) return null;
  const dx = b.cx - a.cx, dz = b.cz - a.cz;
  let depth = Infinity, nx = 0, nz = 0;
  for (let k = 0; k < 4; k++) {
    const box = k < 2 ? a : b;
    // forward (fx, fz), then left (fz, -fx)
    const ux = k % 2 ? box.fz : box.fx, uz = k % 2 ? -box.fx : box.fz;
    const ra = a.hx * Math.abs(a.fx * ux + a.fz * uz) + a.hy * Math.abs(a.fz * ux - a.fx * uz);
    const rb = b.hx * Math.abs(b.fx * ux + b.fz * uz) + b.hy * Math.abs(b.fz * ux - b.fx * uz);
    const d = dx * ux + dz * uz;
    const o = ra + rb - Math.abs(d);
    if (o <= 0) return null; // a separating axis
    if (o < depth - 1e-9) {
      depth = o;
      const s = d < 0 ? -1 : 1;
      nx = ux * s; nz = uz * s;
    }
  }
  const [px, pz] = overlapCentre(a, b);
  return { depth, nx, nz, px, pz };
}

/** Centre of the area where a and b overlap in plan view: a's rectangle clipped by b's four sides. */
function overlapCentre(a, b) {
  boxCorners(a, cornersA);
  let src = polyA, dst = polyB, n = 4;
  for (let k = 0; k < 8; k++) src[k] = cornersA[k];
  // b's sides: inside where (p − c)·u ≤ half size, for u = ±forward, ±left
  for (let side = 0; side < 4 && n > 0; side++) {
    const s = side < 2 ? 1 : -1;
    const ux = (side % 2 ? b.fz : b.fx) * s, uz = (side % 2 ? -b.fx : b.fz) * s;
    const lim = side % 2 ? b.hy : b.hx;
    let m = 0;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const x0 = src[2 * k], z0 = src[2 * k + 1], x1 = src[2 * j], z1 = src[2 * j + 1];
      const d0 = (x0 - b.cx) * ux + (z0 - b.cz) * uz - lim, d1 = (x1 - b.cx) * ux + (z1 - b.cz) * uz - lim;
      if (d0 <= 0) { dst[2 * m] = x0; dst[2 * m + 1] = z0; m++; }
      if ((d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0)) {
        const t = d0 / (d0 - d1);
        dst[2 * m] = x0 + (x1 - x0) * t; dst[2 * m + 1] = z0 + (z1 - z0) * t; m++;
      }
    }
    [src, dst] = [dst, src];
    n = m;
  }
  if (n === 0) return [(a.cx + b.cx) / 2, (a.cz + b.cz) / 2]; // only rounding left between them
  // area-weighted centroid; the plain average of the points if the area is next to nothing
  let area = 0, sx = 0, sz = 0, ax = 0, az = 0;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    const x0 = src[2 * k], z0 = src[2 * k + 1], x1 = src[2 * j], z1 = src[2 * j + 1];
    const cr = x0 * z1 - x1 * z0;
    area += cr; sx += (x0 + x1) * cr; sz += (z0 + z1) * cr;
    ax += x0; az += z0;
  }
  if (Math.abs(area) < 1e-9) return [ax / n, az / n];
  return [sx / (3 * area), sz / (3 * area)];
}
