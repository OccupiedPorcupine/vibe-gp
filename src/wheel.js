// The player's steering wheel, seen from the driver view: a 2026-style carbon wheel with rubber
// grips held in gloved hands, shift paddles behind, labelled buttons, two thumb rotaries and
// three numbered rotary dials, a row of shift lights over a dash display (speed, gear, lap
// delta, position, tyre temperatures, battery, assists), turning with the front wheels.
// Body frame (+Z forward, +Y up, +X left), facing the driver. Built for the player's car only
// (and an AI car watched from its driver view); the display is only redrawn while the driver
// view is on. Our own layout and labels, after the features real F1 wheels share.
//
// One canvas texture for all of it: its top is the wheel's printed face (labels, dial
// numbers; drawn once), its bottom the display (shift lights and screen; redrawn REDRAW).
// The buttons and dial pointers, and the gloves and cuffs, are vertex-coloured: one mesh each.
import * as THREE from 'three/webgpu';
import { float, texture } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tubeGeometry, sphereGeometry } from './geometry.js';
import { plateGeometry } from './carGeometry.js';
import { simpleMaterial } from './materials.js';

// centre of the wheel, and how far it leans back towards the driver's eyes: low and close,
// for the driver view's seated eye (camera.js DRIVER_CAM)
const AT = [0, 0.615, 0.33];
const LEAN = 0.32; // rad
const RATIO = 4; // steering wheel turns per front wheel turn (full lock ~125 degrees)
const THICK = 0.026;
const FACE = -THICK / 2; // the face towards the driver is at -Z
const REDRAW = 1 / 20; // s between display updates
const ARM = [0.29, 0.27]; // upper arm, forearm (m)

// Layout in the driver's view: (sx, y) m from the wheel's centre, sx + to the driver's right
// (the wheel frame's -X). The carbon body's half outline (right side; mirrored), top to bottom:
const OUTLINE = [
  [0, 0.088], [0.09, 0.088], [0.118, 0.082], [0.136, 0.068], [0.15, 0.04], [0.156, 0], [0.153, -0.05], [0.142, -0.085],
  [0.122, -0.103], [0.1, -0.103], [0.086, -0.09], [0.07, -0.098], [0, -0.1],
];
// the display: shift lights over the screen
const PANEL = { w: 0.152, h: 0.088, y: 0.022 };
// buttons: [sx, y, colour, label]
const BUTTONS = [
  [-0.097, 0.056, 0x2bb24c, 'N'], [-0.097, 0.03, 0xf4f4f4, 'PIT'], [-0.097, 0.004, 0xf2c200, 'RADIO'], [-0.097, -0.022, 0x9aa1ad, 'BB−'],
  [0.097, 0.056, 0xff7a00, 'OT'], [0.097, 0.03, 0x2f6fe0, 'AERO'], [0.097, 0.004, 0x1fb5c4, 'DRINK'], [0.097, -0.022, 0x9aa1ad, 'BB+'],
  [-0.093, -0.064, 0xd8202a, 'BOX'], [0.093, -0.064, 0x2bb24c, 'OK'],
];
// the three numbered rotary dials below the screen: [sx, label, position (1..12), segment colours]
const DIALS = [
  [-0.048, 'STRAT', 3, ['#e8452c', '#f2a516', '#f6dd2b', '#57c84d']],
  [0, 'MULTI', 7, ['#3a8dff', '#ffffff', '#9a5cff', '#2ec4c9']],
  [0.048, 'TORQ', 10, ['#57c84d', '#2ec4c9', '#f2a516', '#e8452c']],
];
const DIAL = { y: -0.058, knob: 0.0105, ring: [0.0128, 0.0158], nums: 0.0198 };
// two small thumb rotaries in the top corners: [sx, label, position (1..8), pointer colour]
const THUMBS = [[-0.12, 'ENG', 5, 0xff7a00], [0.12, 'DIFF', 3, 0x3a8dff]];
const THUMB = { y: 0.052, r: 0.0085 };

