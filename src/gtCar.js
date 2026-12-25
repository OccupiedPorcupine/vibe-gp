// The safety car's body: a procedural GT coupé after the Mercedes-AMG GT 63 Pro 4MATIC+
// (src/safetyCar.js GT has its numbers), not the F1 car's parts. A long bonnet with two
// power domes and a vertical-slat grille, a set-back fastback cabin under a glass canopy, a
// short tail with the Pro's fixed rear wing, a diffuser and four tailpipes, 21" wheels in
// closed arches.
//
// Livery after the 2026 car (Mercedes' 30 years as the F1 safety car): black with red
// graphics and SAFETY CAR on the doors. The signal lights are in the rear wing (orange and
// green modules), with orange strobes in the front bumper; it has no roof light bar.
//
// Car frame as Car's (src/car.js): x to the left, y up, z forward, the origin on the road
// under the centre of mass. One car, so it's built as a dozen merged meshes, with the small
// parts dropped past DETAIL m (setLod).
import * as THREE from 'three/webgpu';
import { color, float, mix, positionLocal, abs, texture, uv, uniform, max } from 'three/tsl';
import { above, below, band } from './teams/livery.js';
import { mergeGeometries } from './barriers.js';
import { simpleMaterial } from './materials.js';
import { GT } from './safetyCar.js';

const DETAIL = 120, FAR = 1200; // m from the camera: small parts, the whole car
const PAINT = { black: 0x101113, red: 0xd0101c, glass: 0x05080b, white: 0xf2f2f2 };

// The body's sections, tail to nose: z, half width hw, underside yb, shoulder (belt line)
// ys, top yt (bonnet, roof or deck) and the top's half width cw.
const SECTIONS = [
  [-2.4, 0.78, 0.36, 0.84, 0.9, 0.52],
  [-2.32, 0.9, 0.3, 0.9, 0.97, 0.66],
  [-2.1, 0.96, 0.22, 0.92, 1.0, 0.72],
  [-1.8, 0.985, 0.16, 0.9, 1.05, 0.62],
  [-1.37, 0.99, 0.14, 0.88, 1.17, 0.58],
  [-0.9, 0.97, 0.13, 0.86, 1.28, 0.56],
  [-0.35, 0.95, 0.13, 0.84, 1.35, 0.57],
  [0.15, 0.95, 0.13, 0.83, 1.3, 0.6],
  [0.55, 0.95, 0.13, 0.82, 0.98, 0.72],
  [1.0, 0.96, 0.14, 0.8, 0.93, 0.72],
  [1.33, 0.97, 0.15, 0.78, 0.87, 0.72],
  [1.8, 0.95, 0.17, 0.73, 0.8, 0.66],
  [2.1, 0.88, 0.18, 0.65, 0.71, 0.55],
  [2.28, 0.74, 0.2, 0.55, 0.6, 0.42],
  [2.35, 0.55, 0.24, 0.48, 0.52, 0.3],
];
const AXLES = [GT.frontAxle, GT.rearAxle];
const ARCH = 0.44; // m: the wheel arch's radius about the hub
const ARCH_IN = 0.68; // m from the centre line: the arch's inner wall, behind the tyre
// the side's points, underside to belt line: height (share of the side) and width (share of hw)
const SIDE = [0, 0.05, 0.12, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84, 0.92, 1];
const BULGE = SIDE.map((f) => (f < 0.3 ? 0.9 + 0.1 * Math.sin((f / 0.3) * (Math.PI / 2)) : 1 - 0.04 * ((f - 0.3) / 0.7) ** 2));

// Each of the sections' numbers through them, as a monotone cubic (Fritsch-Carlson): smooth
// across the sections (eased straight lines kinked there, and the paint's reflections broke
// up into bands), with no overshoot where they change fast (the windscreen's foot)
const SLOPES = SECTIONS[0].map((_, k) => {
  if (k === 0) return null;
  const n = SECTIONS.length, d = [];
  for (let i = 0; i < n - 1; i++) d.push((SECTIONS[i + 1][k] - SECTIONS[i][k]) / (SECTIONS[i + 1][0] - SECTIONS[i][0]));
  return SECTIONS.map((_, i) => {
    if (i === 0) return d[0];
    if (i === n - 1) return d[n - 2];
    if (d[i - 1] * d[i] <= 0) return 0;
    return (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]); // harmonic mean: stays monotone
  });
});

