// The 2026 car's bodywork and mechanical parts as geometry, one builder per component
// (src/car.js assembles them into the part hierarchy). An original design to the 2026
// technical regulations: 3.4 m wheelbase, a narrower car, a smaller front wing inside
// Y = 900 mm with active-aero flaps, no beam wing, a flatter floor with a smaller
// diffuser, narrower 18-inch tyres and the halo.
//
// Every builder returns geometry in the car body frame (+Z forward, +Y up, +X left,
// metres, the origin on the ground under the car's centre), transforms baked in, so the
// liveries and decals (which paint by local position) read the same on every part and the
// AI cars can merge a part's meshes into one per material. The body shapes come from the
// team's `shape` tables (DEFAULT_SHAPE in car.js, overridden per team), resampled as smooth
// curves, so each team's silhouette carries over.
import * as THREE from 'three/webgpu';
import { roundedSection, tubeGeometry } from './geometry.js';
import {
  tableCurve, stations, smoothLoft, domeRings, scaleRing, bevelPlate, aerofoil, wingRing, sweep, ellipse,
  roundedBox, podSection, latheShell, discFacing, tyreGeometry, mergeGeometries,
} from './carGeometry.js';

/** How finely the car is built: the High profile, or Low (src/quality.js MOBILE). */
export function bodyDetail(low) {
  return low
    ? { low, ring: 20, step: 0.16, span: 6, foil: 12, tube: 6, tyre: 36, tyreRows: 0.5, plate: 1 }
    : { low, ring: 40, step: 0.065, span: 14, foil: 22, tube: 10, tyre: 64, tyreRows: 0.8, plate: 3 };
}

/**
 * Where the long monocoque table is cut into parts (z, m): the nose ahead of the front
 * bulkhead, the survival cell back to the firewall, the engine bay (its lower skin goes
 * with the engine cover), and the gearbox casing with the rear crash structure behind.
 */
export const CUTS = { nose: 2.0, firewall: -0.5, gearbox: -1.25 };

/** Visual tyre widths: the 2026 tyres are narrower (the physics keeps CAR_DIMS). */
export const TYRE_WIDTH = { front: 0.28, rear: 0.375 };
const RIM_FRAC = 0.65; // the 18-inch rim's bead radius as a share of the tyre's

/**
 * The front wing. span: the half-span to the endplate's inner face; with the 12 mm
 * endplate, its top turned out by `curl`, its outer face is at most Y = 897 mm, inside the
 * 2026 limit of 900 (C3.10). Each half hinges off the neutral centre section at `hinge`; the
 * pivot is where it would bend in a hit.
 */
export const FRONT_WING = { curl: 0.02, span: 0.865, hinge: 0.3, pivotY: 0.1, pivotZ: 2.62, centreY: 0.13, plate: 0.012 };
export const REAR_WING = { span: 0.5, pivot: [0, 0.95, -2.45], plate: 0.01 };

