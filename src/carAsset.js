// The car body from a model file (issue #364, stage 1): public/models/car-2026.glb, built by
// tools/car-asset/build.mjs from "F1 2025 McLaren MCL39" by shunqi (CC BY 4.0; the credit is in
// the README, the settings' Controls tab and the file's own metadata).
//
// The default since stage 5; ?car=code keeps the code-built car (nothing here runs then). Every
// Car (car.js) asks for the file when it's built; until the file has loaded, and for good if it
// fails to, the car keeps its code-built body. Once loaded, each car's code-built meshes are swapped for the
// file's, part by part: the file's nodes are named after car.parts ids (src/carParts.js) and
// each goes inside that part's group, so the pivots, the damage poses, the debris, the active
// aero and the wheel spin and steer all stay the code's. Body nodes keep their vertices in the
// car frame, which the liveries and sponsor decals paint by (positionLocal); wheel nodes have
// their origin on the hub.
//
// Since stage 3 the wings and the floor come in their parts too (the front wing's centre,
// halves, flaps and endplates; the rear wing's swan neck, main plane, flaps and endplates; the
// floor, its edges and the diffuser), so each comes away on its own in a crash and the active
// aero opens the file's flaps. Where a file node still stands in for another part (the nose for
// its cameras, the cockpit for the T-cam), that part's code meshes are hidden too.
//
// Since stage 4 the wheels are the file's too: its tyres (their markings recoloured to the
// compound fitted, tyrePaint) and rims, with no covers on the front ones (2026 has none on the
// front axle) but spokes the build adds. An AI car keeps its coarse code tyres for its far levels
// of detail, and the front wheels their code brake drums, which show between the spokes. Parts
// the file has nothing for (radiators, power unit, uprights, rain light) keep their code-built
// meshes.
//
// Since stage 6 (performance): AI cars draw the file's far levels of detail (car-2026-lod1.glb and
// -lod2.glb, the same nodes simplified by the build) from 60 m and 150 m (car.js setLod), the tyres
// included, so the coarse code tyres are gone. The bodywork that doesn't move on its own is drawn
// merged per material at each level while the car is undamaged (car.setMergedBody), ~12 meshes for
// ~40; each part keeps its own meshes for when it's hit, so it bends and comes off as before. A
// level's meshes are swapped into the scene rather than hidden, as every object in it costs each
// frame, and the code meshes the file replaces are taken out of the car.
import * as THREE from 'three/webgpu';
import { positionLocal, normalLocal, smoothstep, abs, sign, mix, max, step, vec2, texture, uniform } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyDecals } from './decals.js';
import { withAroundFromNormal, withRaceNumber } from './teams/livery.js';
import { liveryMaterial, tint, CARBON_FINISH, carbonColor } from './materials.js';

const query = () => new URLSearchParams(typeof location === 'undefined' ? '' : location.search);

/**
 * The model-file body: on, unless ?car=code (the code-built car). Off where there's no page to
 * load it in (the Node scripts: their cars have no bodies to show).
 */
export const carAssetWanted = () => typeof document !== 'undefined' && query().get('car') !== 'code';

const BASE = (typeof import.meta.env !== 'undefined' && import.meta.env.BASE_URL) || '/';
/** The file; ?carurl= points at another (a dev check: a missing one shows the fallback). */
const assetUrl = () => query().get('carurl') ?? `${BASE}models/car-2026.glb`;
// Its far levels of detail (built beside it, the same nodes simplified), for AI cars 60 m and
// 150 m away (car.js LOD_NEAR, LOD_MID); none with ?carurl= or ?carlods=0 (the near file at every distance)
const lodUrls = () => (query().has('carurl') || query().get('carlods') === '0' ? [] : [1, 2].map((i) => `${BASE}models/car-2026-lod${i}.glb`));

// The file's nodes that aren't parts themselves, and the part they ride on
const HOME = { cockpit: 'survivalCell', headrest: 'survivalCell' };
// The parts whose code-built meshes a file node stands in for (besides its own id)
const COVERS = {
  nose: ['noseCams'],
  cockpit: ['tcam'],
};
// The flaps the active aero swings (car.setActiveAero turns their parts about x). The code puts
// each pivot on its own flap's leading edge; the file's flaps sit elsewhere, so the pivot moves
// to the file's first flap's leading edge, at the code pivot's span station.
export const HINGED = ['frontFlapL', 'frontFlapR', 'rearFlap'];
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
// The mirror glass in the file's housings (measured off its mirrorL node; the right one mirrors
// it): the left glass's centre, size, and the toe of the housing's back face (outer end aft)
const GLASS = { x: 0.58, y: 0.732, z: 0.616, w: 0.18, h: 0.048, toe: 0.235 };

