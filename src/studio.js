// Car studio (studio.html): one team's car on a turntable-style grid of fixed views, for
// comparing the model against photos of the real car. Dev tool, not part of the game.
//
//   studio.html?team=<id>[&view=grid|detail|side|front|rear|top|three|threeRear|nose|pod|tail|corner|cornerTop|cornerFront|wheel|wheelTop|rearCorner|podSide|cockpit|cannon|ducts|rearDucts][&w=1600&h=1000][&webgl=1]
//   (webgl=1: the WebGL2 backend, as in the game; headless Chrome has no WebGPU adapter)
//   (team=safetycar: the safety car, src/gtCar.js)
//   &ai=1: the car as an AI car is built (merged meshes, LOD, shadow stand-in); &lod=0..2 its level
//   &seat=1: the team's second car (its driver's race number)
//   &quality=mobile: the Low profile (src/quality.js)
//   &aero=1: active aero in straight-line mode (flaps open); &explode=0.4: the parts spread apart;
//   &compound=soft|medium|hard: the tyres fitted (their sidewall markings);
//   &damage=1: a damaged car with its broken parts beside it (see damageTest);
//   &damagepanel=1: sliders for every damage level (CarDamage, with cascades: switch them off in the panel) and tick boxes for lost wheels (see damagePanel);
//   &boxes=1: the collision boxes and damage points over it
//   &debrischeck=1 (not with &car=code): skinning leaves every debris box where it was, torn-off parts are whole at each level (see debrisCheck)
//   &decalcheck=1 (not with &car=code): the wings' sponsor decals land on the file's parts (see decalCheck)
//   window.__studio.stats: the car's meshes drawn (≈ draw calls in one pass) and triangles
//   the model-file body (src/carAsset.js) by default, &car=code the code-built car; &carurl=<url> another file
//   view=shots: the fixed camera rig (src/carShots.js, scripts/car-shots.mjs) as a grid;
//   view=shot-<name> one of its views (front34 side rear34 top cockpit chase)
//
// Sets window.__studio = { ready, adapter, team, stats } once the frame is drawn (and, not
// enumerable, car, scene, THREE and draw())
// (scripts/car-shot.mjs waits for it to take screenshots).
import * as THREE from 'three/webgpu';
import { Car, MIRROR_LAYER, PARKED } from './car.js';
import { TEAMS, teamById } from './teams.js';
import { skyNode } from './materials.js';
import { setDecalResolution } from './decals.js';
import { GTCar } from './gtCar.js';
import { BOXES } from './carShape.js';
import { PARTS, CarDamage } from './damage.js';
import { COMPOUNDS } from './tyres.js';
import { SHOT_VIEWS, SHOT_ORDER } from './carShots.js';
import { carAssetWanted, carAssetSettled, HINGED, decalCover } from './carAsset.js';

setDecalResolution(4200); // close-ups for comparing against photos: the logos at full sharpness