const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (k) => {
  const t = Math.min(1, Math.max(0, k));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- body shells

/** A monocoque-table section as a ring (z, width, height, centre y). */
function monoRing(S, [z, w, h, y], n) {
  return roundedSection(w, h, n, S.monocoquePower, y, S.monocoqueFlat).map(([x, yy]) => [x, yy, z]);
}

/**
 * The monocoque table as a curve z -> [z, width, height, centre y], with the nose's last
 * half metre dipping so its tip sits down on the front wing's main plane (the 2026 nose
 * meets the wing; the team tables give the nose's line above it).
 */
const NOSE_DIP = { from: 2.45, wingTop: 0.094 };
function monoCurve(S) {
  const f = tableCurve(S.monocoque);
  const [zt, , ht, yt] = S.monocoque[0];
  const dip = Math.max(0, yt - (ht / 2) * (1 - S.monocoqueFlat) - NOSE_DIP.wingTop);
  return (z) => {
    const r = f(z);
    if (z > NOSE_DIP.from) r[3] -= dip * smooth((z - NOSE_DIP.from) / (zt - NOSE_DIP.from));
    return r;
  };
}

/** The monocoque table between z0 (front) and z1, as a smooth shell. tip: round off the front. */
export function monocoqueShell(S, z0, z1, D, { tip = false, capStart = true, capEnd = true } = {}) {
  const f = monoCurve(S);
  let rings = stations(z0, z1, D.step).map((z) => monoRing(S, f(z), D.ring));
  if (tip) rings = [...domeRings(rings[0], 1, 0.035).reverse(), ...rings];
  return smoothLoft(rings, { capStart, capEnd });
}

/** The monocoque section (z, width, height, centre y) at z. */
export function monoAt(S, z) {
  return monoCurve(S)(z);
}

/**
 * The ring of an opening (sidepod inlet, airbox) kept at least `lip` inside the shell's
 * front ring, point by point along the rays from the opening's centre.
 */
function fitInside(open, shell, c, lip) {
  return open.map((p, i) => {
    const s = shell[i];
    const dp = Math.hypot(p[0] - c[0], p[1] - c[1]), ds = Math.hypot(s[0] - c[0], s[1] - c[1]);
    const k = dp > ds - lip ? Math.max(0.3 * ds, ds - lip) / dp : 1;
    return [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, p[2]];
  });
}

/**
 * A shell with an open mouth at its front: a rounded lip rolls from the opening forward and
 * out onto the shell's first ring. Returns { shell, duct, mouth }: the outer skin (open at
 * the front), the dark duct running back from the mouth to depth `depth` (facing inwards,
 * closed at its end) and the mouth's ring at the shell's front z.
 */
function mouthShell(body, open, depth, shrink, { tail = null, tailOpen = false, deform = null } = {}) {
  const z0 = body[0][0][2];
  const lipIn = open.map(([x, y]) => [x, y, z0 + 0.006]);
  const lipMid = body[0].map((p, i) => [lerp(p[0], open[i][0], 0.45), lerp(p[1], open[i][1], 0.45), z0 + 0.012]);
  const bend = (rings) => (deform ? rings.map((r) => r.map(deform)) : rings);
  const rings = [lipIn, lipMid, ...body];
  if (tail) rings.push(...tail);
  const shell = smoothLoft(bend(rings), { capStart: false, capEnd: !tailOpen });
  const back = scaleRing(open.map(([x, y]) => [x, y, z0 - depth]), shrink);
  const duct = smoothLoft(bend([lipIn, open.map(([x, y]) => [x, y, z0 - 0.03]), back]), { inward: true, capStart: false });
  return { shell, duct, mouth: open.map(([x, y]) => [x, y, z0]) };
}

/**
 * A 2026 sidepod section (left side +1, right -1) from a sidepod table row [z, width,
 * height, centre y, centre x, undercut]: the top falls away outboard (the downwash), the
 * shoulder is the table's superellipse, and below it the flank scoops in, concave, down to
 * the floor (undercut 0..1: how far in), so the pod sits on the floor. reach 0..1: how far
 * down to the floor the section goes (none at the inlet, which overhangs the floor).
 */
function podRing([z, w, h, y, x, under], n, power, side, reach = 1) {
  const inner = x - (side * w) / 2;
  const U = Math.min(0.85, Math.max(0.6, under * 1.35));
  const drop = lerp(h / 2, y - SIDEPOD_FLOOR, reach); // from the centre down (to the floor)
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    let px = Math.sign(c) * Math.pow(Math.abs(c), 2 / power) * (w / 2) + x;
    let py;
    if (s >= 0) {
      py = y + Math.pow(s, 2 / power) * (h / 2);
      py -= 0.16 * h * s * Math.max(0, (px - inner) * side / w); // the top falling outboard
    } else {
      const t = -s;
      py = y - Math.pow(t, 2 / power) * drop;
      px = inner + (px - inner) * (1 - U * Math.pow(t, 0.45));
    }
    pts.push([px, py, z]);
  }
  return pts;
}
const SIDEPOD_FLOOR = 0.1;

/**
 * A sidepod shell (side +1 left, -1 right), its inlet duct and the radiator inside it.
 * The inlet's lip rolls into the sidepod's front; through it the radiator core can be
 * seen, set back and leaning rearwards as it is on the real car.
 */
export function sidepod(S, side, D) {
  const f = tableCurve(S.sidepod);
  const rows = S.sidepod;
  const zf = rows[0][0];
  const ring = (r) => podRing([r[0], r[1], r[2], r[3], r[4] * side, r[5]], D.ring, S.sidepodPower, side, smooth((zf - r[0]) / 0.42));
  const body = stations(zf, rows.at(-1)[0], D.step).map((z) => ring(f(z)));
  const I = S.sidepodInlet;
  const c = [I.x * side, I.y];
  const z0 = body[0][0][2];
  const open = fitInside(podSection(I.w, I.h, D.ring, I.power, c[0], c[1], side, 0).map(([x, y]) => [x, y, z0]), body[0], c, 0.014);
  // the inlet's upper lip overhangs its lower one
  const lipLow = I.y - I.h / 2;
  const rake = ([x, y, z]) => {
    const front = smooth((z - (z0 - 0.3)) / 0.3);
    return [x, y, z - front * 0.045 * (1 - smooth((y - lipLow) / I.h))];
  };
  const { shell, duct } = mouthShell(body, open, 0.24, 0.86, { tail: domeRings(body.at(-1), -1, 0.05), deform: rake });
  // radiator core: filling the duct a little way behind the inlet, leaning back
  const [, w, h, y, x] = f(z0 - 0.2);
  const rad = roundedBox(I.w * 0.95, I.h * 0.92, 0.05, 0.008, 12);
  rad.applyMatrix4(new THREE.Matrix4().makeRotationX(-0.3).setPosition(c[0], c[1], z0 - 0.17));
  return { shell, duct, radiator: rad, mount: [side * (x - w / 2), y - h * 0.3, z0 - 0.3] };
}

/**
 * The engine cover: airbox above the driver's head flowing into the spine, with the
 * airbox mouth and a cooling outlet at its tail. Also the engine bay's lower skin (the
 * monocoque table from the firewall back to the gearbox), which comes off with it.
 */