let asset = null; // { scene } once loaded
let loading = null; // the load's promise (resolves to the asset or null)
const waiting = new Set(); // cars built before the file was in

/**
 * Start loading the file (once). Resolves to the asset, or null if it failed: the cars then
 * keep their code-built bodies.
 */
export function loadCarAsset() {
  loading ??= (async () => {
    const url = assetUrl();
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      // decode the textures through <img> rather than fetch() + createImageBitmap: the Pages
      // build's Content Security Policy lets images (img-src) but not fetch (connect-src) read
      // the blob: URLs the loader makes of the file's embedded images
      loader.register((parser) => {
        parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
        return { name: 'vgp_imageTextures' };
      });
      const [main, ...far] = await Promise.allSettled([url, ...lodUrls()].map((u) => loader.loadAsync(u)));
      if (main.status === 'rejected') throw main.reason;
      asset = prepare(main.value.scene);
      asset.levels = [asset.scene];
      for (const [i, l] of far.entries()) {
        if (l.status === 'rejected') {
          console.warn(`car model level ${i + 1} didn't load: the cars draw the levels before it further out`, l.reason);
          break;
        }
        asset.levels.push(prepareLevel(l.value.scene, asset.scene));
      }
    } catch (e) {
      console.warn(`car model ${url} didn't load: the cars keep their code-built bodies`, e);
      asset = null;
    }
    for (const car of waiting) if (asset) skin(car, asset);
    waiting.clear();
    return asset;
  })();
  return loading;
}

/**
 * Wait for the file, at most `ms` (the loading screen gives it a moment so a race starts on
 * the new body; a slower load is applied when it comes in).
 */
export function carAssetSettled(ms = 3000) {
  if (!carAssetWanted()) return Promise.resolve(null);
  return Promise.race([loadCarAsset(), new Promise((r) => setTimeout(() => r(null), ms))]);
}

/** Car calls this when it's built: skins it now if the file is in, else once it is. */
export function useCarAsset(car) {
  if (!carAssetWanted()) return;
  if (asset) skin(car, asset);
  else {
    waiting.add(car);
    loadCarAsset();
  }
}

/** A disposed car stops waiting for the file. */
export function forgetCarAsset(car) {
  waiting.delete(car);
}

/**
 * Once per file: undo gltfpack's position quantization (it puts a dequantizing transform on a
 * child of each named node) so each mesh's own positions are metres in the car frame again, as
 * the livery paint and the decals need; mark what every car shares. A node with more than one
 * material loads as a group of meshes with the transform on the group, so each mesh takes the
 * whole transform from its named node down, and the groups between are reset.
 */
function prepare(scene) {
  scene.updateMatrixWorld(true);
  const m = new THREE.Matrix4();
  const groups = [];
  for (const top of scene.children) {
    const inv = top.matrixWorld.clone().invert();
    top.traverse((o) => {
      if (o === top) return;
      if (o.isMesh) o.userData.fromTop = inv.clone().multiply(o.matrixWorld); // mesh -> named node
      else groups.push(o);
    });
  }
  for (const g of groups) {
    g.position.set(0, 0, 0);
    g.quaternion.identity();
    g.scale.set(1, 1, 1);
    g.updateMatrix();
  }
  scene.traverse((o) => {
    if (!o.isMesh) return;
    // the file's vertex data is quantized (KHR_mesh_quantization: integer positions, normals
    // and uvs): all of it to plain floats, which the WebGPU backend's pipelines expect
    const g = o.geometry;
    for (const [name, a] of Object.entries(g.attributes)) {
      if (a.array instanceof Float32Array && !a.normalized && !a.isInterleavedBufferAttribute) continue;
      const f = new THREE.Float32BufferAttribute(a.count * a.itemSize, a.itemSize);
      const get = [a.getX, a.getY, a.getZ, a.getW];
      for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f.array[i * a.itemSize + c] = get[c].call(a, i);
      g.setAttribute(name, f);
    }
    o.matrix.copy(o.userData.fromTop ?? o.matrix);
    delete o.userData.fromTop;
    if (!o.matrix.equals(m.identity())) {
      const pos = o.geometry.attributes.position;
      const f = new THREE.Float32BufferAttribute(pos.count * 3, 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrix);
        f.setXYZ(i, v.x, v.y, v.z);
      }
      o.geometry.setAttribute('position', f);
      o.geometry.computeBoundingSphere();
      o.geometry.computeBoundingBox();
      o.position.set(0, 0, 0);
      o.quaternion.identity();
      o.scale.set(1, 1, 1);
      o.updateMatrix();
    }
    o.userData.asset = true; // its geometry is shared by every car (car.dispose leaves it)
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) mat.userData.assetShared = true;
  });
  // each named node's meshes straight under it (their transforms are all identity now): the groups
  // between go, as every object on a car costs each frame, drawn or not; and the meshes never
  // move within their node, so their matrices needn't be recomposed each frame
  for (const top of scene.children) {
    const meshes = [];
    top.traverse((o) => o.isMesh && meshes.push(o));
    top.clear();
    for (const o of meshes) {
      o.matrixAutoUpdate = false;
      top.add(o);
    }
  }
  return { scene, rainTip: rainTip(scene) };
}