const SUN_DIR = [0.45, 0.8, 0.35];
// camera position (car frame: +Z forward, +X left) and target, per view
const VIEWS = {
  three: { pos: [4.6, 1.9, 5.6], at: [0, 0.45, 0.1], fov: 32, label: 'front 3/4 (left)' },
  side: { pos: [9.5, 0.75, 0], at: [0, 0.5, 0.05], fov: 34, ortho: true, label: 'side (left)' },
  threeRear: { pos: [-5.0, 2.1, -5.8], at: [0, 0.5, -0.3], fov: 32, label: 'rear 3/4 (right)' },
  front: { pos: [0, 0.7, 9], at: [0, 0.5, 0], fov: 22, ortho: true, label: 'front' },
  top: { pos: [0, 9, 0.001], at: [0, 0, 0.05], fov: 34, ortho: true, label: 'top' },
  rear: { pos: [0, 0.8, -9], at: [0, 0.5, 0], fov: 22, ortho: true, label: 'rear' },
  // close-ups (not in the grid)
  nose: { pos: [1.9, 0.75, 4.3], at: [0.15, 0.2, 2.3], fov: 30, label: 'front wing and nose' },
  pod: { pos: [2.2, 1.0, 2.2], at: [0.3, 0.45, 0.3], fov: 34, label: 'sidepod inlet and cockpit' },
  tail: { pos: [-1.9, 1.2, -4.6], at: [0, 0.55, -2.2], fov: 32, label: 'rear wing and diffuser' },
  corner: { pos: [2.4, 0.6, 2.9], at: [0.75, 0.35, 1.75], fov: 30, label: 'front corner' },
  cornerTop: { pos: [1.5, 2.6, 2.6], at: [0.55, 0.3, 1.65], fov: 30, label: 'front corner from above' },
  cornerFront: { pos: [0.9, 0.42, 4.6], at: [0.55, 0.32, 1.7], fov: 22, label: 'front corner from ahead' },
  wheel: { pos: [3.4, 0.36, 1.75], at: [0.76, 0.34, 1.75], fov: 12, label: 'front-left wheel from the side' },
  wheelTop: { pos: [0.95, 3.4, 1.751], at: [0.76, 0.3, 1.75], fov: 13, label: 'front-left wheel from above' },
  rearCorner: { pos: [2.6, 0.75, -3.4], at: [0.6, 0.4, -1.7], fov: 30, label: 'rear corner' },
  podSide: { pos: [3.4, 0.5, 0.2], at: [0.4, 0.42, -0.05], fov: 34, label: 'sidepod and floor edge' },
  cockpit: { pos: [1.4, 1.6, 1.2], at: [0, 0.78, -0.2], fov: 34, label: 'halo and engine cover' },
  ducts: { pos: [0.25, 0.75, 3.4], at: [0.7, 0.3, 1.75], fov: 28, label: 'front brake duct' },
  rearDucts: { pos: [0.15, 0.95, -3.4], at: [0.72, 0.4, -1.65], fov: 28, label: 'rear brake duct' },
  cannon: { pos: [-1.1, 0.95, -3.6], at: [0, 0.45, -2.35], fov: 26, label: 'cooling outlet and gearbox' },
  wingSide: { pos: [3.2, 1.0, -2.05], at: [0, 0.82, -2.05], fov: 16, label: 'rear wing from the side' },
  wingRear: { pos: [0, 1.0, -5.2], at: [0, 0.82, -2.1], fov: 16, label: 'rear wing from behind' },
  wingSlots: { pos: [1.5, 1.45, -3.7], at: [0.15, 0.86, -2.08], fov: 20, label: 'rear wing elements and slots' },
  wingTop: { pos: [0, 4.5, -2.05], at: [0, 0.8, -2.05], fov: 22, label: 'rear wing from above' },
  // the broken parts damageTest lays beside the car (&damage=1): the left side's, the right side's
  debrisL: { pos: [5.6, 3.6, -0.4], at: [1.7, 0.1, -0.4], fov: 42, label: 'broken parts (left)' },
  debrisR: { pos: [-5.6, 3.6, -0.4], at: [-1.7, 0.1, -0.4], fov: 42, label: 'broken parts (right)' },
};
for (const [k, v] of Object.entries(SHOT_VIEWS)) VIEWS[`shot-${k}`] = v;
const SHOTS = SHOT_ORDER.map((k) => `shot-${k}`);
const GRID = ['three', 'side', 'threeRear', 'front', 'top', 'rear'];
// close-ups for checking the details (view=detail)
const DETAIL = ['nose', 'pod', 'tail', 'corner', 'cornerTop', 'rearCorner', 'cannon', 'podSide', 'cockpit'];

const q = new URLSearchParams(location.search);
const gt = q.get('team') === 'safetycar';
const team = gt ? null : teamById(q.get('team') ?? TEAMS[0].id);
const view = q.get('view') ?? 'grid';
const W = +(q.get('w') ?? innerWidth), H = +(q.get('h') ?? innerHeight);