export function engineCover(S, D) {
  const f = tableCurve(S.engineCover);
  const rows = S.engineCover;
  const ring = (r) => roundedSection(r[1], r[2], D.ring, S.engineCoverPower, r[3]).map(([x, y]) => [x, y, r[0]]);
  const body = stations(rows[0][0], rows.at(-1)[0], D.step).map((z) => ring(f(z)));
  const A = S.airbox;
  const open = fitInside(roundedSection(A.w, A.h, D.ring, A.power, A.y).map(([x, y]) => [x, y, body[0][0][2]]), body[0], [0, A.y], 0.012);
  // the cannon: the cover's tail closing into a round cooling outlet that stands out
  // behind it, with a rolled lip and a dark duct inside
  const last = body.at(-1);
  const zt = last[0][2];
  const [, lw, lh, ly] = f(zt);
  const cw = Math.min(lw * 0.95, 0.11), chh = Math.min(lh * 0.8, 0.085);
  const cy = Math.max(ly, EXHAUST.y + EXHAUST.r + chh / 2 + 0.006); // above the exhaust
  const barrel = (z, k) => ellipse(cw * k, chh * k, D.ring).map(([x, y]) => [x, cy + y, z]);
  const tail = [barrel(zt - 0.035, 1.02), barrel(zt - 0.075, 1), barrel(zt - 0.085, 0.93)];
  const { shell, duct } = mouthShell(body, open, 0.14, 0.8, { tail, tailOpen: true });
  const outlet = smoothLoft([barrel(zt - 0.085, 0.93), barrel(zt - 0.06, 0.86), barrel(zt + 0.08, 0.6)], { inward: true, capStart: false });
  const skin = monocoqueShell(S, CUTS.firewall, CUTS.gearbox, D, { capStart: false, capEnd: false });
  const fin = S.fin ? bevelPlate(S.fin, 0.01, 'x', 0, D.plate) : null;
  return { shell, dark: mergeGeometries([duct, outlet]), skin, fin };
}

// ---------------------------------------------------------------- cockpit, halo

/** Cockpit opening (an ellipse in x, z, cut through the chassis top) and its tub's floor. */
export const COCKPIT = { a: 0.2, b: 0.42, z: 0.1, rim: 0.7, floor: 0.42, tub: 1.45 };

/** The cockpit tub (walls and floor), its carbon rim and the padded headrest round the driver's helmet. */
export function cockpit(D) {
  const C = COCKPIT;
  const n = D.low ? 24 : 40;
  const opening = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [Math.cos(a) * C.a, C.z + Math.sin(a) * C.b];
  });
  // the walls drop from the opening and widen under its lip (TUB wider), as a real tub does, so
  // the driver's elbows and hands have room beside the wheel and show through the opening
  const ring = (y, k) => opening.map(([x, z]) => [x * k, y, z]);
  const walls = smoothLoft([ring(C.rim + 0.01, 1), ring(C.rim - 0.035, C.tub), ring(C.floor, C.tub)], { inward: true, capStart: false, capEnd: true });
  const rimPts = opening.map(([x, z]) => [x * 1.04, C.rim, (z - C.z) * 1.02 + C.z]);
  const rim = tubeGeometry([...rimPts, rimPts[0]], 0.016, D.low ? 4 : 6);
  // headrest: a padded U from beside the driver's shoulders round behind the helmet
  const headrest = sweep(
    [[0.165, 0.69, 0.06], [0.17, 0.72, -0.12], [0.1, 0.735, -0.235], [0, 0.74, -0.255], [-0.1, 0.735, -0.235], [-0.17, 0.72, -0.12], [-0.165, 0.69, 0.06]],
    roundedSection(0.06, 0.075, D.low ? 8 : 12, 2.6),
    { samples: D.low ? 10 : 20 },
  );
  return { walls, rim, headrest };
}

/** The halo: a faired titanium hoop round the cockpit and its slim centre pillar. */
export function halo(D) {
  const y = 0.88;
  const loop = [
    [-0.3, 0.6, -0.42], [-0.315, 0.76, -0.27], [-0.3, y, -0.03], [-0.2, y + 0.022, 0.21],
    [0, y + 0.032, 0.32], [0.2, y + 0.022, 0.21], [0.3, y, -0.03], [0.315, 0.76, -0.27], [0.3, 0.6, -0.42],
  ];
  const n = D.low ? 8 : 16;
  // the hoop: round at its rear feet, its top faired into a wide, flat teardrop (the aero
  // fairing teams clip over the titanium) that is widest over the driver's head
  const fairing = (t) => {
    const k = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.12) / 0.76)));
    const w = 0.056 + 0.05 * k, h = 0.042 - 0.012 * k;
    return ellipse(w, h, n).map(([u, v]) => [u, v + (v < 0 ? 0.25 * v * k : 0)]);
  };
  const hoop = sweep(loop, fairing, { samples: D.low ? 18 : 44 });
  // the pillar: narrow seen from the cockpit, deeper along the car, flaring at its foot
  const pillar = sweep([[0, y + 0.028, 0.3], [0, 0.8, 0.45], [0, 0.66, 0.6]], (t) => ellipse(0.03 + 0.035 * t * t, 0.05, n), { samples: D.low ? 6 : 12 });
  return mergeGeometries([hoop, pillar]);
}