/**
 * A far level's file, prepared as the near one, with the near file's materials (the same names):
 * the same textures and shaders, and the same paint (painter goes by the source material).
 */
function prepareLevel(scene, near) {
  prepare(scene);
  const byName = new Map();
  near.traverse((o) => o.isMesh && byName.set(o.material.name, o.material));
  scene.traverse((o) => {
    if (o.isMesh) o.material = byName.get(o.material.name) ?? o.material;
  });
  return scene;
}

/** Where the model's crash structure ends: the centre of its rear-most 3 cm on the centre line. */
function rainTip(scene) {
  // (the crash structure is in the diffuser node; the floor's in files from before stage 3)
  const floor = scene.getObjectByName('diffuser') ?? scene.getObjectByName('floor');
  if (!floor) return null;
  const v = new THREE.Vector3();
  const pts = [];
  floor.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) if (Math.abs(v.fromBufferAttribute(pos, i).x) < 0.07) pts.push(v.clone());
  });
  if (!pts.length) return null;
  const zMin = Math.min(...pts.map((p) => p.z));
  const tip = pts.filter((p) => p.z < zMin + 0.03);
  const ys = tip.map((p) => p.y);
  return new THREE.Vector3(0, (Math.min(...ys) + Math.max(...ys)) / 2, zMin);
}