/** The body's section at z, interpolated smoothly between SECTIONS. */
function sectionAt(z) {
  let i = 0;
  while (i < SECTIONS.length - 2 && SECTIONS[i + 1][0] < z) i++;
  const a = SECTIONS[i], b = SECTIONS[i + 1], h = b[0] - a[0];
  const t = Math.max(0, Math.min(1, (z - a[0]) / h));
  const h00 = 2 * t ** 3 - 3 * t ** 2 + 1, h10 = t ** 3 - 2 * t ** 2 + t, h01 = -2 * t ** 3 + 3 * t ** 2, h11 = t ** 3 - t ** 2;
  return a.map((v, k) => (k === 0 ? z : h00 * v + h10 * h * SLOPES[k][i] + h01 * b[k] + h11 * h * SLOPES[k][i + 1]));
}

/** The left half of the section's outline at z, from the underside's centre to the top's: [x, y]. */
function outline(z) {
  const [, hw, yb, ys, yt, cw] = sectionAt(z);
  const pts = [[0, yb]];
  SIDE.forEach((f, k) => {
    const y = yb + f * (ys - yb);
    let x = hw * BULGE[k];
    // the wheel arches: below their arc the side steps in to the arch's inner wall
    // (blended over the last few cm, so the arch's edge is a curve, not steps)
    for (const a of AXLES) {
      const inside = ARCH - Math.hypot(z - a, y - GT.wheelR); // m inside the arch's circle
      if (inside > -0.03) x = Math.min(x, x + (ARCH_IN - x) * Math.min(1, (inside + 0.03) / 0.06));
    }
    pts.push([x, y]);
  });
  const sx = hw * 0.9;
  pts.push([sx, ys + 0.02 * Math.min(1, (yt - ys) / 0.2)]);
  pts.push([cw + (sx - cw) * 0.4, ys + (yt - ys) * 0.45]);
  pts.push([cw, yt - Math.min(0.05, (yt - ys) * 0.25)]);
  pts.push([cw * 0.6, yt - 0.005]);
  pts.push([0, yt]);
  return pts;
}