// ---------------------------------------------------------------- floor

/** Floor half-outlines in plan (x, z), left side; mirrored for the right. */
const FLOOR = {
  y: 0.075, t: 0.02,
  // the centre plate, from the leading edge (its bib under the nose) to the diffuser throat
  centre: [[0.25, 1.28], [0.55, 1.1], [0.68, 0.9], [0.72, 0.5], [0.72, -0.6], [0.68, -0.95], [0.56, -1.2], [0.5, -1.32]],
  // the edge (outboard of the centre plate) that tears off in a hit
  edge: [[0.55, 1.1], [0.8, 0.95], [0.85, 0.5], [0.85, -0.6], [0.78, -0.95], [0.62, -1.2], [0.55, -1.32], [0.5, -1.32], [0.56, -1.2], [0.68, -0.95], [0.72, -0.6], [0.72, 0.5], [0.68, 0.9]],
  throat: -1.32, tail: -2.42, // the diffuser, from the throat to its exit
};

/** The floor's centre plate, the plank under it and the fences under its leading edge. */
export function floorCentre(D) {
  const half = FLOOR.centre;
  const outline = [...half, ...half.map(([x, z]) => [-x, z]).reverse()];
  const parts = [bevelPlate(outline, FLOOR.t, 'y', FLOOR.y, D.plate)];
  // the plank (skid block) along the middle underneath
  parts.push(bevelPlate([[0.15, 1.2], [-0.15, 1.2], [-0.15, -1.0], [0.15, -1.0]], 0.01, 'y', 0.06, 1));
  // fences: 2026 floors are flatter, with smaller tunnels: two fences a side
  for (const s of [1, -1]) {
    for (const x of [0.38, 0.52]) parts.push(bevelPlate([[1.2, 0.072], [0.5, 0.072], [0.55, 0.03], [1.08, 0.036]], 0.008, 'x', s * x, 1));
  }
  return mergeGeometries(parts);
}

/** A floor edge (side +1 left, -1 right): its outer plate, the edge wing curling up along it and the board on its leading edge. */
export function floorEdge(side, D) {
  const outline = FLOOR.edge.map(([x, z]) => [x * side, z]);
  const parts = [bevelPlate(side > 0 ? outline : outline.reverse(), FLOOR.t, 'y', FLOOR.y, D.plate)];
  // the edge wing: a thin scroll along the floor's edge, curling up and outwards, tallest
  // ahead of the rear wheels
  const n = D.low ? 6 : 12;
  const scroll = (t) => {
    const hgt = 0.03 + 0.03 * Math.sin(Math.PI * Math.min(1, t * 1.15));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 0.5;
      pts.push([0.028 * (1 - Math.cos(a)), hgt * Math.sin(a)]);
    }
    const inner = pts.map(([u, v]) => [u - 0.005 * Math.sin((v / hgt) * Math.PI * 0.5), v + 0.005 * (1 - v / hgt)]).reverse();
    return [...pts, ...inner].map(([u, v]) => [side * u, v]);
  };
  parts.push(sweep([[side * 0.832, 0.088, 0.9], [side * 0.838, 0.09, 0.2], [side * 0.835, 0.092, -0.4], [side * 0.8, 0.094, -0.82]], scroll, { samples: D.low ? 8 : 20 }));
  // the 2026 wheel wake control board ahead of the sidepod: a tall, curved vane turning the
  // front wheels' wake in towards the car (its leading edge outboard of its trailing edge)
  const board = bevelPlate([[1.08, 0.088], [0.64, 0.088], [0.61, 0.2], [0.64, 0.31], [0.72, 0.35], [0.88, 0.31], [1.0, 0.22], [1.08, 0.15]], 0.008, 'x', side * 0.66, D.plate);
  const bp = board.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setX(i, bp.getX(i) + side * 0.065 * smooth((bp.getZ(i) - 0.61) / 0.47) ** 1.5);
  board.computeBoundingBox();
  parts.push(board);
  return { geo: mergeGeometries(parts), mount: [side * 0.72, FLOOR.y, 0.1] };
}

/** The diffuser: its roof ramping up from the throat to the exit, side walls, strakes and the floor strip outboard of it. */
export function diffuser(D) {
  const roofY = (z) => FLOOR.y - 0.005 + 0.21 * Math.pow(Math.min(1, Math.max(0, (FLOOR.throat - z) / (FLOOR.throat - FLOOR.tail))), 1.5);
  const zs = stations(FLOOR.throat, FLOOR.tail, D.low ? 0.2 : 0.08);
  const roof = smoothLoft(zs.map((z) => roundedSection(1.0, 0.012, 16, 10, roofY(z)).map(([x, y]) => [x, y, z])));
  const wall = (k) => [[FLOOR.throat + 0.02, FLOOR.y - 0.01], ...zs.slice().reverse().map((z) => [z, roofY(z) * k + (FLOOR.y - 0.01) * (1 - k)]).reverse(), [FLOOR.tail, FLOOR.y - 0.01]];
  const parts = [roof];
  for (const s of [1, -1]) {
    const outer = bevelPlate(wall(1.02), 0.012, 'x', s * 0.505, D.plate);
    const op = outer.attributes.position;
    const len = FLOOR.throat - FLOOR.tail;
    for (let i = 0; i < op.count; i++) op.setX(i, op.getX(i) + s * 0.045 * Math.max(0, (FLOOR.throat - op.getZ(i)) / len) ** 2);
    outer.computeBoundingBox();
    parts.push(outer);
    parts.push(bevelPlate(wall(0.8), 0.008, 'x', s * 0.25, 1));
    const strip = [[0.5, FLOOR.throat], [0.55, FLOOR.throat], [0.53, -2.3], [0.5, -2.3]].map(([x, z]) => [x * s, z]);
    parts.push(bevelPlate(s > 0 ? strip : strip.reverse(), FLOOR.t, 'y', FLOOR.y, 1));
  }
  parts.push(bevelPlate(wall(0.7), 0.008, 'x', 0, 1));
  return mergeGeometries(parts);
}