/** Swap `car`'s code-built meshes for the file's, painted in its team's livery. */
function skin(car, { scene, rainTip, levels }) {
  if (car.assetSkinned) return;
  car.assetSkinned = true;
  const paint = painter(car, scene);
  // the far levels: an AI car's (the player's car is always near the camera)
  const far = car.lodMeshes ? levels.slice(1) : [];
  // the code's meshes that stay: the helmet, the mirror glass, the brake drums inside the front
  // wheels (2026: no covers on the front rims, so the drum shows between the spokes), and an AI
  // car's coarse far tyres if the file's far levels didn't load
  const codeTyres = car.tyreMeshes.slice();
  for (const t of codeTyres) t.userData.tyre = 'code';
  const keep = new Set([...(car.helmet ?? []), ...car.mirrors.map((m) => m.glass), ...car.wheels.filter((w) => w.front).map((w) => w.drum),
    ...(far.length ? [] : codeTyres.filter((t) => t.userData.lodFrom))]);
  // a part's own code-built meshes (not those of the parts it carries) go: out of the scene, not
  // just hidden, since every object in it costs each frame (its matrix, and a visit in each pass's
  // scene walk) drawn or not; with 22 cars that was ~1600 hidden meshes
  const gone = new Set();
  const hide = (o) => {
    for (const c of o.children) {
      if (c.userData.part) continue;
      if (c.isMesh && !keep.has(c) && !c.userData.asset) gone.add(c);
      hide(c);
    }
  };
  // node `src`'s meshes (of level `level`), painted for this car: copies sharing the file's geometry
  const meshesOf = (src, level) => {
    const out = [];
    const livery = src.userData.livery ?? null;
    src.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.clone();
      m.name = src.name;
      if (/_tire$/.test(o.material.name ?? '')) {
        // the file's tyre, its markings in the compound's colour (car.setCompound); with no far
        // levels, an AI car draws it up close only and its coarse code tyre beyond
        m.material = tyrePaint(car, o.material);
        m.userData.tyre = 'file';
        if (!far.length) m.userData.lod = 0;
        car.tyreMeshes.push(m);
        if (car.ai && car.compound) m.userData.tyreColor = new THREE.Color(car.compound.hex);
      } else m.material = paint(livery, o.material, src.name);
      m.userData.level = level;
      out.push(m);
    });
    return out;
  };
  const added = [], swaps = [], statics = [], lastExtras = [];
  for (const src of scene.children) {
    const name = src.name;
    const corner = name.startsWith('wheel') ? CORNERS.indexOf(name.slice(5)) : -1;
    const id = HOME[name] ?? name;
    let holder;
    if (corner >= 0) {
      // the wheel: into the spinning group of that corner, whose origin is the hub (as the node's)
      hide(car.parts[name]);
      holder = car.wheels[corner].spin;
    } else {
      const part = car.parts[id];
      if (!part) {
        console.warn(`car model: no part ${id} for node ${name}`);
        continue;
      }
      for (const covered of [...(HOME[name] ? [] : [id]), ...(COVERS[name] ?? [])]) {
        const p = car.parts[covered];
        if (p) hide(p.children[0] ?? p);
      }
      holder = part.children[0]; // the part's inner group: car-frame coordinates
    }
    // each level's meshes, straight in the holder (no group for the node: every object costs)
    // (the far levels without the bits too small to see from 60 m: a flap's brackets)
    const lv = [meshesOf(src, 0), ...far.map((f, i) => meshesOf(f.children.find((c) => c.name === name) ?? new THREE.Group(), i + 1).filter((o) => radius(o) >= 0.05))];
    holder.add(...lv[0]);
    if (HINGED.includes(id)) rehinge(car.parts[id], name, lv[0]);
    // what moves on its own (the wheels, the suspension, the active aero's flaps) swaps its levels
    // in place; the rest of the bodywork merges, but each part keeps its meshes for when it's hit.
    // At the last level (150 m and more away, where a flap opening or a wheel turning is a pixel
    // or less) the suspension and the flaps merge into the body too, and each wheel is one mesh.
    const last = far.length >= 2 ? lv.length - 1 : -1;
    if (corner >= 0) {
      if (last > 0) lv[last] = oneWheel(car, name, lv[last]);
      if (far.length) swaps.push({ holder, levels: lv });
    } else if (HINGED.includes(id) || id.startsWith('suspension')) {
      if (far.length) swaps.push({ holder, levels: lv, ...(last > 0 && { whenMerged: [...lv.slice(0, last), NONE] }) });
      if (last > 0) lastExtras.push(...lv[last]);
    } else statics.push({ holder, levels: lv });
    added.push(...lv.flat());
  }
  // the code's mirror glass and its camera, moved into the file's housings
  car.mirrors.forEach((m, i) => {
    const s = i === 0 ? 1 : -1;
    m.glass.position.set(s * GLASS.x, GLASS.y, GLASS.z);
    m.glass.rotation.set(0, Math.PI + s * GLASS.toe, 0);
    m.glass.geometry.computeBoundingBox();
    const size = m.glass.geometry.boundingBox.getSize(new THREE.Vector3());
    m.glass.scale.set(GLASS.w / size.x, GLASS.h / size.y, 1);
    if (m.camera) {
      m.camera.position.set(s * GLASS.x, GLASS.y, GLASS.z - 0.01);
      m.camera.aspect = GLASS.w / GLASS.h;
      m.camera.updateProjectionMatrix();
    }
  });
  // the code-built rain light sat on the old crash structure, behind this one: move it onto the tip
  const rain = car.parts.rainLight;
  const lamp = rain?.children[0]?.children.find((c) => c.isMesh);
  if (rainTip && lamp) {
    if (!lamp.geometry.boundingBox) lamp.geometry.computeBoundingBox();
    const at = lamp.geometry.boundingBox.getCenter(new THREE.Vector3());
    rain.position.add(rainTip.clone().setZ(rainTip.z + 0.004).sub(at));
  }
  car.retireMeshes(gone);
  const body = mergedBody(car, statics, far.length + 1, swaps, lastExtras);
  for (const s of [...swaps, ...(body ? [body] : [])]) for (const l of s.levels) for (const o of l) o.userData.swapped = true;
  car.setAssetLods(swaps, body);
  car.adoptAssetMeshes([...added.filter((o) => o.userData.swapped || o.userData.level === 0), ...(body?.levels.flat() ?? [])]);
}

const merges = new Map(); // `${level} ${geometry ids}` -> the merged geometry (shared by every car)
const NONE = [];