async function main() {
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: q.has('webgl') });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.25; // (Neutral has no ACES 1/0.6 gain: this matches ACES's mean brightness)
  renderer.shadowMap.enabled = true;
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  renderer.setScissorTest(true); // after init: the WebGL backend has no context before it

  let adapter = 'unknown';
  const be = renderer.backend;
  if (be.isWebGPUBackend) {
    const info = (await navigator.gpu?.requestAdapter())?.info ?? {};
    adapter = `WebGPU ${info.vendor ?? ''} ${info.architecture ?? ''} ${info.device ?? ''} ${info.description ?? ''}`.trim();
  } else {
    const gl = be.gl;
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    adapter = `WebGL2 ${ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER)}`;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8a9099);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.backgroundNode = skyNode(SUN_DIR, { sunDisc: false, ridges: false });
  scene.environment = pmrem.fromScene(envScene, 0, 0.1, 100, { size: 256 }).texture;
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  sun.position.set(...SUN_DIR.map((v) => v * 20));
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 50 });
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardNodeMaterial({ color: 0x5c6066, roughness: 0.9 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const car = gt ? new GTCar() : new Car(team, { ai: q.has('ai'), seat: +(q.get('seat') ?? 0) });
  scene.add(car.group);
  car.update(PARKED, 0, gt ? 'orange' : undefined);
  // the model-file body (src/carAsset.js), once loaded (or the code-built car if it fails or ?car=code)
  const debris = carAssetWanted() && !gt && q.has('debrischeck') ? debrisCentres(car) : null;
  if (carAssetWanted() && !gt) await carAssetSettled(20000);
  if (debris) debrisCheck(car, debris);
  if (q.has('decalcheck') && car.assetDecals) decalCheck(car);
  if (q.has('lod') && car.setLodLevel) car.setLodLevel(+q.get('lod'), true);
  if (COMPOUNDS[q.get('compound')] && car.setCompound) car.setCompound(COMPOUNDS[q.get('compound')]);
  if (q.has('aero') && car.setActiveAero) car.setActiveAero(+q.get('aero') || 1); // active aero opened
  if (q.has('explode') && car.parts) explode(car, +q.get('explode') || 0.4);
  if (q.has('damage') && car.setDamage) damageTest(car, scene);
  if (q.has('damagepanel') && car.setDamage) damagePanel(car, scene, () => window.__studio?.draw?.());
  if (q.has('boxes') && !gt) scene.add(collisionBoxes());

  const names = view === 'grid' ? GRID : view === 'detail' ? DETAIL : view === 'shots' ? SHOTS : [view];
  const cols = names.length > 1 ? 3 : 1, rows = Math.ceil(names.length / cols);
  const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  const draw = () => {
    names.forEach((n, i) => {
      const v = VIEWS[n];
      const row = Math.floor(i / cols);
      const x = (i % cols) * cw;
      // viewport origin: top-left on both backends (three's WebGL backend flips it itself)
      const y = row * ch;
      const top = row * ch;
      const aspect = cw / ch;
      let cam;
      if (v.ortho) {
        const half = n === 'side' || n === 'top' ? 3.2 : 1.35;
        const hh = n === 'side' || n === 'top' ? half / aspect : half;
        cam = new THREE.OrthographicCamera(-hh * aspect, hh * aspect, hh, -hh, 0.1, 50);
        if (n === 'top') cam.up.set(-1, 0, 0); // nose to the right of the frame like the side view
      } else {
        cam = new THREE.PerspectiveCamera(v.fov, aspect, 0.1, 100);
      }
      cam.layers.enable(MIRROR_LAYER);
      if (car.setDriverView) car.setDriverView(!!v.driver);
      if (v.driver) {
        // the driver's eyes: in the body's frame, as the game's driver camera
        car.group.updateMatrixWorld(true);
        cam.position.copy(car.body.localToWorld(new THREE.Vector3(...v.pos)));
        cam.lookAt(car.body.localToWorld(new THREE.Vector3(...v.at)));
      } else {
        cam.position.set(...v.pos);
        cam.lookAt(...v.at);
      }
      renderer.setViewport(x, y, cw, ch);
      renderer.setScissor(x, y, cw, ch);
      renderer.render(scene, cam);
      if (names.length > 1) {
        const el = document.createElement('div');
        el.className = 'lbl';
        el.style.left = `${x + 8}px`;
        el.style.top = `${top + 24}px`;
        el.textContent = v.label;
        document.body.appendChild(el);
      }
    });
  };
  draw();
  await new Promise((r) => requestAnimationFrame(r));
  document.querySelectorAll('.lbl').forEach((e) => e.remove());
  draw();
  document.getElementById('info').textContent = `${gt ? 'Safety car Mercedes-AMG GT 63 Pro' : `${team.name} ${team.car}`} — ${adapter}`;
  const stats = carStats(car.group);
  window.__studio = { ready: true, adapter, team: gt ? 'safetycar' : team.id, stats };
  // for scripts that swap parts in and redraw (a model file's part against the code-built
  // one): not enumerable, so JSON.stringify(window.__studio) still works
  for (const [k, v] of Object.entries({ car, scene, THREE, draw })) Object.defineProperty(window.__studio, k, { value: v });
}

/**
 * The collision boxes (carShape.js BOXES) as wire boxes and the damage points (damage.js
 * PARTS) as small crosses, in the car body frame (their x forward / y left is the car's z / x).
 */
function collisionBoxes() {
  const pos = [];
  const seg = (a, b) => pos.push(...a, ...b);
  for (const d of BOXES) {
    const c = [[d.y0, d.x0], [d.y1, d.x0], [d.y1, d.x1], [d.y0, d.x1]];
    for (let i = 0; i < 4; i++) {
      const [x0, z0] = c[i], [x1, z1] = c[(i + 1) % 4];
      seg([x0, d.h0, z0], [x1, d.h0, z1]);
      seg([x0, d.h1, z0], [x1, d.h1, z1]);
      seg([x0, d.h0, z0], [x0, d.h1, z0]);
    }
  }
  for (const p of PARTS) {
    for (const [x, y] of p.pts) {
      seg([y - 0.03, 0.05, x], [y + 0.03, 0.05, x]);
      seg([y, 0.05, x - 0.03], [y, 0.05, x + 0.03]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicNodeMaterial({ color: 0x33ff66, depthTest: false }));
  lines.renderOrder = 10;
  return lines;
}

/**
 * A damaged car, to see the damage poses and the debris (dev check): the left front wing half
 * broken off, the right endplate knocked off, the rear wing bent, the left sidepod crushed,
 * the right floor edge torn off, the left mirror gone, the right rear suspension bent and the
 * left rear wheel torn off. The broken parts lie beside the car.
 */
function damageTest(car, scene) {
  const damage = {
    wing: [0.8, 0.5], rearWing: 0.5, rearWingBroken: false, sidepod: [1, 0], floor: [0, 0.7], mirror: [1, 0],
    suspension: [0, 0, 0, 0.5], wheelOff: [false, false, true, false], engine: 0, flat: () => 0,
  };
  const state = { vel: { x: 0, z: 0 }, yaw: 0, position: { x: 0, z: 0 } };
  scene.add(car.debris);
  car.setWing(damage, 'car', state);
  car.setDamage(damage, state, 0);
  // lay the pieces down beside the car, spread along it
  car.pieces.forEach((p, i) => {
    p.obj.position.set(i % 2 ? -1.6 : 1.6, 0.15, 1.8 - i * 1.1);
    p.obj.rotation.set(0, 0, 0);
  });
}

/**
 * &damagepanel=1: a slider for each damage level (a wing half, the rear wing, floor edges, sidepods, mirrors, suspension
 * corners, tyres, the engine) and a box for each wheel torn off, applied to a real CarDamage (so the cascades of
 * damage.js run: untick "cascades" to see each level alone) and shown on the car as in the game (car.setWing /
 * setDamage). The torn-off parts lie beside the car. window.__damagePanel(levels) sets them from a script:
 * { wing0: 0.8, sidepod1: 1, engine: 0.6, wheel2: true, cascades: false }.
 */
const PANEL_FIELDS = [
  ['wing', 2, 'front wing'], ['rearWing', 1, 'rear wing'], ['floor', 2, 'floor edge'], ['sidepod', 2, 'sidepod'], ['mirror', 2, 'mirror'],
  ['suspension', 4, 'suspension'], ['tyre', 4, 'tyre'], ['engine', 1, 'engine'],
];
function damagePanel(car, scene, redraw) {
  scene.add(car.debris);
  const state = { vel: { x: 0, z: 0 }, yaw: 0, position: { x: 0, z: 0 } };
  const levels = {};
  const apply = () => {
    const d = new CarDamage();
    if (levels.cascades === false) d.cascade = () => {};
    for (const [field, n] of PANEL_FIELDS) {
      for (let i = 0; i < n; i++) {
        const v = levels[n === 1 ? field : field + i] ?? 0;
        if (v > 0) d.add(field, n === 1 ? null : i, v);
      }
    }
    for (let c = 0; c < 4; c++) if (levels['wheel' + c]) d.loseWheel(c);
    // start from a clean car each time: pieces from the last setting go, the parts are put back
    for (const p of car.pieces.splice(0)) { car.debris.remove(p.obj); p.dispose?.(); }
    car.setDamage(new CarDamage(), state, 0);
    car.setWing(new CarDamage(), 'car', state);
    car.setWing(d, 'car', state);
    car.setDamage(d, state, 0);
    car.pieces.forEach((p, i) => { p.obj.position.set(i % 2 ? -1.6 : 1.6, 0.15, 1.8 - i * 1.1); p.obj.rotation.set(0, 0, 0); });
    window.__damagePanelState = { levels: { ...levels }, gone: d.components().filter((c) => c.gone).map((c) => c.id), pieces: car.pieces.length };
    redraw?.();
  };
  const inputs = {}; // the panel's slider or box for each key, so a script's levels show on it
  window.__damagePanel = (set) => {
    Object.assign(levels, set);
    for (const [k, el] of Object.entries(inputs)) {
      if (el.type === 'checkbox') el.checked = levels[k] !== false && !!levels[k];
      else el.value = levels[k] ?? 0;
    }
    apply();
    return window.__damagePanelState;
  };
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8px;top:8px;background:#000b;color:#fff;font:11px sans-serif;padding:8px;border-radius:6px;max-height:96vh;overflow:auto;z-index:10';
  const row = (label, input) => { const r = document.createElement('label'); r.style.cssText = 'display:flex;gap:6px;align-items:center;margin:1px 0'; const t = document.createElement('span'); t.style.width = '110px'; t.textContent = label; r.append(t, input); box.append(r); };
  const check = (key, label, on = false) => { const c = document.createElement('input'); c.type = 'checkbox'; c.checked = on; c.oninput = () => { levels[key] = c.checked; apply(); }; inputs[key] = c; row(label, c); };
  check('cascades', 'cascades', true);
  levels.cascades = true;
  for (const [field, n, name] of PANEL_FIELDS) {
    for (let i = 0; i < n; i++) {
      const key = n === 1 ? field : field + i;
      const r = document.createElement('input');
      r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.01; r.value = 0;
      r.oninput = () => { levels[key] = +r.value; apply(); };
      inputs[key] = r;
      row(n === 1 ? name : `${name} ${['FL', 'FR', 'RL', 'RR'].slice(0, n === 4 ? 4 : 0)[i] ?? ['L', 'R'][i]}`, r);
    }
  }
  for (let c = 0; c < 4; c++) check('wheel' + c, `wheel ${['FL', 'FR', 'RL', 'RR'][c]} off`);
  document.body.append(box);
  apply();
}

/**
 * &debrischeck=1 (the model-file car): skinning the car with the file must leave every part's debris
 * box (userData.debris, see car.setDebrisBoxes) where it was in the world, the re-hinged flaps'
 * (carAsset.js HINGED) included. A flap with no box of its own gets a probe box first, so its
 * pivot move is covered too; and each torn-off part at each level (pieceDebris). Logs and sets
 * window.__debrisCheck { ok, worst (m), parts, pieces }.
 */
function debrisCentres(car) {
  for (const id of HINGED) car.parts[id].userData.debris ??= { c: [0.03, 0.02, -0.05], h: [0.05, 0.3, 0.05], probe: true };
  car.group.updateMatrixWorld(true);
  const at = {};
  for (const [id, p] of Object.entries(car.parts)) {
    if (p.userData.debris) at[id] = new THREE.Vector3().fromArray(p.userData.debris.c).applyMatrix4(p.matrixWorld);
  }
  return at;
}
function debrisCheck(car, before) {
  car.group.updateMatrixWorld(true);
  const parts = {};
  let worst = 0;
  for (const [id, was] of Object.entries(before)) {
    const p = car.parts[id];
    const now = new THREE.Vector3().fromArray(p.userData.debris.c).applyMatrix4(p.matrixWorld);
    const d = now.distanceTo(was);
    worst = Math.max(worst, d);
    parts[id] = { mm: +(d * 1000).toFixed(3), hinged: HINGED.includes(id), probe: !!p.userData.debris.probe };
  }
  const pieces = pieceDebris(car);
  window.__debrisCheck = { ok: worst < 0.001 && pieces.every((w) => w.ok), worst, skinned: !!car.assetSkinned, parts, pieces };
  console.log(`car model debris check: ${JSON.stringify(window.__debrisCheck)}`);
}

/**
 * &decalcheck=1 (the model-file car): every wing decal the team has, moved onto the file's part
 * (carAsset.js placeDecals), lies within that part's bounds (at least 98% of it). Logs and sets
 * window.__decalCheck { ok, decals }.
 */
function decalCheck(car) {
  const decals = car.assetDecals.filter((d) => d.on).map((d) => ({
    part: d.part, logo: d.logo ?? d.text, on: d.on.id, at: d.at.map((v) => +v.toFixed(3)), size: d.size.map((v) => +v.toFixed(3)), cover: +decalCover(d).toFixed(3),
  }));
  window.__decalCheck = { ok: decals.every((d) => d.cover >= 0.98), team: car.team.id, decals };
  console.log(`car model decal check: ${JSON.stringify(window.__decalCheck)}`);
}

/**
 * Each part that can come off, torn off (car.spawnDebris, as setWing / setDamage do) at each level
 * of detail the car has (an AI car's 0..2), must be the part as built at the nearest level: the
 * file's meshes (a wheel its tyre and rim, and no code tyre: not the near one they replaced, nor an
 * AI car's old far one), none from a far level (carAsset.js swaps them) or the merged body, and all
 * of them drawn. The car keeps its level and its merged body. Counts the piece's meshes.
 */
function pieceDebris(car) {
  const state = { vel: { x: 0, z: 0 }, yaw: 0, position: { x: 0, z: 0 } };
  const parts = [
    ...car.wheels.map((w, i) => [`wheel${['FL', 'FR', 'RL', 'RR'][i]}`, w.steer]),
    ['frontWingL', car.wingSides[0].pivot], ['frontEndplateR', car.wingSides[1].endplate], ['rearWing', car.rearWingPivot],
    ['floorEdgeL', car.floorEdges[0]], ['mirrorR', car.mirrors[1].group],
  ];
  const out = [];
  for (const level of car.lodMeshes ? [0, 1, 2] : [0]) {
    if (car.lodMeshes) car.setLodLevel(level, true);
    const merged = car.merged;
    for (const [id, part] of parts) {
      car.spawnDebris(part, state, 1);
      const piece = car.pieces.at(-1).obj;
      const n = { fileTyre: 0, codeTyre: 0, file: 0, far: 0, hidden: 0 };
      piece.traverseVisible((o) => {
        if (!o.isMesh) return;
        if (!o.layers.test({ mask: 1 })) n.hidden++;
        if (o.userData.tyre === 'file') n.fileTyre++;
        else if (o.userData.tyre === 'code') n.codeTyre++;
        if (o.userData.asset) n.file++;
        if (o.userData.level > 0 || o.name === 'body') n.far++;
      });
      const wheel = id.startsWith('wheel');
      const ok = n.file > 0 && n.far === 0 && n.hidden === 0 && n.codeTyre === 0 && (!wheel || n.fileTyre > 0)
        && car.merged === merged && (car.lodLevel ?? 0) === level;
      out.push({ level, part: id, ...n, ok });
    }
    car.clearDebris();
  }
  if (car.lodMeshes) car.setLodLevel(0, true);
  return out;
}

/**
 * Spread the car's parts out by `k` m, to show them apart: each part on the car's body from its
 * middle, and each part another one carries (a wing's halves, flaps and endplates, the floor's
 * edges and diffuser) by half that, away from the middle of its parent's own meshes.
 */
function explode(car, k) {
  car.setMergedBody?.(false); // (the model file's merged body: each part with its own meshes)
  car.parts.powerUnit.visible = true; // (hidden under the engine cover on the car)
  car.group.updateMatrixWorld(true);
  // the middle of a part's own visible meshes (not those of the parts it carries)
  const middle = (p) => {
    const box = new THREE.Box3();
    const walk = (o) => {
      for (const c of o.children) {
        if (c.userData.part || !c.visible) continue;
        if (c.isMesh) box.expandByObject(c);
        walk(c);
      }
    };
    walk(p.children[0]);
    return box.isEmpty() ? null : box.getCenter(new THREE.Vector3());
  };
  const away = new Map();
  for (const p of Object.values(car.parts)) {
    const parent = p.userData.parent && car.parts[p.userData.parent];
    const a = parent && middle(p), b = parent && middle(parent);
    if (a && b && a.distanceToSquared(b) > 1e-4) away.set(p, a.sub(b).normalize());
  }
  const at = new THREE.Vector3(), dir = new THREE.Vector3();
  for (const p of Object.values(car.parts)) {
    if (p.userData.parent) {
      if (away.has(p)) p.position.addScaledVector(away.get(p), k / 2);
      continue;
    }
    at.copy(p.position);
    dir.set(at.x, Math.max(0, at.y - 0.3) * 0.6, at.z * 0.35);
    if (dir.lengthSq() < 1e-4) continue;
    p.position.addScaledVector(dir.normalize(), k);
  }
}

/** Meshes the main camera draws (layer 0 or the mirror layer, visible) and their triangles. */
function carStats(root) {
  let meshes = 0, triangles = 0, shadowMeshes = 0, shadowTriangles = 0;
  const list = [];
  const visit = (o, shown) => {
    if (!o.visible) return;
    if (o.isMesh) {
      const g = o.geometry;
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      if (o.layers.isEnabled(0) || o.layers.isEnabled(MIRROR_LAYER)) {
        meshes++;
        triangles += tris;
        let p = o;
        while (p && !p.userData.part) p = p.parent;
        list.push(`${p?.userData.part ?? 'car'}:${tris}`);
      }
      if (o.castShadow) { shadowMeshes++; shadowTriangles += tris; }
    }
    for (const c of o.children) visit(c, shown);
  };
  visit(root, true);
  return { meshes, triangles, shadowMeshes, shadowTriangles, list: q.has('list') ? list.join(' ') : undefined };
}

main().catch((e) => {
  document.getElementById('info').textContent = 'ERROR ' + (e.stack ?? e);
  window.__studio = { ready: true, error: String(e.stack ?? e) };
});