// The canvas: the face (the outline's bounds at FACE_PX px/m) on top, the display below
const FACE_BOX = { x0: -0.158, y1: 0.09, w: 0.316, h: 0.195 };
const FACE_PX = 2025;
const CW = 640, FH = 395;
const DISP = { x: 64, y: 402, w: 512, h: 296 };
const CH = 704;

export class SteeringWheel {
  /** carbon: the car's carbon material; accent / sleeve: the gloves' cuff and the race suit (hex). */
  constructor(carbon, { accent = 0xff8000, sleeve = 0x1c1d22 } = {}) {
    this.group = new THREE.Group(); // tilted towards the driver
    this.group.position.set(...AT);
    this.group.rotation.x = LEAN; // top forward, face tipped up towards the eyes
    this.spin = new THREE.Group(); // turns with the steering, hands and all
    this.group.add(this.spin);
    this.materials = [];
    this.geometries = [];
    const mat = (m) => (this.materials.push(m), m);
    const mesh = (geo, m, pos, rot) => {
      this.geometries.push(geo);
      const o = new THREE.Mesh(geo, m);
      if (pos) o.position.set(...pos);
      if (rot) o.rotation.set(...rot);
      this.spin.add(o);
      return o;
    };
    const X = (sx) => -sx; // the driver's right is the wheel frame's -X

    // carbon body (the outline in the wheel frame; plateGeometry lays it flat, so stand it up)
    const outline = [...OUTLINE.slice(0, -1).map(([sx, y]) => [X(sx), y]), ...OUTLINE.slice(1).reverse().map(([sx, y]) => [sx, y])];
    mesh(plateGeometry(outline, THICK, 'y', 0), carbon, null, [-Math.PI / 2, 0, 0]);
    // a short column into the dash
    mesh(tubeGeometry([[0, -0.02, 0.01], [0, -0.03, 0.12]], 0.022, 10), carbon);
    // shift paddles behind the grips (up on the right, down on the left), their tips showing
    // past the top of the grips, and the clutch paddles under them
    const paddles = [];
    for (const s of [1, -1]) {
      const up = [[0.07, 0.05], [0.15, 0.062], [0.176, 0.058], [0.182, 0.04], [0.172, 0.022], [0.07, 0.016]];
      const clutch = [[0.05, -0.03], [0.13, -0.035], [0.14, -0.05], [0.125, -0.062], [0.05, -0.058]];
      for (const [shape, dz] of [[up, 0.012], [clutch, 0.024]]) {
        const g = plateGeometry(shape.map(([sx, y]) => [X(s * sx), y]), 0.004, 'y', 0);
        g.rotateX(-Math.PI / 2).translate(0, 0, THICK / 2 + dz);
        paddles.push(g);
      }
    }
    mesh(mergeGeometries(paddles.map(clean)), carbon);
    // rubber grips down the sides
    const rubber = mat(simpleMaterial(0x161616, 0.9));
    const grips = [1, -1].map((s) => clean(tubeGeometry(
      [[X(s * 0.142), 0.052, 0.004], [X(s * 0.15), 0.02, 0.004], [X(s * 0.151), -0.03, 0.004], [X(s * 0.142), -0.08, 0.004]], 0.019, 12)));
    mesh(mergeGeometries(grips), rubber);

    // the printed face and the display share the canvas
    this.canvas = document.createElement('canvas');
    this.canvas.width = CW;
    this.canvas.height = CH;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    drawFace(this.ctx);
    // the face: the outline just in front of the carbon, lit like it
    const face = mat(new THREE.MeshStandardNodeMaterial());
    face.colorNode = texture(this.tex).rgb;
    face.roughnessNode = float(0.55);
    mesh(faceGeometry(outline), face);
    // the display glows (unlit, no fog, not tone mapped)
    const screen = mat(new THREE.MeshBasicNodeMaterial({ fog: false }));
    screen.colorNode = texture(this.tex).rgb.mul(float(1.15));
    screen.toneMapped = false;
    const panel = new THREE.PlaneGeometry(PANEL.w, PANEL.h);
    remapUv(panel, DISP);
    // turned to face -Z, which also puts its +u on the driver's right, as the canvas draws it
    mesh(panel, screen, [0, PANEL.y, FACE - 0.0012], [0, Math.PI, 0]);

    // buttons, the dials' pointers and the thumb rotaries' ticks: one vertex-coloured mesh
    const caps = [];
    const coloured = (g, hex) => paint(clean(g), hex);
    for (const [sx, y, hex] of BUTTONS) {
      caps.push(coloured(new THREE.CylinderGeometry(0.0075, 0.0078, 0.007, 18).rotateX(Math.PI / 2).translate(X(sx), y, FACE - 0.0035), hex));
    }
    const knobs = [];
    const dialAngle = (pos, n) => Math.PI * (1.25 - (1.5 * (pos - 1)) / (n - 1)); // 1 at lower left round to n at lower right
    for (const [sx, , pos] of DIALS) {
      knobs.push(clean(new THREE.CylinderGeometry(DIAL.knob, DIAL.knob * 1.06, 0.012, 24).rotateX(Math.PI / 2).translate(X(sx), DIAL.y, FACE - 0.006)));
      const a = dialAngle(pos, 12);
      const tick = new THREE.BoxGeometry(0.0026, DIAL.knob * 0.95, 0.002).translate(0, DIAL.knob * 0.45, 0).rotateZ(-(a - Math.PI / 2));
      caps.push(coloured(tick.translate(X(sx), DIAL.y, FACE - 0.0125), 0xffffff));
    }
    for (const [sx, , pos, hex] of THUMBS) {
      knobs.push(clean(new THREE.CylinderGeometry(THUMB.r, THUMB.r, 0.01, 18).rotateX(Math.PI / 2).translate(X(sx), THUMB.y, FACE - 0.005)));
      const a = dialAngle(pos, 8);
      const tick = new THREE.BoxGeometry(0.0024, THUMB.r * 0.9, 0.002).translate(0, THUMB.r * 0.45, 0).rotateZ(-(a - Math.PI / 2));
      caps.push(coloured(tick.translate(X(sx), THUMB.y, FACE - 0.0105), hex));
    }
    const capMat = mat(simpleMaterial(0xffffff, 0.4));
    capMat.vertexColors = true;
    mesh(mergeGeometries(caps), capMat);
    mesh(mergeGeometries(knobs), mat(simpleMaterial(0x2a2b2e, 0.45, 0.5)));

    // gloved hands on the grips, the thumbs over the face and the cuffs (in the team's colour)
    // towards the driver (local -Z is towards the eyes): one vertex-coloured mesh, turning
    // with the wheel. The arms don't turn with it: each reaches from its shoulder (fixed, below
    // the eyes) to its wrist wherever the wheel has taken it, the elbow bent out and down (see
    // steer)
    const gloves = [];
    const GLOVE = 0x232428;
    this.arms = [];
    const sleeveMat = mat(simpleMaterial(sleeve, 0.85));
    // a unit length of sleeve along +Y, stretched from one joint to the next
    const limb = new THREE.CylinderGeometry(0.027, 0.034, 1, 14, 1, true).translate(0, 0.5, 0);
    this.geometries.push(limb);
    for (const s of [1, -1]) {
      const x = (sx) => X(s * sx);
      gloves.push(paint(clean(sphereGeometry(1, 16, 12, [0.03, 0.05, 0.034]).translate(x(0.151), -0.004, 0.004)), GLOVE));
      gloves.push(paint(clean(sphereGeometry(1, 12, 8, [0.026, 0.03, 0.026]).translate(x(0.142), 0.03, -0.006)), GLOVE)); // the top of the fist
      gloves.push(paint(clean(tubeGeometry([[x(0.14), 0.012, FACE - 0.011], [x(0.126), 0.016, FACE - 0.013], [x(0.116), 0.018, FACE - 0.011]], 0.0085, 10)), GLOVE));
      gloves.push(paint(clean(sphereGeometry(0.0088, 10, 8).translate(x(0.116), 0.018, FACE - 0.011)), GLOVE));
      gloves.push(paint(clean(tubeGeometry([[x(0.154), -0.028, -0.006], [x(0.162), -0.046, -0.05]], 0.029, 14)), accent));
      const upper = new THREE.Mesh(limb, sleeveMat), fore = new THREE.Mesh(limb, sleeveMat);
      upper.scale.set(1.25, 1, 1.25);
      this.group.add(upper, fore);
      this.arms.push({
        upper, fore,
        shoulder: new THREE.Vector3(x(0.2), -0.19, -0.32),
        wrist: new THREE.Vector3(x(0.162), -0.046, -0.05),
        pole: new THREE.Vector3(x(1), -0.6, 0).normalize(),
      });
    }
    const gloveMat = mat(simpleMaterial(0xffffff, 0.85));
    gloveMat.vertexColors = true;
    mesh(mergeGeometries(gloves), gloveMat);
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._up = new THREE.Vector3(0, 1, 0);
    this.steer(0);

    this.soc = 0.9; // the battery's charge (display only, see update)
    this.wait = 0;
    this.draw(null);

    this.group.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = false;
    });
  }

  /** Turn with the front wheels (rad of front wheel steer, + is left). */
  steer(angle) {
    // + steer turns left: the top of the wheel moves to the car's left (+X); seen from the
    // driver (looking +Z) that is anticlockwise
    const a = -angle * RATIO;
    this.spin.rotation.z = a;
    // each arm: two bones (ARM: upper arm, forearm) from the shoulder to the wrist, the elbow
    // where they meet, on the side its pole points to
    const c = Math.cos(a), sn = Math.sin(a), [w, dir, p, elbow] = this._v;
    for (const { upper, fore, shoulder, wrist, pole } of this.arms) {
      w.set(wrist.x * c - wrist.y * sn, wrist.x * sn + wrist.y * c, wrist.z);
      dir.subVectors(w, shoulder);
      const d = Math.min(Math.max(dir.length(), ARM[0] - ARM[1] + 0.01), ARM[0] + ARM[1] - 0.001);
      dir.normalize();
      const along = (ARM[0] ** 2 - ARM[1] ** 2 + d * d) / (2 * d);
      p.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
      elbow.copy(shoulder).addScaledVector(dir, along).addScaledVector(p, Math.sqrt(Math.max(0, ARM[0] ** 2 - along ** 2)));
      this.bone(upper, shoulder, elbow);
      this.bone(fore, elbow, w);
    }
  }

  /** Stretch a limb mesh from a to b. */
  bone(m, a, b) {
    const v = this._v[1].subVectors(b, a); // (dir is done with by now)
    const len = v.length();
    m.position.copy(a);
    m.quaternion.setFromUnitVectors(this._up, v.divideScalar(len));
    m.scale.y = len;
  }

  /**
   * Redraw the display (throttled). car: the physics state; info: { position, cars, lap,
   * laps, delta } for a race, or { lap, delta } when driving alone.
   */
  update(car, info, dt) {
    // the battery: the physics has a steady MGU-K, so this charge is for the display only:
    // flat out it deploys (about 12 s from full), on the brakes and lifting it harvests
    if (car && dt > 0) {
      const v = Math.abs(car.speed);
      let d = 0;
      if (car.throttle > 0.95 && v > 25) d -= 0.08;
      d += car.brake * 0.22 * Math.min(1, v / 15);
      if (car.throttle < 0.05 && v > 20) d += 0.02;
      this.soc = Math.max(0, Math.min(1, this.soc + d * dt));
    }
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = REDRAW;
    this.draw(car, info);
  }

  draw(car, info = {}) {
    const g = this.ctx;
    g.save();
    g.translate(DISP.x, DISP.y);
    const W = DISP.w, H = DISP.h;
    g.fillStyle = '#0b0c0e';
    g.fillRect(0, 0, W, H);

    // shift lights: 5 green, 5 red, 5 blue, lighting up through the top of the rev range;
    // all blue flashing at the limiter, and alternating in the pit lane
    const rpm = car?.rpm ?? 0;
    const pit = !!car?.inPitLane;
    const lit = Math.round(Math.max(0, Math.min(1, (rpm - 0.62) / 0.33)) * 15);
    const flash = Math.floor(performance.now() / 120) % 2 === 0;
    for (let i = 0; i < 15; i++) {
      const x = 39 + i * 31;
      let c = i < 5 ? '#27e05a' : i < 10 ? '#ff2a2a' : '#3d7bff';
      let on = i < lit;
      if (rpm > 0.97) { c = '#3d7bff'; on = flash; }
      if (pit) { c = '#3d7bff'; on = (i % 2 === 0) === flash; }
      g.beginPath();
      g.arc(x, 20, 11, 0, Math.PI * 2);
      g.fillStyle = on ? c : '#1b1d22';
      g.fill();
    }

    // the screen
    const sx = 8, sy = 44, sw = W - 16, sh = H - 50;
    g.fillStyle = '#000';
    roundRect(g, sx, sy, sw, sh, 12);
    g.fill();
    if (!car) return this.done(g);
    g.strokeStyle = '#2a2e36';
    g.lineWidth = 2;
    const cx0 = W / 2 - 66, cw = 132; // the gear's box
    g.strokeRect(cx0, sy + 8, cw, 128);
    g.beginPath();
    g.moveTo(sx + 10, sy + 144); g.lineTo(sx + sw - 10, sy + 144);
    g.stroke();
    g.textBaseline = 'middle';

    // gear, big in the middle
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.font = 'bold 120px system-ui, sans-serif';
    g.fillText(String(car.gear), W / 2, sy + 76);

    // left: speed and the lap delta
    const lx = sx + 14;
    g.textAlign = 'left';
    g.font = 'bold 50px system-ui, sans-serif';
    g.fillText(String(Math.round(Math.abs(car.speed) * 3.6)), lx, sy + 34);
    small(g, 'KM/H', lx + 2, sy + 64);
    const d = info.delta;
    g.font = 'bold 32px system-ui, sans-serif';
    g.fillStyle = d == null ? '#5d636e' : d > 0 ? '#ff4a3d' : '#3ee06a';
    g.fillText(d == null ? '–.–––' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(3)}`, lx, sy + 102);
    small(g, 'DELTA', lx + 2, sy + 128);

    // right: position and lap
    const rx = sx + sw - 14;
    g.textAlign = 'right';
    g.fillStyle = '#fff';
    g.font = 'bold 50px system-ui, sans-serif';
    g.fillText(info.position ? `P${info.position}` : 'P–', rx, sy + 34);
    small(g, info.cars ? `OF ${info.cars}` : 'POS', rx, sy + 64, 'right');
    g.font = 'bold 32px system-ui, sans-serif';
    g.fillStyle = '#e4e7ec';
    const lap = info.lap ?? 0;
    g.fillText(lap === 0 ? 'OUT' : info.laps ? `${Math.min(lap, info.laps)}/${info.laps}` : String(lap), rx, sy + 102);
    small(g, 'LAP', rx, sy + 128, 'right');

    // bottom left: the four tyres' temperatures, coloured against the compound's window,
    // with the compound and how much tread is left
    const comp = car.compound;
    const opt = comp?.tOpt ?? 105;
    const tx = sx + 12, ty = sy + 154;
    car.wheels.forEach((w, i) => {
      const x = tx + (i % 2) * 62, y = ty + Math.floor(i / 2) * 38;
      const t = w.temp ?? opt;
      g.fillStyle = t < opt - 25 ? '#2f6fe0' : t < opt - 10 ? '#1fb5c4' : t <= opt + 12 ? '#27b24a' : t <= opt + 25 ? '#f2a516' : '#e8352a';
      roundRect(g, x, y, 56, 32, 6);
      g.fill();
      g.fillStyle = '#000';
      g.textAlign = 'center';
      g.font = 'bold 22px system-ui, sans-serif';
      g.fillText(String(Math.round(t)), x + 28, y + 17);
    });
    const wear = car.wheels.reduce((a, w) => Math.max(a, w.wear), 0);
    const ccx = tx + 150, ccy = ty + 35;
    g.beginPath();
    g.arc(ccx, ccy, 24, 0, Math.PI * 2);
    g.fillStyle = '#111';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = comp?.css ?? '#ffd400';
    g.stroke();
    g.fillStyle = '#fff';
    g.font = 'bold 24px system-ui, sans-serif';
    g.fillText(comp?.letter ?? '', ccx, ccy + 1);
    g.font = 'bold 18px system-ui, sans-serif';
    g.fillStyle = '#c9ced6';
    g.textAlign = 'left';
    g.fillText(`${Math.round(Math.max(0, 1 - wear) * 100)}%`, ccx + 30, ccy + 1);

    // bottom right: assists, the pit limiter, and the battery
    const bx = tx + 262, bw = rx - bx;
    badge(g, 'TC', bx, ty + 14, car.tc, car.tc && car.tcActive);
    badge(g, 'ABS', bx + 54, ty + 14, car.abs, car.abs && car.absActive);
    if (pit) {
      g.textAlign = 'right';
      g.fillStyle = flash ? '#3d7bff' : '#fff';
      g.font = 'bold 22px system-ui, sans-serif';
      g.fillText('PIT', rx, ty + 15);
    }
    const soc = this.soc;
    g.fillStyle = '#1d2026';
    g.fillRect(bx, ty + 38, bw, 18);
    g.fillStyle = soc > 0.5 ? '#2fd06a' : soc > 0.2 ? '#f2c200' : '#e8352a';
    g.fillRect(bx, ty + 38, bw * soc, 18);
    small(g, 'ERS', bx, ty + 72);
    small(g, `${Math.round(soc * 100)}%`, rx, ty + 72, 'right');
    this.done(g);
  }

  done(g) {
    g.restore();
    this.tex.needsUpdate = true;
  }

  dispose() {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.tex.dispose();
  }
}

/** Only the attributes every part has (so they merge), indexed. */
function clean(g) {
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.attributes.normal) g.computeVertexNormals();
  return g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()]);
}

/** A vertex colour (linear) over the whole of g. */
function paint(g, hex) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.Float32BufferAttribute(a, 3));
  return g;
}

/** The canvas spot of a point on the face (wheel frame x, y). */
function facePx(x, y) {
  return [(-x - FACE_BOX.x0) * FACE_PX, (FACE_BOX.y1 - y) * FACE_PX];
}

/** The face: the body's outline (wheel frame) just in front of it, facing the driver, uvs on the canvas's face. */
function faceGeometry(outline) {
  const pts = outline.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  const positions = [], uvs = [], index = [];
  for (const p of pts) {
    positions.push(p.x, p.y, FACE - 0.0004);
    const [u, v] = facePx(p.x, p.y);
    uvs.push(u / CW, 1 - v / CH);
  }
  for (const [a, b, c] of tris) {
    // facing -Z: clockwise seen from +Z
    const cross = (pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) - (pts[b].y - pts[a].y) * (pts[c].x - pts[a].x);
    index.push(...(cross > 0 ? [a, c, b] : [a, b, c]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pts.flatMap(() => [0, 0, -1]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

/** Point a plane's uvs at a region of the canvas. */
function remapUv(geo, r) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (r.x + uv.getX(i) * r.w) / CW, 1 - (r.y + (1 - uv.getY(i)) * r.h) / CH);
  }
}

/** The printed face, drawn once: carbon, the screen's bezel, button labels, the dials' numbered rings. */
function drawFace(g) {
  g.fillStyle = '#17181b';
  g.fillRect(0, 0, CW, FH);
  // a faint twill
  g.strokeStyle = 'rgba(255,255,255,0.035)';
  g.lineWidth = 2;
  for (let i = -FH; i < CW; i += 7) {
    g.beginPath();
    g.moveTo(i, FH); g.lineTo(i + FH, 0);
    g.stroke();
  }
  const at = (sx, y) => facePx(-sx, y);
  const px = (m) => m * FACE_PX;
  // the screen's bezel
  const [bx, by] = at(-PANEL.w / 2 - 0.004, PANEL.y + PANEL.h / 2 + 0.004);
  g.fillStyle = '#060607';
  roundRect(g, bx, by, px(PANEL.w + 0.008), px(PANEL.h + 0.008), 10);
  g.fill();
  g.strokeStyle = '#3a3d44';
  g.lineWidth = 2;
  g.stroke();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // buttons: a dark bezel round each, the label under it
  for (const [sx, y, , label] of BUTTONS) {
    const [x, yy] = at(sx, y);
    g.beginPath();
    g.arc(x, yy, px(0.0098), 0, Math.PI * 2);
    g.fillStyle = '#0a0a0b';
    g.fill();
    g.fillStyle = '#e8eaee';
    g.font = `bold ${label.length > 3 ? 10 : 12}px system-ui, sans-serif`;
    g.fillText(label, x, yy + px(0.0128));
  }
  // the dials: a segmented colour ring, numbers 1-12 round it, the name over it
  for (const [sx, label, , colours] of DIALS) {
    const [x, y] = at(sx, DIAL.y);
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * (1.25 - (1.5 * i) / 11);
      const half = (Math.PI * 1.5) / 11 / 2 - 0.03;
      g.beginPath();
      g.arc(x, y, px((DIAL.ring[0] + DIAL.ring[1]) / 2), -(a + half), -(a - half));
      g.strokeStyle = colours[Math.floor(i / 3)];
      g.lineWidth = px(DIAL.ring[1] - DIAL.ring[0]);
      g.stroke();
      g.fillStyle = '#e8eaee';
      g.font = 'bold 9px system-ui, sans-serif';
      g.fillText(String(i + 1), x + Math.cos(a) * px(DIAL.nums), y - Math.sin(a) * px(DIAL.nums));
    }
    g.fillStyle = '#c9ced6';
    g.font = 'bold 10px system-ui, sans-serif';
    g.fillText(label, x, y + px(0.0215));
  }
  // the thumb rotaries: eight position dots and the name
  for (const [sx, label] of THUMBS) {
    const [x, y] = at(sx, THUMB.y);
    for (let i = 0; i < 8; i++) {
      const a = Math.PI * (1.25 - (1.5 * i) / 7);
      g.beginPath();
      g.arc(x + Math.cos(a) * px(THUMB.r + 0.0032), y - Math.sin(a) * px(THUMB.r + 0.0032), 2, 0, Math.PI * 2);
      g.fillStyle = '#c9ced6';
      g.fill();
    }
    g.font = 'bold 10px system-ui, sans-serif';
    g.fillText(label, x, y + px(THUMB.r + 0.0085));
  }
}

function small(g, text, x, y, align = 'left') {
  g.textAlign = align;
  g.fillStyle = '#8b919c';
  g.font = 'bold 18px system-ui, sans-serif';
  g.fillText(text, x, y);
}

function badge(g, text, x, y, on, active) {
  g.font = 'bold 20px system-ui, sans-serif';
  const w = g.measureText(text).width + 16;
  g.fillStyle = active ? '#f2c200' : on ? '#1f9d47' : '#2a2d33';
  roundRect(g, x, y - 14, w, 28, 6);
  g.fill();
  g.fillStyle = on || active ? '#000' : '#6c727c';
  g.textAlign = 'left';
  g.fillText(text, x + 8, y + 1);
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