/** A mesh's bounding radius (m). */
function radius(o) {
  if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
  return o.geometry.boundingSphere.radius;
}

const wheels = new Map(); // wheel node name -> its one-mesh geometry at the last level (shared)

/**
 * A wheel's meshes (its last level) as one, in its tyre's material: the rim, its cover and spokes
 * take the uv of a plain bit of the tyre (the middle of its tread), so they're dark rubber
 * grey from where it's drawn (150 m and more), and the wheel costs one draw call, not three.
 */
function oneWheel(car, name, meshes) {
  const tyre = meshes.find((o) => o.userData.tyre === 'file');
  if (!tyre) return meshes;
  if (!wheels.has(name)) {
    // (the tread's middle: the vertex furthest from the hub nearest the wheel's centre plane)
    const pos = tyre.geometry.attributes.position, v = new THREE.Vector3();
    let best = 0, score = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const k = Math.hypot(v.y, v.z) - 4 * Math.abs(v.x);
      if (k > score) [best, score] = [i, k];
    }
    const plain = new THREE.Vector2().fromBufferAttribute(tyre.geometry.attributes.uv, best);
    const geos = meshes.map((o) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', o.geometry.attributes.position);
      g.setAttribute('normal', o.geometry.attributes.normal);
      let uv = o.geometry.attributes.uv;
      if (o !== tyre) {
        uv = new THREE.Float32BufferAttribute(o.geometry.attributes.position.count * 2, 2);
        for (let i = 0; i < uv.count; i++) uv.setXY(i, plain.x, plain.y);
      }
      g.setAttribute('uv', uv);
      g.setIndex(o.geometry.index);
      return g;
    });
    wheels.set(name, mergeGeometries(geos));
  }
  const m = new THREE.Mesh(wheels.get(name), tyre.material);
  m.name = name;
  m.matrixAutoUpdate = false;
  m.userData = { ...tyre.userData, asset: true, level: tyre.userData.level };
  car.tyreMeshes.push(m);
  return [m];
}

/**
 * The static bodywork's meshes (statics: [{ holder, levels }], each holder a part's inner group)
 * merged per material at each level, in a group for car.body: ~12 meshes for ~40, and one object
 * per material rather than one per node and material. A part not in car.body's frame as built
 * isn't merged (it swaps its levels as a moving part does, into `swaps`). Null if nothing merges.
 */
function mergedBody(car, statics, nLevels, swaps, lastExtras) {
  car.group.updateMatrixWorld(true);
  const toBody = car.body.matrixWorld.clone().invert();
  const rel = new THREE.Matrix4(), I = new THREE.Matrix4();
  const merge = [];
  for (const s of statics) {
    rel.multiplyMatrices(toBody, s.holder.matrixWorld);
    if (rel.elements.every((e, i) => Math.abs(e - I.elements[i]) < 1e-6)) merge.push(s);
    else {
      console.warn(`car model: ${s.levels[0][0]?.name} isn't in the car frame as built; not merged`);
      swaps.push(s);
    }
  }
  if (!merge.length) return null;
  // each merged part's own meshes: swapped in at its level while the merged body is off
  for (const s of merge) swaps.push({ ...s, whenMerged: s.levels.map(() => NONE) });
  const levels = [];
  for (let level = 0; level < nLevels; level++) {
    const byMat = new Map(); // material and attribute set -> meshes
    const extras = nLevels > 2 && level === nLevels - 1 ? lastExtras : NONE;
    for (const s of [...merge, { levels: { [level]: extras } }]) {
      for (const o of s.levels[level]) {
        const key = `${o.material.uuid} ${Object.keys(o.geometry.attributes).sort().join()} ${!!o.geometry.index}`;
        if (!byMat.has(key)) byMat.set(key, []);
        byMat.get(key).push(o);
      }
    }
    levels.push([...byMat.values()].map((list) => {
      const key = `${level} ${list.map((o) => o.geometry.uuid).sort().join()}`;
      if (!merges.has(key)) merges.set(key, list.length > 1 ? mergeGeometries(list.map((o) => o.geometry)) : list[0].geometry);
      const m = new THREE.Mesh(merges.get(key), list[0].material);
      m.name = 'body';
      m.matrixAutoUpdate = false;
      m.userData = { asset: true, level, merged: list.map((o) => o.name) };
      return m;
    }).filter((m) => level < 2 || radius(m) >= 0.4)); // (from 150 m only the bigger shapes, as the code car)
  }
  const holder = new THREE.Group();
  holder.name = 'assetBody';
  holder.matrixAutoUpdate = false;
  holder.add(...levels[0]);
  return { holder, levels };
}

