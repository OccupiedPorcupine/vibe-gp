// The player's steering wheel and the driver's arms, seen from the driver view: a 2026-style
// carbon wheel (sculpted rubber grips, a raised display bezel, labelled buttons, two thumb
// rotaries and three numbered rotary dials, shift and clutch paddles) held in gloved hands, with
// a row of shift lights over a dash display (speed, gear, lap delta, position, tyre temperatures,
// battery, assists), turning with the front wheels. Built for the player's car only (and an AI
// car watched from its driver view); the display is only redrawn while the driver view is on. Our
// own layout and labels, after the features real F1 wheels share (src/wheelLayout.js).
//
// The wheel's and the arms' meshes come from public/models/cockpit.glb (tools/cockpit-asset/: the
// wheel modelled to the layout, the arms made with MPFB from MakeHuman's CC0 body), loaded once
// and shared; until it has loaded there's no wheel, and if it can't load a plain stand-in (a slab with the same
// printed face and display, grips and no arms: buildFallback). Two canvas textures: the
// wheel's printed face (labels, dial numbers; drawn once), and the display (shift lights and
// screen; redrawn every REDRAW), so a redraw uploads only the display. The arms are one skinned
// mesh: each hand rides on the wheel, each arm reaches it as src/armReach.js works out.
import * as THREE from 'three/webgpu';
import { float, mix, texture, uniform, vertexColor } from 'three/tsl';
import { simpleMaterial } from './materials.js';
import {
  AT, LEAN, GRIP, PANEL, BUTTONS, DIALS, DIAL, THUMBS, THUMB, FACE_BOX, FACE_PX, CW, FH, DISP,
} from './wheelLayout.js';
import { DRIVER_CAM } from './driverCam.js';
import { reachTable, reachAt } from './armReach.js';

const BASE = (typeof import.meta.env !== 'undefined' && import.meta.env.BASE_URL) || '/';
const REDRAW = 1 / 20; // s between display updates
// The steering wheel turns RATIO times the front wheels' steer, eased past KNEE towards MAX
// (rad): real F1 wheels have about 150-180 degrees of lock each way (the Monaco hairpin takes
// nearly all of it, arms crossed), but this car's lock comes at walking pace (in a spin, in the
// gravel), where a crossed forearm would only hide the way out; ~105 degrees at full lock
const RATIO = 4;
const KNEE = 1.31, MAX = 1.92;

let cockpit; // the loaded model: a promise of its parts, or null if it didn't load

/** Load public/models/cockpit.glb and the arms' textures (once). */
function loadCockpit() {
  cockpit ??= (async () => {
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      const tex = new THREE.TextureLoader();
      const map = (name, srgb) => new Promise((resolve, reject) => {
        const t = tex.load(`${BASE}models/${name}`, () => resolve(t), undefined, reject);
        t.flipY = false; // (glTF's uvs: v down from the top)
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 4;
      });
      const [gltf, albedo, normal] = await Promise.all([loader.loadAsync(`${BASE}models/cockpit.glb`), map('hands-albedo.webp', true), map('hands-normal.webp', false)]);
      const scene = gltf.scene;
      scene.updateMatrixWorld(true);
      const parts = { meshes: [], arms: null, albedo, normal };
      scene.traverse((o) => {
        if (o.isSkinnedMesh) parts.arms = o;
        else if (o.isMesh) parts.meshes.push({ geometry: o.geometry, material: o.material.name, matrix: o.matrixWorld.clone() });
      });
      if (!parts.arms) throw new Error('no arms in the model');
      return parts;
    } catch (e) {
      console.warn("the steering wheel's model didn't load: the driver view has a plain stand-in wheel, no arms", e);
      return null;
    }
  })();
  return cockpit;
}

/** The lightest of a colour or a list of them (null ones skipped). */
function lightest(c) {
  const list = (Array.isArray(c) ? c : [c]).filter((x) => x != null).map((x) => new THREE.Color(x));
  const lum = (x) => 0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b;
  return list.reduce((a, b) => (lum(b) > lum(a) ? b : a), new THREE.Color(0xd8d8d8).multiplyScalar(list.length ? 0 : 1));
}