// ---------------------------------------------------------------- wings

/**
 * The front wing's elements as functions of span position x: { z, y, chord, t, camber,
 * angle } (z, y: the chord's centre). 0 main plane, 1 first flap (fixed), 2 and 3 the
 * active-aero flaps (the 2026 two-element flap). Each element starts just above and ahead of
 * the trailing edge of the one before, so the slot gaps between them stay open across the
 * span. Inboard (the neutral section under the nose) they lie low and flat; outboard they
 * turn up steeper, element by element, and sweep back into the endplates (sweep: the team's
 * frontWingSweep, how much they rise).
 */
export function frontElements(sweepK = 1) {
  const F = FRONT_WING;
  const out = (x) => smooth((Math.abs(x) - 0.24) / 0.6) * sweepK; // 0 inboard .. 1 at the tips
  const tip = (x) => smooth((Math.abs(x) - F.span + 0.12) / 0.12); // the last few cm before the endplate
  const gap = 0.011, overlap = 0.018;
  const at = (x) => {
    const t = out(x), u = tip(x);
    const els = [];
    // the main plane: its leading edge sweeps back and curls up into the endplate's foot
    let le = { z: 2.965 - 0.045 * t * t, y: 0.068 + 0.012 * t + 0.025 * u };
    const spec = [
      { chord: 0.3 - 0.03 * t, a: 0.03 + 0.12 * t + 0.1 * u, th: 0.075, camber: 0.07 },
      { chord: 0.17 - 0.01 * t, a: 0.15 + 0.32 * t + 0.1 * u, th: 0.09, camber: 0.075 },
      { chord: 0.14 - 0.02 * t, a: 0.25 + 0.42 * t + 0.12 * u, th: 0.09, camber: 0.075 },
      { chord: 0.115 - 0.025 * t, a: 0.35 + 0.48 * t + 0.14 * u, th: 0.09, camber: 0.07 },
    ];
    for (const e of spec) {
      const ca = Math.cos(e.a), sa = Math.sin(e.a);
      els.push({ z: le.z - (e.chord / 2) * ca, y: le.y + (e.chord / 2) * sa, chord: e.chord, t: e.th, camber: e.camber, angle: e.a });
      // the next element's leading edge: tucked over this one's trailing edge
      le = { z: le.z - e.chord * ca + overlap, y: le.y + e.chord * sa + gap };
    }
    return els;
  };
  return [0, 1, 2, 3].map((k) => (x) => at(x)[k]);
}

/** One wing element across the span stations xs: elem(x) -> { z, y, chord, t, camber, angle }. */
export function wingElement(xs, elem, D) {
  const e0 = elem(xs[0]);
  const foil = aerofoil(1, e0.t, e0.camber, D.foil);
  return smoothLoft(xs.map((x) => {
    const e = elem(x);
    return wingRing(foil, x, e.z, e.y, e.angle, e.chord);
  }));
}

/** Span stations from a to b, n intervals. */
export const spanStations = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

/**
 * The pivot of an active-aero flap pack: on the leading edge of its first element at span
 * position x (the flaps open about it, trailing edges dropping, in straight-line mode).
 */
export function flapPivot(elem, x) {
  const e = elem(x);
  return [x, e.y - (e.chord / 2) * Math.sin(e.angle), e.z + (e.chord / 2) * Math.cos(e.angle)];
}

/** Small fairings joining the nose's underside to the front wing's main plane. */
export function nosePylons(S, D) {
  const f = monoCurve(S);
  const parts = [];
  for (const x of [-0.05, 0.05]) {
    const top = (z) => { const [, , h, y] = f(z); return y - h / 2 + 0.01; };
    parts.push(bevelPlate([[2.88, 0.085], [2.66, 0.1], [2.66, top(2.66)], [2.88, top(2.88)]], 0.01, 'x', x, D.plate));
  }
  return mergeGeometries(parts);
}

/**
 * Rear wing: the main plane and the two-element flap (the 2026 three-element wing, no beam
 * wing below), across its span, the tips curving down into the endplates. Each flap starts
 * just above and ahead of the trailing edge before it, so the slot gaps stay open; in
 * straight-line mode the flap pair swings up about its leading edge (flapAt: its first
 * element, for the pivot), opening the gap under it.
 */