/** The body shell: the outlines lofted nose to tail, both sides, the ends closed. */
function bodyGeometry() {
  const z0 = SECTIONS[0][0], z1 = SECTIONS[SECTIONS.length - 1][0];
  const n = Math.round((z1 - z0) / 0.035);
  const pos = [], uvs = [], ind = [];
  let ring = 0;
  for (let i = 0; i <= n; i++) {
    const z = z0 + ((z1 - z0) * i) / n;
    const half = outline(z);
    // the whole outline: up the left side, down the right
    const full = [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
    ring = full.length;
    full.forEach(([x, y], k) => {
      pos.push(x, y, z);
      uvs.push(k / ring, i / n);
    });
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k, b = i * ring + ((k + 1) % ring), c = a + ring, d = b + ring;
      ind.push(a, b, c, b, d, c); // outward: z forward × up the left side
    }
  }
  // end caps: a fan from each end's middle
  for (const [i, flip] of [[0, true], [n, false]]) {
    const z = pos[i * ring * 3 + 2];
    let cy = 0;
    for (let k = 0; k < ring; k++) cy += pos[(i * ring + k) * 3 + 1] / ring;
    const c = pos.length / 3;
    pos.push(0, cy, z);
    uvs.push(0.5, i / n);
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k, b = i * ring + ((k + 1) % ring);
      if (flip) ind.push(c, b, a);
      else ind.push(c, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
  return g;
}

/** The paint: black, red graphics, the glass canopy. Masks in the car frame. */
function paintMaterial() {
  const p = positionLocal, ax = abs(p.x);
  // the belt line through the cabin, roughly: glass above it
  const belt = float(0.851).sub(p.z.mul(0.0348)).add(0.045);
  const glass = above(p.y, belt, 0.006).mul(band(p.z, -1.74, 0.42, 0.01));
  // a red flash low down each flank, rising towards the tail, from the front arch back
  const flashY = float(0.3).sub(p.z.mul(0.07));
  const flash = band(p.y, flashY, flashY.add(0.055), 0.004).mul(band(p.z, -2.25, 0.95, 0.02)).mul(above(ax, 0.86, 0.01));
  // two red pinstripes up the bonnet's power domes, and the tail's upper edge
  const pin = band(ax, 0.3, 0.325, 0.003).mul(band(p.z, 0.62, 2.12, 0.01)).mul(above(p.y, 0.7, 0.01));
  const tail = band(p.y, 0.86, 0.885, 0.003).mul(below(p.z, -2.3, 0.01));
  // the wheel arches, matt black: the inner walls and the lip stepping in to them from the
  // flank (within the arch's circle; the lip's faces turn up and fore-and-aft, and in gloss
  // they caught the sky as a pale ring round each wheel)
  const inArch = (a) => below(p.z.sub(a).mul(p.z.sub(a)).add(p.y.sub(GT.wheelR).mul(p.y.sub(GT.wheelR))).sqrt(), ARCH + 0.035, 0.008);
  const arch = max(inArch(GT.frontAxle), inArch(GT.rearAxle)).mul(above(ax, 0.4, 0.01));
  // satin black trim low down: the side skirts below the flash, the bumpers' lower edges
  // (they tuck under, facing the ground: in gloss they took on its colour)
  const trim = max(below(p.y, flashY.sub(0.015), 0.01).mul(above(ax, 0.8, 0.02)), below(p.y, 0.3, 0.01)).mul(arch.oneMinus());
  let c = color(PAINT.black);
  c = mix(c, color(PAINT.red), max(max(flash, pin), tail).clamp(0, 1).mul(arch.oneMinus()));
  c = mix(c, color(PAINT.glass), glass);
  c = mix(c, color(0x050505), arch);
  const m = new THREE.MeshPhysicalNodeMaterial();
  m.colorNode = c;
  // (gloss, but a light clearcoat: a big black body in full clearcoat took on the
  // environment's colour, olive in the green, all over its flanks)
  m.roughnessNode = mix(mix(mix(float(0.3), float(0.6), trim), float(0.02), glass), float(0.95), arch);
  m.metalnessNode = mix(mix(float(0.05), float(0.85), glass), float(0), arch);
  m.clearcoatNode = arch.oneMinus().mul(trim.oneMinus()).mul(mix(float(0.35), float(1), glass));
  m.specularIntensityNode = mix(float(0.5), float(1), glass); // (the paint's own reflectance, damped likewise)
  m.clearcoatRoughnessNode = float(0.08);
  return m;
}

/** "SAFETY CAR" in white for the doors, on a transparent texture. */
function letteringMaterial() {
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 160;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.font = 'italic 900 124px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('SAFETY CAR', 512, 84);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const t = texture(tex, uv());
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = t.rgb;
  m.opacityNode = t.a;
  m.transparent = true;
  m.depthWrite = false;
  m.roughnessNode = float(0.3);
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -4;
  return m;
}

function emissive(hex, glow, strength) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = color(hex);
  const u = uniform(strength);
  m.emissiveNode = color(glow).mul(u);
  m.roughnessNode = float(0.2);
  m.userData.glow = u;
  return m;
}

// geometry helpers: a box / cylinder placed in the car frame
const box = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
  return g;
};
const cyl = (r, len, x, y, z, seg = 16) => {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(x, y, z)); // along z
  return g;
};
const mirrored = (f) => [f(1), f(-1)];