// The file's tyre materials with their compound markings recoloured: one per car (the player's:
// car.setCompound sets its colour), or one per source material for every AI car (each tyre mesh
// carries its colour, userData.tyreColor, as the code's AI tyres do)
const sharedTyres = new Map();
const SOFT = 0xd8261c; // the code's default compound colour (materials.js tyreMaterial)

/**
 * The file's tyre (its texture's markings are the soft compound's pure red) with the red in the
 * compound's colour: how red a texel is (red over the other channels, 0.84 for the full red in
 * linear) blends it towards the compound.
 */
function tyrePaint(car, src) {
  const make = (perObject) => {
    const m = new THREE.MeshStandardNodeMaterial();
    m.name = src.name;
    const c = uniform(new THREE.Color(car.compound?.hex ?? SOFT));
    if (perObject) c.onObjectUpdate(({ object }) => object.userData.tyreColor ?? c.value);
    const t = texture(src.map);
    const red = t.r.sub(max(t.g, t.b)).div(0.84).clamp(0, 1);
    m.colorNode = mix(t.rgb, c, red);
    m.roughnessMap = src.roughnessMap;
    m.metalnessMap = src.metalnessMap;
    m.roughness = src.roughness;
    m.metalness = src.metalness;
    m.userData.compound = c;
    m.userData.assetShared = perObject;
    return m;
  };
  if (!car.ai) {
    const m = make(false);
    car.tyreMats.push(m);
    return m;
  }
  if (!sharedTyres.has(src.name)) sharedTyres.set(src.name, make(true));
  return sharedTyres.get(src.name);
}

const hinges = new Map(); // `${node name} ${x}` -> the leading edge there (shared by every car)

/**
 * Move a flap part's pivot (see HINGED) to the leading edge of the file's flap at the code
 * pivot's span station: its foremost point within 2 cm of that x. The part keeps its pose.
 */
function rehinge(part, name, meshes) {
  const x = part.position.x; // (a part's position is in its parent's car-frame inner group)
  const key = `${name} ${x}`;
  if (!hinges.has(key)) {
    const v = new THREE.Vector3();
    let best = null;
    meshes.forEach((o) => {
      const pos = o.geometry.attributes.position; // car frame (prepare)
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (Math.abs(v.x - x) < 0.02 && (!best || v.z > best.z)) best = v.clone();
      }
    });
    hinges.set(key, best && new THREE.Vector3(x, best.y, best.z));
  }
  const hinge = hinges.get(key);
  if (!hinge) return;
  const inner = part.children[0];
  // pivot P, inner offset -old: a point v sits at P + R (v - old); keep that with the new hinge
  const shift = hinge.clone().add(inner.position); // hinge - old, in the part's frame
  // its debris box (car.setDebrisBoxes: the centre in the part's frame) stays where it was: the
  // frame moves by shift (a fresh object: the box may be shared with a copy of the part)
  const d = part.userData.debris;
  if (d) part.userData.debris = { ...d, c: [d.c[0] - shift.x, d.c[1] - shift.y, d.c[2] - shift.z] };
  part.position.add(shift.applyQuaternion(part.quaternion));
  inner.position.copy(hinge).negate();
}

/**
 * The car's materials for the file's meshes: its team's livery on the painted ones (by each
 * node's `livery` extra and the source material's name), the file's own on the rest.
 */
/**
 * Bare carbon on the file's meshes: their painted parts carry no uvs (nothing textures them),
 * so the weave is projected in the car frame along the surface's main axis, ~5.5 mm a tow.
 */
function carbon() {
  const p = positionLocal.mul(180);
  const n = abs(normalLocal);
  const side = step(max(n.y, n.z), n.x); // facing sideways: the weave in the z-y plane
  const top = step(n.z, n.y).mul(side.oneMinus()); // facing up or down: z-x
  return carbonColor(mix(mix(vec2(p.x, p.y), vec2(p.z, p.x), top), vec2(p.z, p.y), side));
}