/** The grip at t (0 top .. 1 bottom) on side (+1 left): { centre, axis (up the grip) }, unturned. */
function gripAt(t, side) {
  const P = GRIP.path, f = t * (P.length - 1), i = Math.min(P.length - 2, Math.floor(f)), k = f - i;
  const [x0, y0] = P[i], [x1, y1] = P[i + 1];
  return {
    centre: new THREE.Vector3((x0 + (x1 - x0) * k) * side, y0 + (y1 - y0) * k, GRIP.z),
    axis: new THREE.Vector3((x0 - x1) * side, y0 - y1, 0).normalize(),
  };
}

export class SteeringWheel {
  /**
   * carbon: the car's carbon material; sleeve / strap / trim: the race suit, the gloves' wrist
   * strap and their trim and stitching (colours; trim may be a list: the lightest is taken, so the
   * thread shows on the dark glove);
   * modelCar: whether the car is (by now) the model file's, not the code-built one (see fit).
   */
  constructor(carbon, { sleeve = 0x1c1d22, strap = 0x1c1d22, trim = 0xd8d8d8, modelCar = () => true } = {}) {
    this.group = new THREE.Group(); // tilted towards the driver
    this.group.rotation.x = LEAN; // top forward, face tipped up towards the eyes
    this.modelCar = modelCar;
    this.code = null; // (fitted on the first steer)
    this.spin = new THREE.Group(); // turns with the steering, hands and all
    this.group.add(this.spin);
    this.carbon = carbon;
    this.materials = [];
    this.angle = 0;

    // the printed face (drawn once, uploaded once) and the display (redrawn): a canvas each
    const canvasTexture = (w, h) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.flipY = false; // (the model's uvs: glTF's, v down from the top)
      return t;
    };
    this.faceTex = canvasTexture(CW, FH);
    drawFace(this.faceTex.image.getContext('2d'));
    this.tex = canvasTexture(DISP.w, DISP.h);
    this.ctx = this.tex.image.getContext('2d');
    // (the suit's colour a shade down: the sleeve is in the cockpit's shadow and fills much of the
    // view at a big lock)
    this.tints = { sleeve: uniform(new THREE.Color(sleeve).multiplyScalar(0.6)), strap: uniform(new THREE.Color(strap)), trim: uniform(lightest(trim)) };