export function rearElements(S, D) {
  const R = S.rearWing;
  const span = REAR_WING.span;
  const xs = spanStations(-span, span, D.low ? 8 : 18);
  const droop = (x) => Math.max(0, (Math.abs(x) - 0.33) / 0.17) ** 2;
  const spec = [
    { chord: R.mainChord, a: 0.12, th: 0.11, camber: 0.07, drop: 0.075 },
    { chord: R.flapChord * 0.85, a: 0.46, th: 0.1, camber: 0.07, drop: 0.05 },
    { chord: R.flapChord * 0.6, a: 0.78, th: 0.1, camber: 0.06, drop: 0.03 },
  ];
  const at = (x) => {
    const els = [];
    let le = { z: -2.22, y: R.mainY - 0.02 };
    for (const e of spec) {
      const ca = Math.cos(e.a), sa = Math.sin(e.a), y = le.y - e.drop * droop(x);
      els.push({ z: le.z - (e.chord / 2) * ca, y: y + (e.chord / 2) * sa, chord: e.chord, t: e.th, camber: e.camber, angle: e.a });
      le = { z: le.z - e.chord * ca + 0.02, y: le.y + e.chord * sa + 0.013 };
    }
    return els;
  };
  const el = (k) => (x) => at(x)[k];
  return { main: wingElement(xs, el(0), D), flap: mergeGeometries([wingElement(xs, el(1), D), wingElement(xs, el(2), D)]), flapAt: el(1) };
}

/** The swan-neck pylons from the crash structure, hooking over the rear wing's main plane. */
export function rearMount(D) {
  const neck = [[-2.32, 0.34], [-2.44, 0.34], [-2.52, 0.62], [-2.5, 0.99], [-2.36, 0.99], [-2.4, 0.95], [-2.44, 0.62]];
  return mergeGeometries([-0.06, 0.06].map((x) => bevelPlate(neck, 0.016, 'x', x, D.plate)));
}

/** A wing endplate (outline in z, y) at x, with a rounded rim. */
/** A closed outline (2D points) resampled as a smooth curve through its points: n points. */
export function smoothOutline(pts, n) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([a, b]) => new THREE.Vector3(a, b, 0)), true, 'centripetal');
  return curve.getSpacedPoints(n).slice(0, n).map((p) => [p.x, p.y]);
}

export function endplate(outline, x, t, D, curl = 0) {
  const g = bevelPlate(smoothOutline(outline, D.low ? 24 : 56), t, 'x', x, D.plate);
  if (!curl) return g;
  // the top edge turned outwards (curl: how far, m, at the top)
  const ys = outline.map((p) => p[1]);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const k = smooth((pos.getY(i) - (y0 + (y1 - y0) * 0.55)) / ((y1 - y0) * 0.45));
    pos.setX(i, pos.getX(i) + Math.sign(x) * curl * k * k);
  }
  g.computeBoundingBox();
  return g;
}

// ---------------------------------------------------------------- mechanical

/** The power unit (V6, turbo, energy store), hidden under the engine cover and the engine bay's skin. */
export function powerUnit(D) {
  const n = D.low ? 8 : 12;
  const box = (w, h, d, x, y, z, rz = 0) => roundedBox(w, h, d, 0.02, n).applyMatrix4(new THREE.Matrix4().makeRotationZ(rz).setPosition(x, y, z));
  return mergeGeometries([
    box(0.3, 0.14, 0.56, 0, 0.27, -0.86), // crankcase
    box(0.13, 0.2, 0.52, 0.1, 0.42, -0.86, -0.5), // cylinder banks
    box(0.13, 0.2, 0.52, -0.1, 0.42, -0.86, 0.5),
    box(0.16, 0.16, 0.18, 0, 0.42, -1.2), // turbo and compressor
    box(0.2, 0.1, 0.34, 0, 0.6, -0.8), // plenum
  ]);
}

/** The exhaust's tailpipe: centre height and radius (m). */
const EXHAUST = { y: 0.37, r: 0.04 };

/** The gearbox casing and rear crash structure (the monocoque table's tail) and the exhaust's tailpipe. */
export function gearbox(S, D) {
  const casing = monocoqueShell(S, CUTS.gearbox, S.monocoque.at(-1)[0], D, { capStart: false });
  const E = EXHAUST;
  const pipe = tubeGeometry([[0, E.y, -2.3], [0, E.y, -2.53]], E.r, D.low ? 8 : 14);
  const bore = discFacingZ(E.r - 0.008, -2.525, D.low ? 8 : 14, [0, E.y]);
  return { casing, pipe, bore };
}

/** A flat disc facing -z at z, centred on (x, y). */
function discFacingZ(r, z, seg, [cx, cy]) {
  const g = discFacing(r, 0, -1, seg);
  return g.applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(cx, cy, z));
}

/** The FIA rain light on the crash structure. */
export function rainLight(S) {
  const [z, , , y] = S.monocoque.at(-1);
  return roundedBox(0.09, 0.045, 0.018, 0.006, 8).translate(0, y, z - 0.008);
}