// The wings' sponsor decals are placed on the code-built car's parts, and the file's wings sit a
// little elsewhere (its rear wing well ahead of the code one, its front endplates shorter and
// higher). Each decal on one of these parts goes to the same place within the file node's bounds
// as it had within the code part's, shrunk as much as the file's part is smaller; x (across the
// car) stays, the spans being the same. The decal parts (teams' sponsors) and the nodes of each
// (a side decal is placed by the left one: it goes on both):
const DECAL_NODES = {
  frontEndplate: ['frontEndplateL'], frontMain: ['frontWing', 'frontWingL', 'frontWingR'], frontFlaps: ['frontFlapL', 'frontFlapR'],
  rearMain: ['rearWing'], rearFlap: ['rearFlap'], rearEndplate: ['rearEndplateL'],
};
// the axes of a decal's `at` by its facing, as decals.js projects it
const AT_AXES = { side: ['z', 'y'], rear: ['x', 'y'], top: ['x', 'z'] };

/** The bounds of a group's own meshes' vertices (not those of the parts it carries), or null. */
function ownBounds(group) {
  const box = new THREE.Box3();
  const walk = (o) => {
    for (const c of o.children) {
      if (c.userData.part) continue;
      if (c.isMesh) {
        c.geometry.boundingBox ?? c.geometry.computeBoundingBox();
        box.union(c.geometry.boundingBox);
      }
      walk(c);
    }
  };
  if (group) walk(group);
  return box.isEmpty() ? null : box;
}

/** Each wing decal of `car`'s team moved onto the file's part (see DECAL_NODES). */
function placeDecals(car, scene) {
  return (car.team.sponsors ?? []).map((d) => {
    const ids = DECAL_NODES[d.part];
    if (!ids) return d;
    const bounds = (groups) => groups.reduce((b, g) => { const o = ownBounds(g); return o ? (b ? b.union(o) : o) : b; }, null);
    const code = bounds(ids.map((id) => car.parts[id]).filter(Boolean));
    const file = bounds(ids.map((id) => ({ children: [scene.getObjectByName(id)].filter(Boolean) })));
    if (!code || !file) return d;
    const at = d.at.slice();
    let k = 1;
    AT_AXES[d.facing ?? 'side'].forEach((ax, i) => {
      if (ax === 'x') return;
      const c0 = code.min[ax], c1 = code.max[ax], f0 = file.min[ax], f1 = file.max[ax];
      at[i] = f0 + ((at[i] - c0) / (c1 - c0)) * (f1 - f0);
      k = Math.min(k, (f1 - f0) / (c1 - c0));
    });
    return { ...d, at, size: d.size.map((s) => s * k), on: { id: ids.join(' '), box: file } };
  });
}

/**
 * How much of each moved wing decal (placeDecals) lies within its file part's bounds, in the
 * plane it's projected in (1: all of it): the studio's &decalcheck=1.
 */
export function decalCover(d) {
  const axes = AT_AXES[d.facing ?? 'side'], { box } = d.on;
  let cover = 1;
  axes.forEach((ax, i) => {
    const c = d.at[i], h = d.size[i] / 2;
    cover *= Math.max(0, Math.min(c + h, box.max[ax]) - Math.max(c - h, box.min[ax])) / (2 * h);
  });
  return cover;
}