    this.soc = 0.9; // the battery's charge (display only, see update)
    this.wait = 0;
    this.draw(null);
    loadCockpit().then((parts) => {
      if (this.disposed) return;
      if (parts) this.build(parts);
      else this.buildFallback();
    });
  }

  /**
   * The stand-in when the model file can't be loaded: a carbon slab the size of the wheel's outline, its printed face and
   * the display on it, a rubber grip down each side. No arms (their rig is in the file).
   */
  buildFallback() {
    const mat = (m) => (this.materials.push(m), m);
    const { x0, y1, w, h } = FACE_BOX;
    const cx = x0 + w / 2, cy = y1 - h / 2;
    const plane = (pw, ph) => { // (the canvases' v runs down from the top: flip the plane's)
      const g = new THREE.PlaneGeometry(pw, ph);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
      return g;
    };
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.02), this.carbon);
    slab.position.set(cx, cy, 0);
    const face = mat(new THREE.MeshStandardNodeMaterial());
    face.colorNode = texture(this.faceTex).rgb;
    face.roughnessNode = float(0.55);
    const faceMesh = new THREE.Mesh(plane(w, h), face);
    faceMesh.position.set(cx, cy, -0.0105); // (the face looks back at the driver: -Z)
    faceMesh.rotation.y = Math.PI;
    const screen = mat(new THREE.MeshBasicNodeMaterial({ fog: false }));
    screen.colorNode = texture(this.tex).rgb.mul(float(1.15));
    screen.toneMapped = false;
    const display = new THREE.Mesh(plane(PANEL.w, PANEL.h), screen);
    display.position.set(0, PANEL.y, -0.0115);
    display.rotation.y = Math.PI;
    const rubber = mat(simpleMaterial(0x141416, 0.92));
    for (const side of [1, -1]) {
      const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, h * 0.7, 4, 8), rubber);
      grip.position.set(side * (w / 2 - 0.004), cy, -0.004);
      this.spin.add(grip);
    }
    this.spin.add(slab, faceMesh, display);
    this.group.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = false;
    });
    this.steer(this.angle);
  }

  /** The wheel's and the arms' meshes, from the loaded model. */
  build(parts) {
    const mat = (m) => (this.materials.push(m), m);
    const face = mat(new THREE.MeshStandardNodeMaterial());
    face.colorNode = texture(this.faceTex).rgb;
    face.roughnessNode = float(0.55);
    // the display glows (unlit, no fog, not tone mapped)
    const screen = mat(new THREE.MeshBasicNodeMaterial({ fog: false }));
    screen.colorNode = texture(this.tex).rgb.mul(float(1.15));
    screen.toneMapped = false;
    const caps = mat(simpleMaterial(0xffffff, 0.4));
    caps.vertexColors = true;
    const byName = {
      carbon: this.carbon,
      rubber: mat(simpleMaterial(0x141416, 0.92)),
      face,
      screen,
      caps,
      trim: mat(simpleMaterial(0x2a2b2e, 0.42, 0.55)),
    };
    for (const { geometry, material, matrix } of parts.meshes) {
      const m = new THREE.Mesh(geometry, byName[material] ?? this.carbon);
      matrix.decompose(m.position, m.quaternion, m.scale);
      this.spin.add(m);
    }

    // the arms: the glove's and the sleeve's texture, the sleeve and the glove's wrist strap tinted
    // the team's colour (the vertex colour's red and green), the glove's trim and stitching its
    // accent (where the albedo's alpha is clear)
    const glove = mat(new THREE.MeshStandardNodeMaterial());
    const vc = vertexColor();
    // (the glove's dark knit lifted a little, so its shape reads in the cockpit's shade)
    const albedo = texture(parts.albedo);
    glove.colorNode = albedo.rgb.mul(mix(float(1.6), this.tints.sleeve, vc.r)).mul(mix(float(1), this.tints.strap, vc.g))
      .mul(mix(float(1), this.tints.trim, float(1).sub(albedo.a)));
    glove.normalMap = parts.normal;

    glove.roughnessNode = float(0.82);
    const src = parts.arms;
    const rest = new Map(); // bone name: its rest matrix in the wheel frame
    for (const b of src.skeleton.bones) rest.set(b.name, b.matrixWorld.clone());
    const bones = src.skeleton.bones.map((b) => {
      const n = new THREE.Bone();
      n.name = b.name;
      return n;
    });
    const arms = new THREE.SkinnedMesh(src.geometry, glove);
    // (the inverse bind matrices carry the quantized positions' scale and offset)
    arms.bind(new THREE.Skeleton(bones, src.skeleton.boneInverses.map((m) => m.clone())), src.bindMatrix.clone());
    arms.frustumCulled = false; // (its bounds are the rest pose's)
    this.group.add(arms);
    const get = (name) => bones.find((b) => b.name === name);
    const v = () => new THREE.Vector3(), q = () => new THREE.Quaternion();
    this.arms = ['L', 'R'].map((side) => {
      const r = (k) => {
        const m = rest.get(`${k}_${side}`), p = v(), o = q();
        m.decompose(p, o, v());
        return { p, q: o };
      };
      const upper = r('upper'), fore = r('fore'), hand = r('hand');
      // the hand rides on the wheel, as it was modelled
      const handBone = get(`hand_${side}`);
      handBone.position.copy(hand.p);
      handBone.quaternion.copy(hand.q);
      this.spin.add(handBone);
      const upperBone = get(`upper_${side}`), foreBone = get(`fore_${side}`);
      this.group.add(upperBone, foreBone);
      return {
        upperBone, foreBone, handBone,
        upperRest: upper.q, upperDir: fore.p.clone().sub(upper.p).normalize(),
        // the forearm's rest turn relative to the hand's, and its direction in the hand's frame
        foreInHand: hand.q.clone().invert().multiply(fore.q),
        foreDirHand: hand.p.clone().sub(fore.p).normalize().applyQuaternion(hand.q.clone().invert()),
        handRest: hand.q, wrist: hand.p.clone(),
        lengths: [upper.p.distanceTo(fore.p), fore.p.distanceTo(hand.p)],
        shoulder: upper.p, side: side === 'L' ? 1 : -1,
      };
    });
    for (const arm of this.arms) arm.grip = gripAt(GRIP.hand, arm.side);
    this._pose = { elbow: v(), roll: 0 };
    this._v = [v(), v(), v(), v(), v()];
    this._q = [q(), q(), q(), q()];
    this.group.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = false;
    });
    if (this.code !== null) this.fit(this.code);
    this.steer(this.angle);
  }

  /**
   * Sit the wheel for the car: the code-built car's driver sits further back in its cockpit (its
   * eye: DRIVER_CAM.codeEye), wheel and all; and work out the arms' poses through the turn for
   * the eye of the driver view (src/armReach.js).
   */
  fit(code) {
    this.code = code;
    const [up, fwd] = code ? DRIVER_CAM.codeEye : [0, 0];
    this.group.position.set(AT[0], AT[1], AT[2] + fwd);
    if (!this.arms) return;
    this.group.updateMatrix();
    const toWheel = this.group.matrix.clone().invert();
    const v = (a) => new THREE.Vector3(a[0], a[1] + up, a[2] + fwd).applyMatrix4(toWheel);
    const eye = v(DRIVER_CAM.eye);
    const ahead = v(DRIVER_CAM.look).sub(eye).normalize();
    const right = new THREE.Vector3(0, 1, 0).applyQuaternion(this.group.quaternion.clone().invert()).cross(ahead).negate().normalize();
    const tanY = Math.tan((DRIVER_CAM.fov / 2) * Math.PI / 180);
    const view = { eye, fwd: ahead, right, up: new THREE.Vector3().crossVectors(right, ahead), tanY, tanX: (tanY * 16) / 9 };
    for (const arm of this.arms) arm.table = reachTable(arm, arm.grip, view, MAX);
  }

  /** Turn with the front wheels (rad of front wheel steer, + is left). */
  steer(angle) {
    this.angle = angle;
    const code = !this.modelCar();
    if (code !== this.code) this.fit(code);
    // + steer turns left: the top of the wheel moves to the car's left (+X); seen from the
    // driver (looking +Z) that is anticlockwise
    let a = Math.abs(angle) * RATIO;
    if (a > KNEE) a = KNEE + (MAX - KNEE) * Math.tanh((a - KNEE) / (MAX - KNEE));
    a *= -Math.sign(angle);
    this.spin.rotation.z = a;
    if (!this.arms) return;
    // each arm: the hand where the wheel has taken it, rolled round the grip; the forearm from
    // the wrist to the elbow armReach found, keeping the hand's turn about its length; the upper
    // arm from the elbow back towards the shoulder, which gives (out of sight) for the arm's
    // length, and only swings
    const spinQ = this.spin.quaternion;
    const [w, s, elbow, t, u] = this._v;
    const [handQ, ref, swing, roll] = this._q;
    const pose = this._pose;
    for (const arm of this.arms) {
      const { lengths: [l1, l2], grip, handBone } = arm;
      reachAt(arm.table, a, pose);
      roll.setFromAxisAngle(grip.axis, pose.roll);
      handBone.position.copy(arm.wrist).sub(grip.centre).applyQuaternion(roll).add(grip.centre);
      handBone.quaternion.copy(roll).multiply(arm.handRest);
      w.copy(handBone.position).applyQuaternion(spinQ);
      handQ.copy(spinQ).multiply(handBone.quaternion);
      u.copy(arm.foreDirHand).applyQuaternion(handQ); // the forearm's way, turned with the hand
      t.subVectors(pose.elbow, w).normalize();
      elbow.copy(w).addScaledVector(t, l2);
      s.subVectors(arm.shoulder, elbow).normalize();
      // the upper arm
      arm.upperBone.position.copy(elbow).addScaledVector(s, l1);
      arm.upperBone.quaternion.copy(swing.setFromUnitVectors(arm.upperDir, s.negate())).multiply(arm.upperRest);
      // the forearm: from the hand's turn, swung to point from the elbow to the wrist
      ref.copy(handQ).multiply(arm.foreInHand);
      t.negate();
      arm.foreBone.position.copy(elbow);
      arm.foreBone.quaternion.copy(swing.setFromUnitVectors(u, t)).multiply(ref);
    }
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
    this.disposed = true;
    for (const m of this.materials) m.dispose();
    this.tex.dispose();
    this.faceTex.dispose();
  }
}

/** The canvas spot of a point on the face (wheel frame x, y). */
function facePx(x, y) {
  return [(-x - FACE_BOX.x0) * FACE_PX, (FACE_BOX.y1 - y) * FACE_PX];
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