export class GTCar {
  constructor() {
    const group = (this.group = new THREE.Group());
    const body = (this.body = new THREE.Group()); // sprung: pitch and roll
    group.add(body);
    const detail = (this.detail = new THREE.Group()); // small parts, dropped far off
    body.add(detail);
    const mesh = (parent, geos, mat, shadow = false) => {
      const m = new THREE.Mesh(mergeGeometries(geos.flat(Infinity)), mat);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      parent.add(m);
      return m;
    };
    const trim = simpleMaterial(0x111214, 0.55, 0.2);
    const chrome = simpleMaterial(0xc9ccd1, 0.18, 1);
    const red = simpleMaterial(PAINT.red, 0.35, 0.2);
    this.mats = { trim, chrome, red };
    mesh(body, [bodyGeometry()], (this.mats.paint = paintMaterial()), true);

    // front: the grille's frame and its vertical slats, intakes, splitter and dive planes
    mesh(body, [
      box(0.78, 0.25, 0.06, 0, 0.4, 2.33), // grille opening
      mirrored((s) => box(0.36, 0.13, 0.06, s * 0.6, 0.27, 2.27, 0, s * 0.35, 0)), // corner intakes
      box(1.5, 0.03, 0.22, 0, 0.13, 2.2), // splitter
      mirrored((s) => box(0.2, 0.012, 0.12, s * 0.83, 0.32, 2.12, 0, s * 0.5, s * 0.3)), // dive planes
      box(1.74, 0.07, 3.2, 0, 0.15, -0.1), // floor and sills under the sides
      box(1.42, 0.14, 0.36, 0, 0.22, -2.24), // diffuser
    ], trim, true);
    mesh(detail, [
      Array.from({ length: 15 }, (_, k) => box(0.014, 0.22, 0.05, (k - 7) * 0.05, 0.4, 2.35)), // Panamericana slats
      mirrored((s) => Array.from({ length: 2 }, (_, k) => cyl(0.046, 0.14, s * (0.32 + k * 0.13), 0.27, -2.38))), // tailpipes
      box(0.06, 0.012, 0.3, 0, 0.53, 2.25), // the star's bar on the grille's top
    ], chrome);
    mesh(detail, [
      Array.from({ length: 5 }, (_, k) => box(0.012, 0.12, 0.34, (k - 2) * 0.26, 0.2, -2.24)), // diffuser fins
      mirrored((s) => Array.from({ length: 2 }, (_, k) => cyl(0.033, 0.02, s * (0.32 + k * 0.13), 0.27, -2.45))), // pipes' dark insides
    ], trim);
    mesh(body, [box(1.5, 0.012, 0.03, 0, 0.145, 2.31)], red); // the splitter's red lip

    // mirrors: dark stalks, red caps
    mesh(detail, mirrored((s) => box(0.06, 0.04, 0.1, s * 0.9, 0.92, 0.42)), trim);
    mesh(detail, mirrored((s) => box(0.17, 0.1, 0.09, s * 0.99, 0.96, 0.4, 0, s * 0.15, 0)), red);

    // the Pro's fixed rear wing: swan-neck stalks off the deck, a wide main plane, endplates
    mesh(body, [
      mirrored((s) => box(0.03, 0.36, 0.14, s * 0.36, 1.14, -2.04, -0.25, 0, 0)),
      box(1.74, 0.03, 0.32, 0, 1.33, -2.12, 0.12, 0, 0),
      box(1.74, 0.02, 0.1, 0, 1.38, -2.27, -0.45, 0, 0), // gurney / flap
      mirrored((s) => box(0.012, 0.2, 0.4, s * 0.875, 1.31, -2.15)),
    ], trim, true);
    mesh(detail, mirrored((s) => box(0.014, 0.05, 0.38, s * 0.884, 1.36, -2.15)), red); // endplates' red tops

    // lights: headlights and tail lights always on; the signal modules flash
    const head = (this.head = emissive(0xd8dde4, 0xffffff, 2.2));
    mesh(body, mirrored((s) => box(0.4, 0.045, 0.16, s * 0.6, 0.6, 2.16, -0.42, s * 0.32, 0)), head);
    const tail = emissive(0x3a0000, 0xff0000, 1.4);
    mesh(body, mirrored((s) => box(0.42, 0.035, 0.05, s * 0.58, 0.8, -2.37, 0, -s * 0.18, 0)), tail);
    // the rear wing's signal modules, along its trailing edge: green at the ends, orange between
    this.orange = [0, 1].map(() => emissive(0x3a1800, 0xff6a00, 0));
    this.green = emissive(0x062a10, 0x22ff55, 0);
    const xs = [-0.72, -0.52, -0.32, -0.12, 0.12, 0.32, 0.52, 0.72];
    const module = (x) => box(0.14, 0.04, 0.03, x, 1.335, -2.29, 0.12, 0, 0);
    mesh(body, xs.filter((x) => Math.abs(x) < 0.6 && x < 0).map(module), this.orange[0]);
    mesh(body, xs.filter((x) => Math.abs(x) < 0.6 && x > 0).map(module), this.orange[1]);
    mesh(body, xs.filter((x) => Math.abs(x) > 0.6).map(module), this.green);
    // and the front bumper's strobes, either side of the grille
    mesh(body, [box(0.09, 0.025, 0.02, 0.48, 0.36, 2.29)], this.orange[0]);
    mesh(body, [box(0.09, 0.025, 0.02, -0.48, 0.36, 2.29)], this.orange[1]);

    // SAFETY CAR on the doors
    const words = letteringMaterial();
    for (const s of [1, -1]) {
      const g = new THREE.PlaneGeometry(1.2, 0.19);
      g.applyMatrix4(new THREE.Matrix4().makeRotationY(s * Math.PI / 2).setPosition(s * 0.958, 0.55, -0.1));
      detail.add(new THREE.Mesh(g, words));
    }

    this.buildWheels(group);
  }