function painter(car, scene) {
  const team = car.team, W = team.wings, kit = car.liveryKit;
  const cache = new Map();
  const once = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const sponsors = (car.assetDecals = placeDecals(car, scene));
  // paint with the decals of several of the code-built car's parts (a file mesh can span
  // what are separate parts there)
  const decorated = (base, partsOf, finish = team.finish) => {
    const decals = sponsors.filter((s) => partsOf.includes(s.part));
    if (!decals.length) return liveryMaterial(base, finish);
    const { node, textures } = applyDecals(base, decals);
    car.textures.push(...textures);
    return liveryMaterial(node, finish);
  };
  const solid = (hex, partsOf = []) => (hex == null ? decorated(carbon(), partsOf, CARBON_FINISH) : decorated(tint(hex), partsOf));
  // the car's solid paint; its bare carbon (null) with the projected weave
  const plain = (hex) => (hex == null ? once('carbon', () => liveryMaterial(carbon(), CARBON_FINISH)) : kit.paint(hex));

  // The painted shell is one material: which livery part paints a point goes by where it is
  // (soft masks in the car frame), not by which node it's in, so there's no stair-stepped seam
  // where the mesh was cut into parts along its triangles.
  const bodywork = () => {
    const p = positionLocal;
    const nodes = withAroundFromNormal(() => withRaceNumber(kit.raceNumber,
      () => ({ mono: team.body('monocoque'), side: team.body('sidepod'), engine: team.body('engine') })));
    const band = (x, a, b, s) => smoothstep(a - s, a + s, x).mul(smoothstep(b + s, b - s, x));
    const sidepod = smoothstep(0.25, 0.29, abs(p.x)).mul(band(p.z, -1.2, 0.55, 0.03)).mul(band(p.y, 0.115, 0.62, 0.02));
    const engine = smoothstep(-0.13, -0.17, p.z).mul(sidepod.oneMinus());
    const floor = smoothstep(0.125, 0.105, p.y).max(smoothstep(-1.58, -1.62, p.z).mul(smoothstep(0.31, 0.29, p.y)));
    let c = mix(nodes.mono, nodes.side, sidepod);
    c = mix(c, nodes.engine, engine);
    c = mix(c, carbon(), floor);
    // the cockpit's inner walls (facing the centre line, inside the opening): bare carbon, as on
    // the real car; the monocoque's paint and decals would show through from the outside
    // and its tub floor below the rim
    const wall = smoothstep(0.05, -0.15, normalLocal.x.mul(sign(p.x))).max(smoothstep(0.64, 0.6, p.y));
    const inside = band(p.z, 0.0, 0.85, 0.03).mul(smoothstep(0.46, 0.5, p.y)).mul(smoothstep(0.34, 0.3, abs(p.x))).mul(wall);
    c = mix(c, carbon(), inside);
    const decals = (team.sponsors ?? []).filter((s) => ['monocoque', 'sidepod', 'engine'].includes(s.part));
    if (decals.length) {
      const { node, textures } = applyDecals(c, decals);
      car.textures.push(...textures);
      c = mix(node, carbon(), inside);
    }
    return liveryMaterial(c, team.finish);
  };

  // a wheel's paint (a solid colour, or the file's texture `src` for null) with the team's ring
  // (colors.wheelRing, as the code-built car's covers have) from r0 to r1 m round the hub, on
  // the outward faces (a wheel node's origin is its hub, x across)
  const wheelPaint = (hex, r0, r1, src = null) => {
    const ring = team.colors.wheelRing;
    if (ring == null) return hex == null ? src : plain(hex);
    const p = positionLocal, r = vec2(p.y, p.z).length();
    const mask = smoothstep(r0 - 0.002, r0 + 0.002, r).mul(smoothstep(r1 + 0.002, r1 - 0.002, r))
      .mul(smoothstep(0.5, 0.75, normalLocal.x.mul(sign(p.x))));
    const base = hex == null ? texture(src.map).rgb : tint(hex);
    const m = liveryMaterial(mix(base, tint(ring), mask), hex == null ? { roughness: 0.4, metalness: 0.5, clearcoat: 0.3 } : team.finish);
    return m;
  };

  return (livery, src, node) => {
    const name = src.name ?? '';
    switch (livery) {
      case 'monocoque': case 'sidepod': case 'engine': case 'floor':
        return once('bodywork', bodywork);
      case 'halo': return once('halo', () => plain(team.colors.halo));
      case 'mirror': return car.mirrorPaint;
      case 'headrest': return once('headrest', () => plain(0x17181a));
      case 'frontWing':
        // by part, as the code-built car paints them: the main plane, the flaps and the endplates,
        // each with the small brackets on it (the file's own flap material is only those)
        if (node.startsWith('frontEndplate')) return once('frontEndplate', () => solid(W.frontEndplate, ['frontEndplate']));
        if (node.startsWith('frontFlap')) return once('frontFlaps', () => solid(W.frontFlaps, ['frontFlaps']));
        return once('frontMain', () => solid(W.frontMain, ['frontMain']));
      case 'rearWing':
        if (!name.includes('rear_wing')) return src;
        // the swan neck in the main plane's colour, without the wing's sponsor decals
        if (node === 'rearWingMount') return once('rearMount', () => solid(W.rearMain));
        if (node.startsWith('rearEndplate')) return once('rearEndplate', () => solid(W.rearEndplate, ['rearEndplate']));
        if (node === 'rearFlap') return once('rearFlap', () => solid(W.rearFlap, ['rearFlap']));
        return once('rearWing', () => solid(W.rearMain, ['rearMain']));
      default:
        if (name.includes('wheel_cover')) return once('cover', () => wheelPaint(team.colors.wheelCover ?? 0x111111, 0.17, 0.195));
        // the front rims (no covers in 2026): the team's ring round the lip's outer face
        if (name === 'wheel_rim' && node.startsWith('wheelF')) return once('rim', () => wheelPaint(null, 0.192, 0.215, src));
        return src;
    }
  };
}