/**
 * A rear endplate's edge trim: a rounded bead over its rim along the leading edge and the top
 * (the trailing edge carries the LED strip), in a contrasting colour so the plate reads as a shape,
 * not a dark blob.
 */
export function endplateTrim(outline, x, t, D) {
  const pts = smoothOutline(outline, D.low ? 24 : 56);
  const ys = pts.map((p) => p[1]);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const zBack = Math.min(...pts.map((p) => p[0]));
  const on = pts.map((p) => p[1] > y0 + (y1 - y0) * 0.3 && p[0] > zBack + 0.03); // clear of the LED strip on the trailing edge
  // the run of points on the trim, starting after a point off it
  const start = on.findIndex((v, i) => v && !on[(i - 1 + on.length) % on.length]);
  const run = [];
  for (let k = 0; k < pts.length; k++) {
    const i = (start + k) % pts.length;
    if (!on[i]) break;
    run.push([x, pts[i][1], pts[i][0]]);
  }
  return tubeGeometry(run, t / 2 + 0.0025, D.low ? 4 : 6);
}

/** LED strips on the trailing edges of the rear wing endplates (rain lights since 2024). */
export function endplateLight(S, x) {
  const pts = S.rearEndplate;
  const zMin = Math.min(...pts.map((p) => p[0]));
  const back = pts.filter((p) => p[0] < zMin + 0.05);
  const y0 = Math.min(...back.map((p) => p[1])), y1 = Math.max(...back.map((p) => p[1]));
  return roundedBox(0.006, (y1 - y0) * 0.5, 0.012, 0.002, 8).translate(x, (y0 + y1) / 2, zMin + 0.004);
}

/** T-cam on the airbox and a camera pod on each side of the nose. */
export function cameras(S, D) {
  const tcam = roundedBox(0.11, 0.032, 0.075, 0.01, D.low ? 8 : 12).translate(0, 1.07, -0.33);
  const [, w, h, y] = monoAt(S, 2.3);
  const pods = mergeGeometries([1, -1].map((s) => roundedBox(0.03, 0.028, 0.085, 0.01, 8).translate(s * (w / 2 + 0.008), y + h * 0.18, 2.3)));
  return { tcam, pods };
}

// ---------------------------------------------------------------- wheels and suspension

/** A wheel's tyre (and a coarse one for the far level of detail), in the wheel's own frame (axle along x). */
export function tyre(r, w, D) {
  // the far one is closed over the rim on both faces, so it needs no rim or cover drawn
  const rr = r * RIM_FRAC, x = (w / 2) * 0.93;
  const far = mergeGeometries([tyreGeometry(r, w, RIM_FRAC, 20, 0.3), discFacing(rr, x, 1, 20), discFacing(rr, -x, -1, 20)]);
  return { near: tyreGeometry(r, w, RIM_FRAC, D.tyre, D.tyreRows), far };
}

/**
 * A wheel's spinning parts (wheel frame, sx: the side its outer face is on): the rim's
 * barrel and nut, the aero cover on its outer face, and the brake disc. And the parts that
 * steer but don't spin: the brake duct drum on its inner face, and the upright.
 */
export function wheelParts(r, w, sx, D) {
  const hw = w / 2, rr = r * RIM_FRAC, seg = D.low ? 20 : 40;
  const barrel = latheShell([[-hw * 0.96, rr], [-hw * 0.9, rr * 0.97], [hw * 0.9, rr * 0.97], [hw * 0.96, rr]], seg);
  const lipPts = [[hw * 0.96, rr], [hw * 0.985, rr * 1.02], [hw * 0.96, rr * 1.04]].map(([x, rad]) => [x * sx, rad]);
  const lip = latheShell(sx > 0 ? lipPts : lipPts.reverse(), seg);
  const nut = discFacing(rr * 0.12, sx * hw * 0.95, sx, 12);
  const cover = discFacing(rr * 0.99, sx * hw * 0.93, sx, seg);
  // brake disc: a thick annulus inside the drum (thicker carbon discs on the front)
  const t = 0.032, x0 = -sx * hw * 0.5;
  const disc = latheShell([[x0 - t / 2, r * 0.3], [x0 - t / 2, r * 0.44], [x0 + t / 2, r * 0.44], [x0 + t / 2, r * 0.3], [x0 - t / 2, r * 0.3]], D.low ? 16 : 28);
  // brake duct drum: covers the inner face, round the disc and caliper
  const xi = -sx * hw * 0.96, xo = -sx * hw * 0.25;
  const drum = mergeGeometries([
    latheShell(sx > 0 ? [[xi, rr * 0.92], [xo, rr * 0.92]] : [[xo, rr * 0.92], [xi, rr * 0.92]], seg),
    discFacing(rr * 0.92, xi, -sx, seg),
  ]);
  const upright = roundedBox(0.05, 0.26, 0.09, 0.012, 8).translate(-sx * hw * 0.62, 0.01, -0.01);
  return { rim: mergeGeometries([barrel, lip, nut]), cover, disc, drum, upright };
}