  buildWheels(group) {
    const r = GT.wheelR, w = 0.295, rim = 0.267;
    // tyre: a lathe about the axle, with rounded shoulders
    const prof = [];
    const sh = 0.035;
    prof.push(new THREE.Vector2(rim, -w / 2));
    for (let k = 0; k <= 6; k++) {
      const a = (k / 6) * (Math.PI / 2);
      prof.push(new THREE.Vector2(r - sh + Math.sin(a) * sh, -w / 2 + sh - Math.cos(a) * sh));
    }
    for (let k = 0; k <= 6; k++) {
      const a = (k / 6) * (Math.PI / 2);
      prof.push(new THREE.Vector2(r - sh + Math.cos(a) * sh, w / 2 - sh + Math.sin(a) * sh));
    }
    prof.push(new THREE.Vector2(rim, w / 2));
    const tyreGeo = new THREE.LatheGeometry(prof, 40).rotateZ(Math.PI / 2); // axis along x
    const rimGeo = mergeGeometries([
      new THREE.CylinderGeometry(rim, rim, w * 0.9, 32, 1, true).rotateZ(Math.PI / 2),
      // ten forged spokes on the outer face (five bars across it), and the hub
      ...Array.from({ length: 5 }, (_, k) => box(0.035, rim * 1.85, 0.05, w * 0.36, 0, 0).rotateX((k * Math.PI) / 5)),
      new THREE.CylinderGeometry(0.07, 0.07, 0.06, 16).rotateZ(Math.PI / 2).translate(w * 0.36, 0, 0),
    ]);
    const tyreMat = simpleMaterial(0x151516, 0.88, 0);
    const rimMat = simpleMaterial(0x2b2d31, 0.32, 0.85);
    const discMat = simpleMaterial(0x5a5c60, 0.5, 0.7);
    const caliperMat = simpleMaterial(0xa8853a, 0.4, 0.6); // AMG ceramic brakes: bronze calipers
    this.wheels = [];
    const corners = [
      [GT.track, GT.frontAxle, true], [-GT.track, GT.frontAxle, true],
      [GT.track, GT.rearAxle, false], [-GT.track, GT.rearAxle, false],
    ];
    for (const [x, z, front] of corners) {
      const s = Math.sign(x);
      const steer = new THREE.Group();
      steer.position.set(x, r, z);
      group.add(steer);
      const spin = new THREE.Group();
      steer.add(spin);
      const tyre = new THREE.Mesh(tyreGeo, tyreMat);
      tyre.castShadow = true;
      const wheel = new THREE.Mesh(rimGeo, rimMat);
      if (s < 0) wheel.rotation.y = Math.PI; // spokes on the outer face
      spin.add(tyre, wheel);
      // the disc turns with the wheel; the caliper doesn't
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 24).rotateZ(Math.PI / 2), discMat);
      disc.position.x = -s * 0.02;
      spin.add(disc);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.16), caliperMat);
      caliper.position.set(s * 0.02, 0.12, -0.1);
      caliper.rotation.x = -0.6;
      steer.add(caliper);
      this.wheels.push({ steer, spin, front });
    }
  }

  /** Detail by distance from the camera (m). */
  setLod(dist) {
    this.detail.visible = dist < DETAIL;
    this.group.visible = dist < FAR;
  }

  /**
   * Follow physics state p (CarPhysics: position, height, yaw, grades, pitch, roll,
   * steerAngle, speed). signal: 'orange' (flashing, leading the field), 'green' or null.
   */
  update(p, dt, signal = null) {
    this.group.position.set(p.position.x, (p.height ?? 0) + (p.air ?? 0), p.position.z);
    this.group.rotation.set(-Math.atan(p.gradeF ?? 0), p.yaw, Math.atan(p.gradeL ?? 0), 'YXZ');
    // a road car's body moves more on its springs than an F1 car's
    this.body.rotation.x = Math.max(-0.04, Math.min(0.04, (p.pitch ?? 0) * 1.6));
    this.body.rotation.z = Math.max(-0.05, Math.min(0.05, (p.roll ?? 0) * 1.6));
    for (const w of this.wheels) {
      w.steer.rotation.y = w.front ? p.steerAngle ?? 0 : 0;
      w.spin.rotation.x += ((p.speed ?? 0) / GT.wheelR) * dt;
    }
    this.t = (this.t ?? 0) + dt;
    const phase = Math.floor(this.t * 3) % 2;
    this.orange.forEach((m, i) => (m.userData.glow.value = signal === 'orange' && phase === i ? 3 : 0));
    this.green.userData.glow.value = signal === 'green' && phase === 0 ? 3 : 0;
  }
}