/**
 * A brake duct's inlet on the inboard face of a wheel (wheel frame, sx: the side the wheel's
 * outer face is on): a scoop facing forward low on the drum (front), and on the rear the
 * scoop plus the fence and winglets on top of the duct. Steers with the wheel.
 */
export function brakeDuct(r, w, sx, front, D) {
  const hw = w / 2, rr = r * RIM_FRAC, n = D.low ? 8 : 14;
  const x = -sx * (hw * 0.96 + (front ? 0.03 : 0.035));
  const mw = front ? 0.06 : 0.07, mh = front ? 0.1 : 0.12;
  const y = front ? -0.04 : -0.07, z0 = front ? rr * 0.92 : rr * 0.85, z1 = 0.0;
  // the scoop: an elliptical mouth facing forward, narrowing back into the drum
  const ring = (z, k) => ellipse(mw * k, mh * k, n).map(([u, v]) => [x + u, y + v, z]);
  const outer = smoothLoft([ring(z0, 1), ring(z0 - 0.04, 1.02), ring(z1 + 0.02, 0.75), ring(z1, 0.5)], { capStart: false });
  const inner = smoothLoft([ring(z0, 1), ring(z0 - 0.05, 0.8)], { inward: true, capStart: false });
  const parts = [outer, inner];
  if (!front) {
    // a fence on top of the duct and two short winglets off it, inboard of the tyre
    const fx = -sx * (hw * 0.96 + 0.05);
    parts.push(bevelPlate([[0.16, 0.12], [-0.12, 0.1], [-0.16, 0.2], [-0.04, 0.26], [0.12, 0.24]], 0.008, 'x', fx, 1));
    const xs = [-sx * hw * 0.96, -sx * (hw * 0.96 + 0.1)];
    for (const [yy, zz, a] of [[0.2, 0.0, 0.25], [0.26, -0.06, 0.45]]) {
      const foil = aerofoil(1, 0.1, 0.05, D.low ? 8 : 12);
      parts.push(smoothLoft(xs.map((xx) => wingRing(foil, xx, zz, yy, a, 0.12))));
    }
  }
  return mergeGeometries(parts);
}

/** A point on the side of the monocoque table's section at z: k from -1 (bottom) to 1 (top). */
function chassisSide(S, f, z, k, sx, inset) {
  const [, w, h, y] = f(z);
  const p = S.monocoquePower / 2;
  const flat = k < 0 ? 1 - S.monocoqueFlat : 1;
  const kk = Math.min(0.98, Math.abs(k));
  const half = (w / 2) * Math.pow(1 - Math.pow(kk, p), 1 / p);
  return [sx * (half - inset), y + Math.sign(k) * kk * (h / 2) * flat, z];
}

/**
 * One corner's suspension on the sprung body (car frame): carbon-faired wishbones from the
 * chassis (or gearbox) sides to ball joints on the upright inside the rim, the push rod (front)
 * or pull rod (rear), and the track rod (front) or toe link (rear) to the upright's arm.
 * c: { x, z, r, w, front }. Returns the geometry, the inner mounting point (the corner's
 * pivot) and span: how far out the ball joints are from it (car.js turns the corner about its
 * pivot to keep them on the wheel as the body moves).
 */
export function suspension(c, S, D) {
  const sx = Math.sign(c.x), r = c.r, z = c.z;
  const f = tableCurve(S.monocoque);
  const side = (dz, k, inset = 0.008) => chassisSide(S, f, z + dz, k, sx, inset);
  const at = (dx, dy, dz) => [c.x - sx * dx, r + dy, z + dz]; // in from the wheel centre, up, forward
  const n = D.low ? 6 : 10;
  const leg = (a, b, w = 0.042, h = 0.014) => sweep([a, b], ellipse(w, h, n), { samples: 1 });
  const parts = [];
  let ubj, lbj;
  if (c.front) {
    ubj = at(0.1, 0.145, -0.01);
    lbj = at(0.085, -0.15, 0.01);
    parts.push(leg(side(0.26, 0.55), ubj), leg(side(-0.2, 0.55), ubj));
    parts.push(leg(side(0.3, -0.6), lbj), leg(side(-0.22, -0.6), lbj));
    parts.push(leg(at(0.14, -0.125, 0.0), side(0.03, 0.9, 0.03), 0.03, 0.018)); // push rod
    parts.push(leg(side(0.12, 0.05), at(0.1, 0.0, 0.11), 0.032, 0.012)); // track rod
  } else {
    ubj = at(0.12, 0.16, 0);
    lbj = at(0.1, -0.155, 0.02);
    parts.push(leg(side(0.25, 0.5), ubj), leg(side(-0.15, 0.5), ubj));
    parts.push(leg(side(0.3, -0.5), lbj), leg(side(-0.18, -0.5), lbj));
    parts.push(leg(at(0.15, 0.13, 0.0), side(0.1, -0.7, 0.03), 0.03, 0.018)); // pull rod
    parts.push(leg(side(-0.16, 0.0), at(0.11, 0.0, -0.13), 0.032, 0.012)); // toe link
  }
  const mount = side(0, 0, 0.02);
  return { geo: mergeGeometries(parts), mount, span: Math.abs(c.x - mount[0]) };
}
