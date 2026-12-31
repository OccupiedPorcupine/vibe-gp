// Open-wheel race car built from hand-made geometry.
// Local frame: +Z forward, +Y up, +X is the car's left. Origin on the ground under the car's centre.
import * as THREE from 'three/webgpu';
import { roundedSection, tubeGeometry, sphereGeometry } from './geometry.js';
import { ringLoft, quadGeometry, roundedBox } from './carGeometry.js';
import {
  bodyDetail, CUTS, COCKPIT, FRONT_WING, REAR_WING, TYRE_WIDTH, monocoqueShell, monoAt, sidepod, engineCover, cockpit, halo,
  floorCentre, floorEdge, diffuser, frontElements, wingElement, spanStations, flapPivot, nosePylons, rearElements, rearMount,
  endplate, endplateTrim, powerUnit, gearbox, rainLight, endplateLight, cameras, tyre, wheelParts, brakeDuct, suspension,
} from './carBody.js';
import { MOBILE } from './quality.js';
import { applyDecals } from './decals.js';
import { withRaceNumber } from './teams/livery.js';
import { racerOf } from './drivers.js';
import { useCarAsset, forgetCarAsset, BLUR_REVS } from './carAsset.js';
import {
  liveryMaterial, paintMaterial, carbonMaterial, carbonColor, CARBON_FINISH, HALO_FINISH, tyreMaterial, rimMaterial, simpleMaterial, wheelCoverMaterial, tint, bloomBoost,
} from './materials.js';
import { color, texture, uv, vec2, vec3, smoothstep, uniform, positionGeometry, positionLocal, fract, mix, float } from 'three/tsl';
import { DAMAGE } from './damage.js';
import { ZONES } from './carZones.js';
import { ENDPLATE_OFF, FLOOR_EDGE_OFF } from './carComponents.js';
import { VOL, airGlow } from './beams.js';
import { SteeringWheel } from './wheel.js';
import { buildContactShadow } from './contactShadow.js';

/** Layer holding the mirror glass: the main camera must enable it, mirror cameras don't. */
export const MIRROR_LAYER = 1;
/**
 * Layer holding the AI cars' shadow stand-ins: only the sun's shadow camera enables it
 * (main.js), so they're drawn in the shadow pass and nowhere else (see buildShadowProxy).
 */
export const SHADOW_LAYER = 3;

// Mirror glass placement (car frame), size, camera optics and render-target resolution.
const MIRROR = {
  x: 0.47, y: 0.72, z: 0.62,
  w: 0.16, h: 0.06,
  fov: 15, // vertical; ~40 deg across
  yaw: 0.16, // toe-out of the view, radians
  pitch: -0.03,
  res: [512, 192],
};

export const CAR_DIMS = {
  wheelbase: 3.4,
  frontAxle: 1.75,
  rearAxle: -1.65,
  track: 0.7625, // half-track: wheel centre x offset (0.8 until #366: the rear tyres' outer faces sit at 0.95, the 2026 rules' 1.9 m overall width)
  frontRadius: 0.34,
  rearRadius: 0.36,
  frontWidth: 0.28, // the 2026 tyres (carBody.js TYRE_WIDTH): 25 mm narrower at the front (0.3 until #366)
  rearWidth: 0.375, // and 30 mm narrower at the rear (0.4 until #366)
};

/** Wheel layout in the car frame (x forward from the CoG, y to the left), in the order FL, FR, RL, RR. */
export const WHEELS = [
  { x: CAR_DIMS.frontAxle, y: CAR_DIMS.track, r: CAR_DIMS.frontRadius, w: CAR_DIMS.frontWidth, front: true },
  { x: CAR_DIMS.frontAxle, y: -CAR_DIMS.track, r: CAR_DIMS.frontRadius, w: CAR_DIMS.frontWidth, front: true },
  { x: CAR_DIMS.rearAxle, y: CAR_DIMS.track, r: CAR_DIMS.rearRadius, w: CAR_DIMS.rearWidth, front: false },
  { x: CAR_DIMS.rearAxle, y: -CAR_DIMS.track, r: CAR_DIMS.rearRadius, w: CAR_DIMS.rearWidth, front: false },
];

const MAX_DEBRIS = 24; // pieces of debris per car at most (the oldest go first)
const SMOKE = { count: 36, life: 1.6, at: [0, 0.5, -2.35] }; // engine smoke puffs (car frame emitter)

/**
 * The car's sculpted bodywork. A team overrides any top-level key with `shape` in its
 * team file (src/teams/<id>.js) to follow its real car's silhouette; the rest (floor,
 * wing elements, suspension, halo, wheels, mirrors) is common to every car.
 * All in the car body frame (+Z forward, +Y up, +X left), metres. Keep the cockpit
 * opening (y 0.70, x +-0.2, z -0.32..0.52) inside the chassis top, and the chassis
 * reaching the mirror stalks (x 0.3, y 0.64, z ~0.69).
 */
export const DEFAULT_SHAPE = {
  // nose + survival cell + gearbox cover: [z, width, height, centre y], front to back
  monocoque: [
    [2.92, 0.08, 0.05, 0.16],
    [2.8, 0.16, 0.08, 0.17],
    [2.55, 0.22, 0.12, 0.2],
    [2.2, 0.27, 0.17, 0.25],
    [1.8, 0.31, 0.24, 0.31],
    [1.4, 0.37, 0.33, 0.36],
    [1.0, 0.47, 0.44, 0.39],
    [0.6, 0.6, 0.52, 0.41],
    [0.2, 0.7, 0.58, 0.4],
    [-0.4, 0.72, 0.58, 0.4],
    [-0.9, 0.6, 0.52, 0.39],
    [-1.4, 0.44, 0.42, 0.36],
    [-1.9, 0.3, 0.3, 0.33],
    [-2.3, 0.2, 0.2, 0.31],
    [-2.5, 0.14, 0.13, 0.31],
  ],
  monocoquePower: 3.2, // superellipse exponent of the sections: 2 round .. 6 boxy
  monocoqueFlat: 0.1, // how flat the underside is (0..1)
  // left sidepod (mirrored for the right): [z, width, height, centre y, centre x, undercut]
  // undercut 0..1 pulls the lower half in towards the chassis
  sidepod: [
    [0.66, 0.2, 0.3, 0.5, 0.45, 0.0],
    [0.58, 0.34, 0.34, 0.5, 0.5, 0.3],
    [0.35, 0.38, 0.36, 0.48, 0.53, 0.5],
    [0.0, 0.38, 0.34, 0.45, 0.53, 0.55],
    [-0.4, 0.34, 0.28, 0.4, 0.5, 0.5],
    [-0.8, 0.26, 0.22, 0.33, 0.45, 0.4],
    [-1.15, 0.18, 0.16, 0.26, 0.4, 0.3],
    [-1.4, 0.1, 0.1, 0.21, 0.36, 0.2],
  ],
  sidepodPower: 3.4,
  // dark inlet mouth at the front of each sidepod: centre (x, y), size, z of its face
  sidepodInlet: { x: 0.45, y: 0.5, w: 0.16, h: 0.26, z: 0.672, power: 3.4 },
  // airbox + engine cover spine: [z, width, height, centre y]
  engineCover: [
    [-0.16, 0.2, 0.18, 0.95],
    [-0.28, 0.27, 0.3, 0.9],
    [-0.6, 0.3, 0.4, 0.81],
    [-1.0, 0.26, 0.42, 0.7],
    [-1.4, 0.2, 0.36, 0.6],
    [-1.8, 0.14, 0.28, 0.51],
    [-2.2, 0.1, 0.2, 0.43],
    [-2.45, 0.08, 0.13, 0.38],
  ],
  engineCoverPower: 2.6,
  // airbox mouth above the driver's head: centre y, size, z of its face
  airbox: { y: 0.965, w: 0.16, h: 0.14, z: -0.152, power: 2.2 },
  // shark fin plate outline in (z, y); null for no fin
  fin: [[-0.85, 0.93], [-1.6, 0.96], [-2.25, 0.93], [-2.33, 0.85], [-2.2, 0.5], [-1.8, 0.62], [-1.4, 0.76], [-1.0, 0.88]],
  // wing endplate outlines in (z, y)
  // (2026: a lower front endplate, its top falling away towards the front; a slim rear one,
  // square at the top, its lower front cut away)
  frontEndplate: [[2.99, 0.04], [2.36, 0.04], [2.33, 0.12], [2.33, 0.3], [2.36, 0.38], [2.43, 0.405], [2.52, 0.39], [2.7, 0.26], [2.88, 0.15], [2.99, 0.11]],
  rearEndplate: [[-2.2, 0.92], [-2.2, 1.105], [-2.215, 1.12], [-2.725, 1.12], [-2.74, 1.105], [-2.74, 0.72], [-2.68, 0.675], [-2.5, 0.68], [-2.36, 0.72], [-2.25, 0.82]],
  // front wing: how much the outboard flaps rise towards the endplates (1 = default)
  frontWingSweep: 1,
  // rear wing element heights and chords
  rearWing: { mainY: 0.9, flapY: 1.02, mainChord: 0.32, flapChord: 0.2 },
};

/** Car.update state for a car standing still at the origin, with no physics behind it. */
export const PARKED = { position: { x: 0, z: 0 }, height: 0, yaw: 0, steerAngle: 0, speed: 0, pitch: 0, roll: 0, heave: 0 };

/**
 * Materials that don't depend on the team, made once and shared by every car. three.js
 * builds each material instance's shader on its own (on the CPU, at load), so 11 cars
 * each with their own carbon, rims, brakes... would build the same shaders 11 times.
 * `ai` ones are shared by the AI cars only (their tyres never change compound).
 */
const SHARED = new Set();
let common = null;
function commonMaterials() {
  if (common) return common;
  const lightGlow = VOL ? airGlow(0.5, 0.55) : null;
  if (lightGlow) {
    lightGlow.tint.value.set(0xff2a2a);
    lightGlow.level.value = 1;
  }
  const light = new THREE.MeshStandardNodeMaterial();
  light.colorNode = color(0x300000);
  light.emissiveNode = color(0xff2a2a).mul(mix(float(1.6), float(1.7), bloomBoost)); // (with bloom the glow carries it: peak 1.7, over its 1.45 threshold; much higher and ACES turns the red salmon)
  // AI mirrors: never rendered, so plain dark glass instead of a render target each
  const glass = new THREE.MeshStandardNodeMaterial({ color: 0x1a1d22, roughness: 0.15, metalness: 0.6 });
  common = {
    lightGlow: lightGlow?.material ?? null,
    carbon: carbonMaterial(),
    black: simpleMaterial(0x0b0b0c, 0.5),
    visor: simpleMaterial(0x111111, 0.1, 0.6),
    tub: Object.assign(simpleMaterial(0x16171a, 0.9), { side: THREE.DoubleSide }),
    suit: simpleMaterial(0x1c1d22, 0.8),
    rim: rimMaterial(),
    brake: simpleMaterial(0x1a1a1c, 0.7, 0.2),
    light,
    glass,
    // radiator core: fine horizontal fins (by car-frame height; its geometry is built in place)
    radiator: (() => {
      const m = new THREE.MeshStandardNodeMaterial();
      const fin = fract(positionLocal.y.mul(220));
      m.colorNode = mix(color(0x1c1e22), color(0x5a5e66), smoothstep(0.25, 0.45, fin).mul(smoothstep(0.95, 0.75, fin)));
      m.roughnessNode = float(0.45);
      m.metalnessNode = float(0.7);
      return m;
    })(),
    metal: simpleMaterial(0x4a4d52, 0.45, 0.75), // power unit castings, uprights
    exhaust: simpleMaterial(0x6e5d4c, 0.35, 0.85), // heat-tinted titanium tailpipe
  };
  for (const m of Object.values(common)) {
    if (!m) continue; // (lightGlow: null with ?vol=0)
    SHARED.add(m);
    m.userData.flat = true; // doesn't depend on local position / normal (see mergeStatic)
  }
  return common;
}
/**
 * One smoke-puff material for every puff of every car (one shader build, not one per
 * puff the first time an engine smokes): each sprite's fade and shade are per-object
 * uniforms, set from its userData when it is drawn.
 */
let smokeMat = null;
function smokeMaterial() {
  if (smokeMat) return smokeMat;
  smokeMat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const alpha = uniform(0).onObjectUpdate(({ object }) => object.userData.puff.alpha.value);
  const shade = uniform(0.3).onObjectUpdate(({ object }) => object.userData.puff.shade.value);
  const d = uv().sub(0.5).length();
  smokeMat.colorNode = vec3(shade, shade, shade.add(0.02));
  smokeMat.opacityNode = alpha.mul(smoothstep(0.5, 0.1, d));
  SHARED.add(smokeMat);
  return smokeMat;
}

let aiTyres = null;
const TYRE_COLORS = {}; // compound id -> THREE.Color, for the AI's per-tyre colour
function aiTyreMaterials() {
  if (!aiTyres) {
    aiTyres = { front: tyreMaterial(CAR_DIMS.frontRadius, undefined, { perObject: true }), rear: tyreMaterial(CAR_DIMS.rearRadius, undefined, { perObject: true }) };
    for (const m of Object.values(aiTyres)) SHARED.add(m);
  }
  return aiTyres;
}

// The second driver's helmet: a plain one in the team's primary colour (the lead's own, if that is already what the lead wears)
const helmetColor = (team, seat) => {
  if (!seat) return team.helmet;
  const hex = (c) => parseInt(c.slice(1), 16);
  const p = hex(team.ui.primary);
  return p === team.helmet ? hex(team.ui.secondary) : p;
};

export class Car {
  /**
   * @param team an entry from TEAMS (src/teams.js)
   * @param seat 0 the team's lead driver, 1 the second (a different helmet)
   * @param ai an AI car: no working mirrors, and tyres shared with the other AI cars
   */
  constructor(team, { ai = false, seat = 0 } = {}) {
    this.team = team;
    this.seat = seat;
    this.ai = ai;
    this.common = commonMaterials();
    this.D = bodyDetail(MOBILE); // how finely the bodywork is built: High or Low (src/quality.js)
    this.shape = { ...DEFAULT_SHAPE, ...(team.shape ?? {}) };
    this.group = new THREE.Group(); // world transform (position + yaw, on the road's slope)
    // the whole car's rotation in the air, wheels and all, about its centre of mass (setTilt)
    this.tilt = new THREE.Group();
    this.group.add(this.tilt);
    this.tiltPitch = this.tiltRoll = 0;
    this.body = new THREE.Group(); // sprung mass (pitch/roll)
    this.tilt.add(this.body);
    // world-space things that belong to this car but aren't on it: broken-off wing parts
    // lying on the track, and the wings the pit crew is carrying (add to the scene too)
    this.debris = new THREE.Group();
    this.pieces = [];

    const { carbon, black } = this.common;
    this.textures = [];
    // team paint with that part's sponsor decals layered on top
    const decorate = (node, part) => {
      const decals = (team.sponsors ?? []).filter((s) => s.part === part);
      if (!decals.length) return node;
      const { node: out, textures } = applyDecals(node, decals);
      this.textures.push(...textures);
      return out;
    };
    const raceNumber = racerOf(team, seat).number; // (the liveries draw it with uniforms: one shader for every number)
    const livery = (part) => liveryMaterial(decorate(withRaceNumber(raceNumber, () => team.body(part)), part), team.finish);
    // solid team paint; null means bare carbon
    // parts without sponsor decals share one material per colour (the wing elements are
    // often all the same colour)
    const plain = new Map();
    const paint = (hex, part) => {
      if (hex == null) {
        // bare carbon, with that part's sponsor decals over it if it has any
        if ((team.sponsors ?? []).some((s) => s.part === part)) return liveryMaterial(decorate(carbonColor(), part), CARBON_FINISH);
        return carbon;
      }
      if ((team.sponsors ?? []).some((s) => s.part === part)) return liveryMaterial(decorate(tint(hex), part), team.finish);
      if (!plain.has(hex)) {
        const m = liveryMaterial(tint(hex), team.finish);
        m.userData.flat = true;
        plain.set(hex, m);
      }
      return plain.get(hex);
    };
    // for the model-file body (src/carAsset.js; ?car=code keeps the code-built body): the same paint, decals and number
    this.liveryKit = { raceNumber, livery, paint };
    const W = team.wings;
    const wings = {
      frontMain: paint(W.frontMain, 'frontMain'), frontFlaps: paint(W.frontFlaps), frontTop: paint(W.frontTopFlap),
      frontEndplate: paint(W.frontEndplate, 'frontEndplate'), rearMain: paint(W.rearMain, 'rearMain'),
      rearFlap: paint(W.rearFlap, 'rearFlap'), rearEndplate: paint(W.rearEndplate, 'rearEndplate'),
      // the rear endplates' edge trim, in the team's accent (its wheel rim colour), or light
      // grey where that is the endplate's own colour
      endplateTrim: paint(team.colors.wheelRing != null && team.colors.wheelRing !== W.rearEndplate ? team.colors.wheelRing : 0xd8d8d8),
    };
    this.mirrorPaint = liveryMaterial(tint(team.colors.mirror ?? 0x111111), team.finish);
    this.mirrorPaint.side = THREE.DoubleSide;

    const tub = livery('monocoque');
    // the cockpit opening is a real hole in the chassis top (the tub below is built in buildCockpit())
    const p = positionGeometry;
    tub.maskNode = p.x.div(COCKPIT.a).pow2().add(p.z.sub(COCKPIT.z).div(COCKPIT.b).pow2()).greaterThan(1)
      .or(p.y.lessThan(COCKPIT.floor + 0.05));
    this.mats = {
      tub, carbon, black, wings, sidepod: livery('sidepod'), engine: livery('engine'),
      fin: this.shape.fin ? livery('fin') : null,
      halo: team.colors.halo == null ? paint(null) : liveryMaterial(tint(team.colors.halo), HALO_FINISH), tcam: paint(team.colors.tcam), helmet: paintMaterial(helmetColor(team, seat)),
    };
    this.parts = {}; // component id -> its group (see buildParts)
    this.buildParts();

    this.group.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    for (const m of this.mirrors) m.glass.castShadow = m.glass.receiveShadow = false;
    this.contact = buildContactShadow(); // the contact zone under the floor and tyres, which the shadow map can't resolve
    this.group.add(this.contact);

    this.buildSmoke();

    this.setDebrisBoxes();

    // pit crew props: a pristine spare wing, and a copy of the removed one (made per stop); only
    // the player's car has a crew carrying wings (setWingProps), and a hidden copy on every AI car
    // would cost each frame all the same (its ~30 objects' matrices)
    this.spareWing = ai ? null : this.wingProp();
    this.oldWing = null;
    this.oldWingStop = -1;

    this.mergeStatic();
    if (ai) {
      this.buildLod();
      this.buildShadowProxy(); // after the LOD, which would put it on layer 0
    }
    useCarAsset(this); // the model-file body (not with ?car=code), now or once it has loaded
  }

  /**
   * The model file's meshes have gone in (src/carAsset.js): cast shadows as the car's own do
   * (an AI car's go through its shadow stand-in), join the level of detail, and give the pit
   * crew's spare wing the new look.
   */
  adoptAssetMeshes(meshes) {
    const s = new THREE.Vector3();
    this.group.updateMatrixWorld(true);
    for (const o of meshes) {
      o.receiveShadow = true;
      o.userData.casts = true;
      o.castShadow = this.shadowProxy ? this.fullShadow : true;
      this.shadowCasters?.push(o);
      if (this.lodMeshes && !o.userData.swapped) { // (the file's levels swap in and out: setAssetLods)
        o.geometry.computeBoundingSphere();
        o.getWorldScale(s);
        const r = o.geometry.boundingSphere.radius * Math.max(s.x, s.y, s.z);
        this.lodMeshes.push({ o, upTo: o.userData.lod ?? (r >= 0.4 ? 2 : r >= 0.2 ? 1 : 0), from: 0 });
      }
    }
    if (this.lodMeshes) this.setLodLevel(this.lodLevel, true);
    if (this.spareWing) {
      this.debris.remove(this.spareWing);
      this.spareWing = this.wingProp();
    }
  }

  /**
   * The model file's levels of detail and its merged body (src/carAsset.js). swaps: [{ holder,
   * levels, whenMerged }], the meshes (one array per level, 0 the nearest) of which one level is
   * in `holder` at a time (setLodLevel; out of the scene, not just hidden, as every object in it
   * costs each frame), levels[0] in it now; whenMerged: the levels instead while the merged body
   * is on (none for a part it stands in for). body: one such swap, the static bodywork merged per
   * material (a group for car.body, in its frame), on while nothing it covers is damaged
   * (setMergedBody).
   */
  setAssetLods(swaps, body) {
    this.lodSwaps = [...swaps, ...(body ? [body] : [])].map((s) => ({ ...s, on: s.levels[0] }));
    this.assetBody = body?.holder ?? null;
    this.merged = false;
    if (this.lodLevel !== undefined) this.applySwaps(this.lodLevel);
    this.setMergedBody(!this.frontHurt && !this.restHurt);
  }

  /**
   * Each file swap (setAssetLods) at `level` (3: none; past the last level it has, its last; a
   * swap's whenMerged levels instead while the merged body is on, which then has those meshes).
   */
  applySwaps(level) {
    for (const s of this.lodSwaps ?? []) {
      const levels = (this.merged && s.whenMerged) || s.levels;
      const want = level >= 3 ? NONE : levels[Math.min(level, levels.length - 1)];
      if (want === s.on) continue;
      for (const o of s.on) s.holder.remove(o);
      if (want.length) s.holder.add(...want);
      s.on = want;
    }
  }

  /**
   * The merged body on (the car undamaged) or off (each part with its own meshes, which damage
   * bends and throws off). setWing and setDamage call it.
   */
  setMergedBody(on) {
    if (!this.assetBody || on === this.merged) return;
    this.merged = on;
    if (on) this.body.add(this.assetBody);
    else this.assetBody.removeFromParent();
    this.applySwaps(this.lodLevel ?? 0); // (the parts' own meshes out, or back)
  }

  /** fn() with the car's parts as built, each with its own nearest meshes (to copy a part). */
  atRest(fn) {
    const merged = this.merged, level = this.lodLevel;
    this.setMergedBody(false);
    if (level) this.applySwaps(0);
    try {
      return fn();
    } finally {
      if (level) this.applySwaps(level);
      this.setMergedBody(merged);
    }
  }

  /**
   * Take code-built meshes the model file stands in for out of the car for good (src/carAsset.js):
   * their geometry is disposed now unless a mesh still on the car uses it, their materials with
   * the car's (dispose). The arrays that list them (the tyres, the shadow casters, the levels of
   * detail) drop them too.
   */
  retireMeshes(meshes) {
    if (!meshes.size) return;
    for (const o of meshes) o.removeFromParent();
    const used = new Set();
    this.group.traverse((o) => o.isMesh && used.add(o.geometry));
    this.retiredMaterials ??= new Set();
    for (const o of meshes) {
      if (!used.has(o.geometry)) o.geometry.dispose();
      this.retiredMaterials.add(o.material);
    }
    const keep = (a) => a && a.filter((x) => !meshes.has(x.o ?? x));
    this.tyreMeshes = keep(this.tyreMeshes);
    this.shadowCasters = keep(this.shadowCasters);
    this.lodMeshes = keep(this.lodMeshes);
  }

  /**
   * Shadows for AI cars: a closed, low-poly stand-in (~400 triangles, from this team's shape
   * and the wheel layout) casts the car's shadow instead of its ~60 real meshes, which stop
   * casting. It's two meshes, as the car is: the bodywork on the sprung body (so it pitches,
   * rolls and heaves with it) and the wheels on the unsprung tilt group. It's on
   * SHADOW_LAYER only, so only the shadow pass draws it, and it casts from its back faces,
   * so the real bodywork inside it doesn't shadow itself (acne). It's rebuilt without a
   * front wing half or the rear wing when one breaks off, and without a wheel that's off the
   * car (in a pit stop, or torn off). setFullShadow puts the real meshes back (the car being
   * watched), as the player's car always has.
   */
  buildShadowProxy() {
    this.shadowCasters = [];
    this.group.traverse((o) => {
      if (o.isMesh && o.castShadow) {
        o.userData.casts = true; // copied to debris (spawnDebris), which casts its own shadow
        this.shadowCasters.push(o);
      }
    });
    const proxy = (parent) => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), shadowProxyMaterial());
      m.layers.set(SHADOW_LAYER);
      m.frustumCulled = false; // its bounds change as parts break off; it's tiny anyway
      parent.add(m);
      return m;
    };
    this.shadowProxy = proxy(this.body);
    this.shadowWheels = proxy(this.tilt);
    this.proxyKey = this.wheelsKey = null;
    this.updateShadowProxy();
    this.fullShadow = true;
    this.setFullShadow(false);
  }

  /** Rebuild the shadow stand-in if a wing or a wheel has gone or come back since it was built. */
  updateShadowProxy() {
    if (!this.shadowProxy) return;
    let wheelsKey = 0; // a bit per wheel on the car
    for (let i = 0; i < 4; i++) if (!this.wheels[i].gone && this.wheels[i].pitVisible !== false) wheelsKey |= 1 << i;
    if (wheelsKey !== this.wheelsKey) {
      this.wheelsKey = wheelsKey;
      this.shadowWheels.geometry.dispose();
      this.shadowWheels.geometry = shadowWheelsGeometry(wheelsKey);
    }
    const parts = {
      wingL: this.frontWingGroup.visible && !this.wingSides[0].broken,
      wingR: this.frontWingGroup.visible && !this.wingSides[1].broken,
      nose: this.frontWingGroup.visible,
      rearWing: !this.rearWingBroken,
    };
    const key = Object.values(parts).join();
    if (key === this.proxyKey) return;
    this.proxyKey = key;
    this.shadowProxy.geometry.dispose();
    this.shadowProxy.geometry = shadowProxyGeometry(this.shape, parts);
  }

  /** Real shadows from every mesh (the car being watched) or from the stand-in (an AI car). */
  setFullShadow(on) {
    if (!this.shadowProxy || on === this.fullShadow) return;
    this.fullShadow = on;
    for (const o of this.shadowCasters) o.castShadow = on;
    this.shadowProxy.castShadow = this.shadowWheels.castShadow = !on;
  }

  /**
   * Level of detail for AI cars: past LOD_NEAR the small parts stop being drawn, past
   * LOD_MID only the big shapes and the tyres, and past LOD_FAR (deep in the haze) nothing.
   * Parts are dropped by their render layer, not `visible`, which the damage code owns.
   */
  buildLod() {
    this.lodLevel = 0;
    this.lodMeshes = [];
    this.group.updateMatrixWorld(true);
    const s = new THREE.Vector3();
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingSphere();
      o.getWorldScale(s);
      const r = o.geometry.boundingSphere.radius * Math.max(s.x, s.y, s.z);
      const tyre = this.tyreMats.includes(o.material);
      // the levels at which this mesh is drawn: from (0 unless set) up to upTo; a mesh can
      // say (userData.lod: up to, -1 for never (hidden inside the car); lodFrom: from, the far tyres)
      const upTo = o.userData.lod ?? (tyre || r >= 0.4 ? 2 : r >= 0.2 ? 1 : 0);
      this.lodMeshes.push({ o, upTo, from: o.userData.lodFrom ?? 0 });
    });
    this.setLodLevel(0, true);
  }

  /** Pick the AI car's level of detail for a camera `dist` metres away. */
  setLod(dist) {
    const near = dist / lodScale;
    this.setLodLevel(near < LOD_NEAR ? 0 : near < LOD_MID ? 1 : dist < LOD_FAR ? 2 : 3);
  }

  /** Set the level of detail directly (0 full ... 3 not drawn); force: apply even if unchanged. */
  setLodLevel(level, force = false) {
    if (level === this.lodLevel && !force) return;
    this.lodLevel = level;
    for (const { o, upTo, from } of this.lodMeshes) {
      if (level <= upTo && level >= from) o.layers.enable(0);
      else o.layers.disable(0);
    }
    for (const m of [this.shadowProxy, this.shadowWheels]) {
      if (level < 3) m?.layers.enable(SHADOW_LAYER);
      else m?.layers.disable(SHADOW_LAYER);
    }
    if (this.lodSwaps) this.applySwaps(level);
  }

  /**
   * Fewer draw calls: within each part (see part()), its meshes are merged into one per
   * material, so a part stays one group that damage can move, but costs a draw call or two.
   * Every part's meshes are built in the car frame, so nothing needs its transform baked
   * in. Meshes the car's code holds on to (the helmet, the mirror glass, the tyres) stay as
   * they are.
   */
  mergeStatic() {
    // anything the damage / pit crew code holds on to stays a mesh of its own
    const keep = new Set();
    const walk = (v, depth) => {
      if (!v || typeof v !== 'object' || depth > 3) return;
      if (v.isObject3D) return void keep.add(v);
      if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
      if (Object.getPrototypeOf(v) === Object.prototype) for (const x of Object.values(v)) walk(x, depth + 1);
    };
    for (const [k, v] of Object.entries(this)) if (k !== 'group' && k !== 'body' && k !== 'debris' && k !== 'parts') walk(v, 0);
    // within each part (and each wheel's steering and spinning groups): one mesh per material
    const holders = [this.body];
    for (const p of Object.values(this.parts)) holders.push(p.userData.part.startsWith('wheel') ? p : p.children[0]);
    for (const w of this.wheels) holders.push(w.spin);
    for (const h of holders) {
      const byMat = new Map();
      for (const m of h.children) {
        if (!m.isMesh || keep.has(m) || !m.visible) continue; // (hidden: merged in, it would show)
        const g = m.geometry;
        if (!g.index || Object.keys(g.attributes).sort().join() !== 'normal,position,uv') continue;
        m.updateMatrix();
        if (!m.matrix.equals(IDENTITY) && !m.material.userData.flat) continue;
        if (!byMat.has(m.material)) byMat.set(m.material, []);
        byMat.get(m.material).push(m);
      }
      for (const [mat, list] of byMat) {
        if (list.length < 2) continue;
        const geos = list.map((m) => (m.matrix.equals(IDENTITY) ? m.geometry : m.geometry.clone().applyMatrix4(m.matrix)));
        const merged = new THREE.Mesh(mergeGeometries(geos), mat);
        merged.castShadow = merged.receiveShadow = true;
        merged.userData = { ...list[0].userData };
        for (const [k, m] of list.entries()) {
          h.remove(m);
          if (geos[k] !== m.geometry) geos[k].dispose();
          m.geometry.dispose();
        }
        h.add(merged);
      }
    }
  }

  add(parent, geo, mat, pos, rot) {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    parent.add(m);
    return m;
  }

  /**
   * A component of the car: a group named `id`, its origin (the pivot that damage bends,
   * swings or throws it about) at `mount`, its real mounting point in the car body frame.
   * Its contents go in its one child, offset by -mount, so they're built in the car body
   * frame like the rest of the car (the liveries and decals paint by that position). With
   * every part posed as built, each part's frame is the car's. parent: another part (it's
   * carried with it: the front wing on the nose) or a plain group (body, tilt).
   * userData: { part: id, parent: the parent part's id, carbon: carbon-fibre bodywork that
   * shatters rather than bends (#353) }.
   */
  part(id, parent, mount = [0, 0, 0], { carbon = true } = {}) {
    const pivot = new THREE.Group();
    pivot.name = id;
    pivot.position.set(...mount);
    const inner = new THREE.Group();
    inner.position.set(-mount[0], -mount[1], -mount[2]);
    pivot.add(inner);
    pivot.userData = { part: id, parent: parent.userData?.part ?? null, carbon };
    (parent.userData?.part ? parent.children[0] : parent).add(pivot);
    this.parts[id] = pivot;
    return pivot;
  }

  /**
   * A mesh in a part (built in the car body frame). lod: the furthest level of detail it is
   * drawn at on an AI car (buildLod; without it, by its size).
   */
  mesh(part, geo, mat, lod) {
    const m = new THREE.Mesh(geo, mat);
    if (lod !== undefined) m.userData.lod = lod;
    part.children[0].add(m);
    return m;
  }

  /**
   * Build every component (see part()). The ids, by where each is carried:
   *   body:  survivalCell (+ halo), nose (+ noseCams, frontWing), sidepodL/R, radiatorL/R,
   *          engineCover (+ tcam), powerUnit, gearbox (+ rainLight, rearWingMount), floor
   *          (+ floorEdgeL/R, diffuser), mirrorL/R, suspensionFL/FR/RL/RR
   *   frontWing: the centre (neutral) section; frontWingL/R its halves (main plane and
   *          first flap), each carrying frontFlapL/R (the active-aero flaps) and
   *          frontEndplateL/R
   *   rearWingMount (swan necks) -> rearWing (main plane) -> rearFlap (active aero),
   *          rearEndplateL/R
   *   tilt (unsprung): wheelFL/FR/RL/RR (tyre, rim, cover, brake disc spin; the brake drum
   *          and uprightFL/FR/RL/RR steer with it)
   * That is where each group hangs so that it moves right; what each part is bolted to (the
   * load path back to the survival cell, for #353) is carParts.js JOINTS, which must list
   * every id here (scripts/carshape-check.mjs checks it).
   */
  buildParts() {
    const S = this.shape, D = this.D, M = this.mats, b = this.body;
    const { black } = this.common;

    // survival cell: the chassis from the front bulkhead to the firewall, the cockpit, the
    // driver and the halo; it never breaks
    const cell = this.part('survivalCell', b, [0, 0.4, 0.6], { carbon: false });
    this.mesh(cell, monocoqueShell(S, CUTS.nose, CUTS.firewall, D, { capEnd: false }), M.tub);
    this.buildCockpit(cell);
    this.mesh(this.part('halo', cell, [0, 0.6, -0.42], { carbon: false }), halo(D), M.halo, 1);

    // nose (the front crash structure) carrying the front wing
    const [, , noseH, noseY] = monoAt(S, CUTS.nose);
    const nose = this.part('nose', b, [0, noseY - noseH * 0.3, CUTS.nose]);
    this.mesh(nose, monocoqueShell(S, S.monocoque[0][0], CUTS.nose, D, { tip: true, capEnd: true }), M.tub);
    const cams = cameras(S, D);
    this.mesh(this.part('noseCams', nose, [0, noseY, 2.3]), cams.pods, M.carbon);
    this.buildFrontWing(nose);

    // sidepods and the radiators inside them (index 0 = left (+x), 1 = right, as damage.js)
    for (const [k, side] of [['L', 1], ['R', -1]]) {
      const pod = sidepod(S, side, D);
      const shell = this.part(`sidepod${k}`, b, pod.mount);
      this.mesh(shell, pod.shell, M.sidepod);
      this.mesh(shell, pod.duct, black, 2);
      this.mesh(this.part(`radiator${k}`, b, pod.mount, { carbon: false }), pod.radiator, this.common.radiator, 0);
    }

    // engine cover and airbox (with the engine bay's lower skin), the T-cam on the airbox
    const ec = engineCover(S, D);
    const cover = this.part('engineCover', b, [0, 0.62, CUTS.firewall]);
    this.mesh(cover, ec.shell, M.engine);
    this.mesh(cover, ec.skin, M.tub, 1);
    this.mesh(cover, ec.dark, black, 1);
    if (ec.fin) this.mesh(cover, ec.fin, M.fin, 1);
    this.mesh(this.part('tcam', cover, [0, 1.05, -0.33]), cams.tcam, M.tcam);
    // power unit: hidden under the cover (#353 shows it when the cover comes off)
    const pu = this.part('powerUnit', b, [0, 0.3, -0.86], { carbon: false });
    this.mesh(pu, powerUnit(D), this.common.metal);
    pu.visible = false;

    // gearbox and rear crash structure, the rain light and the rear wing on its swan necks
    const gb = gearbox(S, D);
    const box = this.part('gearbox', b, [0, 0.3, CUTS.gearbox], { carbon: false });
    this.mesh(box, gb.casing, M.tub);
    this.mesh(box, gb.pipe, this.common.exhaust, 0);
    this.mesh(box, gb.bore, black, 0);
    const rain = this.part('rainLight', box, [0, S.monocoque.at(-1)[3], S.monocoque.at(-1)[0]], { carbon: false });
    this.mesh(rain, rainLight(S), this.common.light);
    // ... and its glow in the air (src/beams.js): a soft sprite on every car, one shared material
    if (this.common.lightGlow) {
      const glow = new THREE.Sprite(this.common.lightGlow);
      const [rz, , , ry] = S.monocoque.at(-1);
      glow.position.set(0, ry, rz - 0.06);
      rain.children[0].add(glow);
    }
    this.buildRearWing(box);

    // floor: the centre plate, its two edges and the diffuser
    const floor = this.part('floor', b, [0, 0.075, 0]);
    this.mesh(floor, floorCentre(D), M.carbon, 1);
    this.floorEdges = [1, -1].map((side) => {
      const e = floorEdge(side, D);
      const p = this.part(side > 0 ? 'floorEdgeL' : 'floorEdgeR', floor, e.mount);
      this.mesh(p, e.geo, M.carbon, 1);
      return p;
    });
    this.mesh(this.part('diffuser', floor, [0, 0.075, -1.32]), diffuser(D), M.carbon, 1);

    this.buildMirrors(M.carbon);
    this.wheels = [];
    this.buildWheels(M.carbon, wheelCoverMaterial(this.team.colors.wheelCover, this.team.colors.wheelRing));
  }

  /** The front wing (on the nose): centre section, two halves with their active flaps and endplates. */
  buildFrontWing(nose) {
    const F = FRONT_WING, D = this.D, W = this.mats.wings;
    const fw = this.part('frontWing', nose, [0, F.centreY, F.pivotZ]);
    this.frontWingGroup = fw;
    const els = frontElements(this.shape.frontWingSweep);
    const mats = [W.frontMain, W.frontFlaps, W.frontFlaps, W.frontTop];
    // centre section (the neutral section under the nose) and the pylons joining it to the nose
    const xc = spanStations(-F.hinge, F.hinge, Math.max(4, Math.round(D.span * 0.6)));
    els.forEach((e, k) => this.mesh(fw, wingElement(xc, e, D), mats[k], 1));
    this.mesh(fw, nosePylons(this.shape, D), this.mats.carbon, 1);
    // each half on a pivot at the hinge line, so damage can bend it back and down
    this.wingSides = [['L', 1], ['R', -1]].map(([k, sx]) => {
      const half = this.part(`frontWing${k}`, fw, [sx * F.hinge, F.pivotY, F.pivotZ]);
      const xs = spanStations(sx * F.hinge, sx * F.span, D.span);
      // main plane and first flap fixed; the top two flaps open in straight-line mode
      for (const k2 of [0, 1]) this.mesh(half, wingElement(xs, els[k2], D), mats[k2], 1);
      const flap = this.part(`frontFlap${k}`, half, flapPivot(els[2], sx * (F.hinge + F.span) / 2));
      for (const k2 of [2, 3]) this.mesh(flap, wingElement(xs, els[k2], D), mats[k2], 1);
      const ep = this.part(`frontEndplate${k}`, half, [sx * F.span, 0.09, 2.7]);
      this.mesh(ep, endplate(this.shape.frontEndplate, sx * (F.span + F.plate / 2), F.plate, D, F.curl), W.frontEndplate, 1);
      return { sx, pivot: half, flap, endplate: ep, broken: false, endplateOff: false };
    });
  }

  /** The rear wing on its swan necks (carried by the gearbox): main plane, active flap, endplates. No beam wing (2026). */
  buildRearWing(gearboxPart) {
    const R = REAR_WING, D = this.D, W = this.mats.wings, S = this.shape;
    const mount = this.part('rearWingMount', gearboxPart, [0, 0.34, -2.38]);
    this.mesh(mount, rearMount(D), this.mats.carbon, 1);
    // the wing proper on a pivot at the top of the swan necks: damage folds it back and
    // twists it, and a big hit snaps it off
    const rw = this.part('rearWing', mount, R.pivot);
    this.rearWingPivot = rw;
    this.rearWingBroken = false;
    const el = rearElements(S, D);
    this.mesh(rw, el.main, W.rearMain);
    this.rearFlap = this.part('rearFlap', rw, flapPivot(el.flapAt, 0));
    this.mesh(this.rearFlap, el.flap, W.rearFlap);
    for (const [k, s] of [['L', 1], ['R', -1]]) {
      const ep = this.part(`rearEndplate${k}`, rw, [s * R.span, S.rearWing.mainY - 0.05, -2.45]);
      this.mesh(ep, endplate(S.rearEndplate, s * (R.span + R.plate / 2), R.plate, D), W.rearEndplate, 1);
      this.mesh(ep, endplateTrim(S.rearEndplate, s * (R.span + R.plate / 2), R.plate, D), W.endplateTrim, 1);
      this.mesh(ep, endplateLight(S, s * (R.span + R.plate + 0.002)), this.common.light, 0);
    }
  }

  /**
   * Active aero: 0 cornering mode, 1 straight-line mode (the front flaps and the rear flap
   * opened flat). Visual only; the physics doesn't model it yet.
   */
  setActiveAero(open) {
    for (const s of this.wingSides) s.flap.rotation.x = -0.26 * open;
    this.rearFlap.rotation.x = -0.52 * open;
  }

  buildCockpit(cell) {
    const ck = cockpit(this.D);
    this.mesh(cell, ck.walls, this.common.tub, 1);
    this.mesh(cell, ck.rim, this.mats.carbon, 0);
    this.mesh(cell, ck.headrest, this.common.suit, 0);
    // driver helmet: hidden in the driver view, whose eye is inside it (see setDriverView),
    // with the driver's shoulders in the tub below
    const n = this.D.low ? 0.6 : 1;
    const at = (geo, pos) => geo.translate(...pos);
    this.helmet = [
      this.mesh(cell, at(sphereGeometry(0.13, Math.round(24 * n), Math.round(16 * n), [1, 1.05, 1.15]), [0, 0.76, -0.02]), this.mats.helmet),
      this.mesh(cell, at(roundedBox(0.2, 0.06, 0.04, 0.012, 8), [0, 0.78, 0.12]), this.common.visor),
      this.mesh(cell, at(sphereGeometry(0.16, Math.round(16 * n), Math.round(10 * n), [1.15, 0.75, 0.8]), [0, 0.58, -0.1]), this.common.suit),
    ];
    // the helmet's shell stays at every level of detail (an AI car's from afar: buildLod would drop
    // it at 60 m for its size), so a car seen down a straight has its driver's colour in the cockpit
    this.helmet[0].userData.lod = 2;
    // the player's steering wheel, with shift lights and a dash display (AI cars get one
    // when someone watches from their driver view: see ensureWheel)
    this.carbon = this.mats.carbon;
    if (!this.ai) this.ensureWheel();
  }

  /**
   * Pose the front wing for its damage (damage.wing[0 left, 1 right], 0..1). mode:
   * 'car' as damaged, 'off' removed by the crew, 'new' a fresh wing just fitted.
   * Parts that break off in a crash fly off as debris (state: the physics, for speed).
   */
  setWing(damage, mode, state) {
    // (the model file's merged body only while nothing it covers shows damage: setMergedBody)
    this.frontHurt = mode === 'off' || (mode === 'car' && Math.max(...damage.wing) > Math.min(0.08, ENDPLATE_OFF));
    this.setMergedBody(!this.frontHurt && !this.restHurt);
    this.frontWingGroup.visible = mode !== 'off';
    for (let i = 0; i < 2; i++) {
      const side = this.wingSides[i];
      const d = mode === 'new' ? 0 : damage.wing[i];
      const broken = d >= DAMAGE.wingBreak, endplateOff = d >= ENDPLATE_OFF;
      // crash damage (not the crew taking the wing off): the lost part flies away
      if (mode === 'car' && state) {
        if (broken && !side.broken) this.spawnDebris(side.pivot, state, side.sx);
        else if (endplateOff && !side.endplateOff) this.spawnDebris(side.endplate, state, side.sx);
      }
      side.broken = broken;
      side.endplateOff = endplateOff;
      side.pivot.visible = !broken;
      side.endplate.visible = !endplateOff;
      // bent: swept back, drooping and twisted a little more the harder it was hit
      const k = Math.min(1, Math.max(0, (d - 0.08) / (DAMAGE.wingBreak - 0.08)));
      side.pivot.rotation.set(k * 0.12, side.sx * k * 0.22, -side.sx * k * 0.06);
    }
    this.updateShadowProxy();
  }

  /**
   * Show the rest of the car's damage (see damage.js): rear wing, sidepods, floor edges,
   * mirrors, suspension, and smoke from a hurt engine. Parts that break off fly away as
   * debris (state: the physics, for the car's speed). Call after update().
   */
  setDamage(damage, state, dt) {
    // rear wing: folds back and twists, then snaps off
    const rw = damage.rearWing;
    const rwBroken = damage.rearWingBroken;
    this.restHurt = rw > 0 || rwBroken || [0, 1].some((i) => damage.sidepod[i] > 0 || damage.floor[i] >= FLOOR_EDGE_OFF || damage.mirror[i] >= 1);
    this.setMergedBody(!this.frontHurt && !this.restHurt);
    if (rwBroken && !this.rearWingBroken && state) this.spawnDebris(this.rearWingPivot, state, 0);
    this.rearWingBroken = rwBroken;
    this.rearWingPivot.visible = !rwBroken;
    const kr = Math.min(1, rw / DAMAGE.rearWingBreak);
    this.rearWingPivot.rotation.set(-kr * 0.4, 0, kr * 0.12);
    for (let i = 0; i < 2; i++) {
      const sx = i === 0 ? 1 : -1;
      // sidepod: crushed in towards the chassis and down
      // (about its inner foot on the chassis)
      const d = damage.sidepod[i];
      const pod = this.parts[sx > 0 ? 'sidepodL' : 'sidepodR'];
      pod.scale.set(1 - 0.3 * d, 1 - 0.15 * d, 1 - 0.05 * d);
      pod.rotation.z = sx * 0.06 * d;
      // fractured: the carbon shell comes away as debris, the radiator inside stays exposed
      const podOff = d >= DAMAGE.sidepodBreak;
      if (podOff && pod.visible && state) this.spawnDebris(pod, state, sx);
      pod.visible = !podOff;
      // floor edge: tears off
      const edge = this.floorEdges[i];
      const off = damage.floor[i] >= FLOOR_EDGE_OFF;
      if (off && edge.visible && state) this.spawnDebris(edge, state, sx);
      edge.visible = !off;
      // mirror: knocked off
      const m = this.mirrors[i];
      const gone = damage.mirror[i] >= 1;
      if (gone && !m.broken && state) this.spawnDebris(m.group, state, sx);
      m.broken = gone;
      m.group.visible = !gone;
    }
    // suspension: toe-out (as in the physics), camber and sag
    this.wheels.forEach((w, i) => {
      const d = damage.suspension[i];
      w.toe = w.sx * DAMAGE.suspToe * d * 2; // a little exaggerated so it can be seen
      w.camber = w.sx * DAMAGE.suspCamber * d;
      w.drop = 0.05 * d + 0.07 * damage.flat(i) + (damage.wheelOff[i] ? 0.18 : 0); // a flat tyre sits low; a lost wheel's corner on the road
      // a wheel torn off flies away as debris
      if (damage.wheelOff[i] && !w.gone && state) this.spawnDebris(w.steer, state, w.sx);
      w.gone = damage.wheelOff[i];
      w.steer.visible = !w.gone && w.pitVisible !== false;
    });
    this.updateShadowProxy(); // (the rear wing broken off, a wheel torn off)
    this.updateSmoke(Math.min(1, Math.max(0, (damage.engine - 0.25) / 0.6)), state, dt);
  }

  /** Smoke puffs for a damaged engine: sprites in world space, each with its own fade. */
  buildSmoke() {
    this.smoke = [];
    this.smokeNext = 0;
    this.smokeAcc = 0;
    const mat = smokeMaterial();
    for (let k = 0; k < SMOKE.count; k++) {
      // each puff's fade and shade, read by the shared material when that sprite is drawn
      const alpha = { value: 0 }, shade = { value: 0.3 };
      const sprite = new THREE.Sprite(mat);
      sprite.userData.puff = { alpha, shade };
      sprite.visible = false;
      sprite.castShadow = false;
      this.debris.add(sprite);
      this.smoke.push({ sprite, alpha, shade, age: Infinity, v: new THREE.Vector3(), grow: 1 });
    }
  }

  /** Emit (intensity 0..1) and age the smoke puffs. */
  updateSmoke(intensity, state, dt) {
    if (intensity > 0 && state && dt > 0) {
      this.smokeAcc += dt * (6 + 24 * intensity);
      const at = new THREE.Vector3();
      while (this.smokeAcc >= 1) {
        this.smokeAcc -= 1;
        const p = this.smoke[this.smokeNext];
        this.smokeNext = (this.smokeNext + 1) % this.smoke.length;
        this.tilt.localToWorld(at.set(...SMOKE.at));
        p.sprite.position.copy(at);
        // left behind by the car, rising and spreading
        p.v.set(state.vel.x * 0.15 + (Math.random() - 0.5), 1 + Math.random() * 0.8, state.vel.z * 0.15 + (Math.random() - 0.5));
        p.age = 0;
        p.grow = 0.8 + intensity * 1.6;
        p.peak = 0.25 + 0.45 * intensity;
        p.shade.value = 0.42 - 0.3 * intensity; // grey wisps, thick black smoke when it's bad
        p.sprite.visible = true;
      }
    }
    for (const p of this.smoke) {
      if (p.age === Infinity) continue;
      p.age += dt;
      const t = p.age / SMOKE.life;
      if (t >= 1) {
        p.age = Infinity;
        p.sprite.visible = false;
        continue;
      }
      p.sprite.position.addScaledVector(p.v, dt);
      p.v.multiplyScalar(Math.exp(-1.5 * dt));
      p.sprite.scale.setScalar(0.35 + p.grow * t);
      p.alpha.value = p.peak * Math.min(1, t * 6) * (1 - t);
    }
  }

  /** A copy of the current front wing (as damaged) on its own, centred on its origin. */
  wingProp() {
    const prop = new THREE.Group();
    const wing = this.atRest(() => this.frontWingGroup.clone()); // (its pivot: at the origin, the wing is centred on it)
    wing.visible = true;
    wing.position.set(0, 0, 0);
    prop.add(wing);
    prop.matrixAutoUpdate = false;
    prop.visible = false;
    this.debris.add(prop);
    return prop;
  }

  /**
   * Show the wings the pit crew is handling. props: { old, fresh } world matrices or null,
   * and `stop` (a counter that changes for every stop with a wing change).
   */
  setWingProps(props) {
    if (props.stop !== this.oldWingStop && props.old) {
      // a new wing change: the copy of the old wing is taken as the crew lifts it off
      if (this.oldWing) this.debris.remove(this.oldWing);
      this.oldWing = this.wingProp();
      this.oldWingStop = props.stop;
    }
    for (const [prop, m] of [[this.oldWing, props.old], [this.spareWing, props.fresh]]) {
      if (!prop) continue; // (an AI car has no spare wing: no crew carries one to it)
      prop.visible = !!m;
      if (m) {
        prop.matrix.copy(m);
        prop.matrixWorldNeedsUpdate = true;
      }
    }
  }

  /**
   * Give each part that can break off its debris box (DEBRIS_BOXES, in the car frame at rest)
   * in its own frame (userData.debris, copied with the part: makePiece reads it).
   */
  setDebrisBoxes() {
    this.group.updateMatrixWorld(true);
    const toPart = new THREE.Matrix4(), c = new THREE.Vector3();
    for (const [id, box] of Object.entries(DEBRIS_BOXES)) {
      const part = this.parts[id];
      toPart.copy(part.matrixWorld).invert().multiply(this.group.matrixWorld);
      part.userData.debris = { c: c.fromArray(box.c).applyMatrix4(toPart).toArray(), h: box.h };
    }
  }

  /**
   * Throw a copy of `part` (a piece of the car that just broke off: any entry of car.parts,
   * or a group inside one) onto the track, as a solid piece of debris (debris.js moves it and
   * lets the cars hit it). The copy is the part as it is on the car: its own meshes (merged
   * per material), bent as it was, with the parts it carries.
   */
  spawnDebris(part, state, sx) {
    this.group.updateMatrixWorld(true);
    const piece = this.atRest(() => part.clone()); // (its own meshes, the nearest level)
    piece.visible = true;
    piece.traverse((o) => {
      o.layers.enable(0); // the part may be hidden by the LOD (setLod)
      if (o.userData.lodFrom) o.visible = false; // (a far tyre: the near one shows on the piece)
      if (o.userData.spinDisc) o.visible = false; // (a wheel's speed blur: off the car it tumbles)
      if (o.userData.spinBlur) o.userData.spinBlur = 0;
      if (o.userData.casts) o.castShadow = true; // off the car, the shadow stand-in doesn't cover it
    });
    part.matrixWorld.decompose(piece.position, piece.quaternion, piece.scale);
    // carried along by the car's speed, thrown outwards and up, tumbling
    const yaw = state.yaw;
    const lx = Math.cos(yaw) * sx, lz = -Math.sin(yaw) * sx; // the car's left (sx = 1) or right
    const out = 2 + Math.random() * 3;
    const p = makePiece(
      piece,
      new THREE.Vector3(state.vel.x * 0.75 + lx * out, 2 + Math.random() * 3, state.vel.z * 0.75 + lz * out),
      new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14),
      state,
    );
    this.debris.add(p.obj);
    this.pieces.push(p);
    this.trimPieces();
  }

  /** The oldest pieces go once there are more than MAX_DEBRIS. */
  trimPieces() {
    while (this.pieces.length > MAX_DEBRIS) {
      const p = this.pieces.shift();
      this.debris.remove(p.obj);
      p.dispose?.();
    }
  }

  /**
   * Throw `obj` (a mesh in world space, not this car's: a braking board it broke, src/boards.js)
   * as a piece of debris it shed: v, spin (Vector3s, m/s and rad/s), state (this car's physics),
   * yaw (the heading its box is measured along). harmless: cars hitting it knock it away but
   * take no damage. tilt (a Quaternion): how it is turned from the way it lies once at rest
   * (a piece comes to rest as it was posed when measured: an upright board would stand up again).
   */
  throwPiece(obj, v, spin, state, { yaw = state.yaw, harmless = false, tilt = null } = {}) {
    if (tilt) {
      // pose it as it will lie (turned back about its middle), measure it so, then turn it up again
      obj.updateMatrixWorld(true);
      _box.setFromObject(obj).getCenter(_centre);
      _tiltInv.copy(tilt).invert();
      obj.position.sub(_centre).applyQuaternion(_tiltInv).add(_centre);
      obj.quaternion.premultiply(_tiltInv);
    }
    const p = makePiece(obj, v, spin, state, yaw);
    if (tilt) p.obj.quaternion.copy(tilt);
    p.harmless = harmless;
    p.dispose = () => obj.geometry.dispose(); // its own geometry (a car part's copy shares the car's)
    this.debris.add(p.obj);
    this.pieces.push(p);
    this.trimPieces();
    return p;
  }

  /** Clear the track of debris (reset, new track) and drop the pit crew's old wing. */
  clearDebris() {
    for (const p of this.pieces) {
      this.debris.remove(p.obj);
      p.dispose?.();
    }
    this.pieces.length = 0;
    for (const p of this.smoke ?? []) {
      p.age = Infinity;
      p.sprite.visible = false;
    }
    if (this.oldWing) this.debris.remove(this.oldWing);
    this.oldWing = null;
  }

  /**
   * Rear-view mirrors. Each glass face shows a render target filled by a small
   * camera sitting at the glass and looking backwards (see renderMirrors).
   */
  buildMirrors(carbon) {
    const M = MIRROR;
    this.mirrors = [];
    // index 0 = left (+x), 1 = right; each mirror (stalk, housing, glass, camera) is one
    // group so a hit can knock it off
    for (const s of [1, -1]) {
      // the part's pivot is the stalk's root on the chassis shoulder
      const part = this.part(s > 0 ? 'mirrorL' : 'mirrorR', this.body, [s * 0.3, 0.64, M.z + 0.07]);
      const b = part.children[0];
      const [x, y, z] = [s * M.x, M.y, M.z];
      // swept carbon stalk from the chassis shoulder up to the housing
      this.add(b, tubeGeometry([[s * 0.3, 0.64, z + 0.07], [s * (M.x - 0.03), y - 0.035, z + 0.05]], 0.011, 6), carbon);
      // aero housing in team paint: open at the back around the glass, tapering to a rounded nose.
      // [z offset, width, height] — the back ring sits just behind the glass so it frames it.
      const shell = [[-0.008, 1.12, 1.25], [0.012, 1.18, 1.32], [0.04, 1.1, 1.18], [0.07, 0.82, 0.86], [0.095, 0.42, 0.44], [0.108, 0.08, 0.08]];
      const housing = ringLoft(shell.map(([dz, kw, kh]) => (
        roundedSection(M.w * kw, M.h * kh, 28, 3.4, y).map(([px, py]) => [x + px, py, z + dz])
      )), { caps: false });
      this.add(b, housing, this.mirrorPaint);

      if (this.ai) {
        // never rendered: dark glass, no render target or camera
        const glass = new THREE.Mesh(quadGeometry(M.w, M.h), this.common.glass);
        glass.position.set(x, y, z - 0.0005);
        glass.rotation.y = Math.PI;
        b.add(glass);
        this.mirrors.push({ target: null, camera: null, glass, group: part, broken: false });
        continue;
      }
      const target = new THREE.RenderTarget(M.res[0], M.res[1], { type: THREE.HalfFloatType, samples: 4 });
      // the same linear colour space as the main frame buffer. three.js shares render
      // objects between targets of the same format, so with the default (none) every mesh
      // seen in both the view and a mirror flipped colour space twice a frame and rebuilt
      // its GPU pipeline each time (~60 pipelines a frame). Sampling it is unchanged: linear
      // is the working colour space.
      target.texture.colorSpace = THREE.LinearSRGBColorSpace;
      const glassMat = new THREE.MeshBasicNodeMaterial({ fog: false });
      // glass faces the driver (-Z): flip u so the image reads as a reflection.
      // three stores render targets top-row-first on every backend, hence the flipped v.
      const u = uv();
      const img = texture(target.texture, vec2(u.x.oneMinus(), u.y.oneMinus())).rgb;
      // slight tint + darkened edges so it reads as glass in a housing
      const edge = smoothstep(0.0, 0.08, u.x.min(u.x.oneMinus())).mul(smoothstep(0.0, 0.16, u.y.min(u.y.oneMinus())));
      glassMat.colorNode = img.mul(vec3(0.82, 0.86, 0.9)).mul(edge.mul(0.35).add(0.65));
      const glass = new THREE.Mesh(quadGeometry(M.w, M.h), glassMat);
      glass.position.set(x, y, z - 0.0005);
      glass.rotation.y = Math.PI;
      // mirror cameras don't render this layer, so no glass ever samples the target it's drawing into
      glass.layers.set(MIRROR_LAYER);
      b.add(glass);

      const cam = new THREE.PerspectiveCamera(M.fov, M.w / M.h, 0.05, 900);
      cam.position.set(x, y, z - 0.01);
      // looking backwards (camera -Z = car -Z), toed out to see past the sidepod
      cam.rotation.set(M.pitch, -s * M.yaw, 0, 'YXZ');
      b.add(cam);

      this.mirrors.push({ target, camera: cam, glass, group: part, broken: false });
    }
  }

  /** Re-render the image in each mirror. Call after the main render each frame. */
  renderMirrors(renderer, scene) {
    // one mirror per frame, taking turns: each still refreshes at half the frame rate, and
    // every mirror pass draws the whole scene again (with a full grid, the two of them were
    // most of the frame's draw calls)
    this.mirrorTurn = ((this.mirrorTurn ?? 0) + 1) % this.mirrors.length;
    let m = this.mirrors[this.mirrorTurn];
    if (m.broken || !m.target) m = this.mirrors.find((o) => !o.broken && o.target); // the other one
    if (!m) return; // knocked off (or an AI car's): nothing to show
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(m.target);
    renderer.render(scene, m.camera);
    renderer.setRenderTarget(prev);
  }

  /** Blank the mirrors to dark glass (the quality governor stops drawing them). */
  clearMirrors(renderer) {
    const prev = renderer.getRenderTarget();
    for (const m of this.mirrors) {
      if (!m.target) continue;
      renderer.setRenderTarget(m.target);
      renderer.clear();
    }
    renderer.setRenderTarget(prev);
  }

  buildWheels(carbon, coverMat) {
    const d = CAR_DIMS, D = this.D;
    // one tyre material per axle: the sidewall lettering is laid out relative to the radius
    // (the sidewall lettering texture is shared by every tyre, so it is not disposed with the car)
    const tyreMats = this.ai ? aiTyreMaterials() : { front: tyreMaterial(d.frontRadius), rear: tyreMaterial(d.rearRadius) };
    this.tyreMats = Object.values(tyreMats);
    this.tyreMeshes = [];
    this.compound = null;
    const { rim: rimMat, brake: brakeMat, metal } = this.common;
    // wheel centres as the physics has them (CAR_DIMS); the tyres drawn at their 2026 widths
    const corners = [
      { x: d.track, z: d.frontAxle, r: d.frontRadius, w: TYRE_WIDTH.front, front: true },
      { x: -d.track, z: d.frontAxle, r: d.frontRadius, w: TYRE_WIDTH.front, front: true },
      { x: d.track, z: d.rearAxle, r: d.rearRadius, w: TYRE_WIDTH.rear, front: false },
      { x: -d.track, z: d.rearAxle, r: d.rearRadius, w: TYRE_WIDTH.rear, front: false },
    ];
    corners.forEach((c, i) => {
      const id = CORNERS[i];
      // the wheel: steers (and toes and cambers when bent) about the hub; its spin group turns
      const steer = new THREE.Group();
      steer.name = `wheel${id}`;
      steer.userData = { part: `wheel${id}`, parent: null, carbon: false };
      steer.position.set(c.x, c.r, c.z);
      this.tilt.add(steer); // unsprung: wheels don't pitch/roll with the body (but do in the air)
      this.parts[`wheel${id}`] = steer;
      const spin = new THREE.Group();
      steer.add(spin);
      const sx = Math.sign(c.x);
      const mat = c.front ? tyreMats.front : tyreMats.rear;
      const ty = tyre(c.r, c.w, D);
      const near = new THREE.Mesh(ty.near, mat);
      spin.add(near);
      this.tyreMeshes.push(near);
      if (this.ai) {
        // a coarse, closed tyre for the far levels of detail (buildLod)
        const far = new THREE.Mesh(ty.far, mat);
        near.userData.lod = 0;
        far.userData.lodFrom = 1;
        spin.add(far);
        this.tyreMeshes.push(far);
      } else ty.far.dispose();
      // 18" rim: barrel just inside the tyre bead, flat aero cover on the outer face; the
      // brake disc inside the brake duct drum on the inner face
      const wp = wheelParts(c.r, c.w, sx, D);
      const rim = new THREE.Mesh(wp.rim, rimMat), cover = new THREE.Mesh(wp.cover, coverMat);
      const disc = new THREE.Mesh(wp.disc, brakeMat), drum = new THREE.Mesh(wp.drum, carbon);
      rim.userData.lod = drum.userData.lod = 0;
      disc.userData.lod = -1; // inside the drum: never drawn on an AI car (shown on debris: spawnDebris)
      cover.userData.lod = 1;
      spin.add(rim, cover, disc);
      steer.add(drum);
      const upright = new THREE.Group();
      upright.name = `upright${id}`;
      upright.userData = { part: `upright${id}`, parent: `wheel${id}`, carbon: false };
      const um = new THREE.Mesh(wp.upright, metal);
      um.userData.lod = -1; // inside the rim and drum, as the disc
      upright.add(um);
      steer.add(upright);
      this.parts[`upright${id}`] = upright;
      // brake duct inlet (and on the rear its winglets); steers with the wheel. 2026: no
      // wheel arch over the front tyre
      const duct = new THREE.Mesh(brakeDuct(c.r, c.w, sx, c.front, D), carbon);
      duct.userData.lod = 0;
      steer.add(duct);
      // suspension (wishbones, push / pull rod, track rod / toe link) on the sprung body
      const susp = suspension(c, this.shape, D);
      const corner = this.part(`suspension${id}`, this.body, susp.mount, { carbon: false });
      this.mesh(corner, susp.geo, carbon, 1);
      steer.rotation.order = 'YZX'; // steer and toe, then camber in the wheel's own frame
      this.wheels.push({ steer, spin, radius: c.r, front: c.front, sx, toe: 0, camber: 0, drop: 0, corner, span: susp.span, drum });
    });
  }

  /**
   * Driver view on / off: hides the helmet the eye sits in. While it's on, `dash` (the
   * physics state, race info { position, cars, lap, laps } and dt) redraws the wheel's
   * display.
   */
  /** Fit the steering wheel (built on first use for an AI car being watched from the cockpit). */
  ensureWheel() {
    if (this.wheel) return;
    // the race suit's sleeves and the gloves' wrist straps in the team's colour, the gloves' trim
    // and stitching in its accent or second colour (whichever is lighter)
    const ui = this.team.ui ?? {};
    // (sat for the model file's car once that is in, like the driver view's eye: see camera.js)
    this.wheel = new SteeringWheel(this.carbon, {
      sleeve: ui.primary ?? 0x1c1d22, strap: ui.primary ?? 0x1c1d22, trim: [ui.accent, ui.secondary], modelCar: () => !!this.assetSkinned,
    });
    this.body.add(this.wheel.group);
  }

  setDriverView(on, dash) {
    // (again once the model file's meshes are in: they come after the view may be on)
    if (this.driverView !== on || this.driverViewSwaps !== this.lodSwaps) {
      this.driverView = on;
      this.driverViewSwaps = this.lodSwaps;
      for (const m of this.helmet) m.visible = !on;
      // the model file's headrest: the padding round the helmet the eye sits in, from beside the
      // head forward past the shoulders, so close to the eye it walls off the sides of the view
      for (const m of this.assetMeshes('headrest')) m.visible = !on;
    }
    if (on && dash && this.wheel) this.wheel.update(dash.car, dash.info, dash.dt);
  }

  /** T-cam: hide the model file's camera pod (its cockpit node), which the camera sits on top of. */
  setTcamView(on) {
    if (this.tcamView !== on || this.tcamViewSwaps !== this.lodSwaps) {
      this.tcamView = on;
      this.tcamViewSwaps = this.lodSwaps;
      for (const m of this.assetMeshes('cockpit')) m.visible = !on;
    }
  }

  /** A node of the model file's meshes, at every level and merged or not (setAssetLods). */
  assetMeshes(node) {
    const out = [];
    for (const s of this.lodSwaps ?? []) {
      for (const list of [...s.levels, ...(s.whenMerged ?? [])]) {
        for (const m of list) if (m.name === node || (m.userData.merged?.length && m.userData.merged.every((n) => n === node))) out.push(m);
      }
    }
    return out;
  }

  /** Free GPU resources (call after removing the car from the scene). */
  dispose() {
    forgetCarAsset(this);
    this.clearDebris();
    const mats = new Set();
    this.group.traverse((o) => {
      if (o.isMesh) {
        if (!o.userData.asset) o.geometry.dispose(); // (the model file's: every car's)
        mats.add(o.material);
      }
    });
    for (const m of this.retiredMaterials ?? []) mats.add(m); // (the code-built meshes the model file stood in for)
    for (const m of mats) if (!SHARED.has(m) && !m.userData.assetShared) m.dispose(); // shared ones outlive any one car
    for (const m of this.mirrors) m.target?.dispose();
    this.smokeGeo?.dispose();
    for (const t of this.textures) t.dispose();
    this.wheel?.dispose();
  }

  /** Sidewall colours for the compound fitted (an entry of COMPOUNDS). */
  setCompound(compound) {
    if (compound === this.compound) return;
    this.compound = compound;
    // AI cars share their tyre materials: the colour goes on each tyre instead
    if (this.ai) for (const t of this.tyreMeshes) t.userData.tyreColor = (TYRE_COLORS[compound.id] ??= new THREE.Color(compound.hex));
    else for (const m of this.tyreMats) m.userData.compound.value.setHex(compound.hex);
  }

  /** Show or hide wheel i (0 FL, 1 FR, 2 RL, 3 RR): off the car mid pit stop. */
  setWheelVisible(i, on) {
    const w = this.wheels[i];
    if (w.pitVisible === on && w.spin.visible === on) return; // (called every frame)
    w.spin.visible = on;
    w.pitVisible = on;
    this.updateShadowProxy();
  }

  /**
   * Sync visuals with the physics state. `lift` raises the whole car (m), for the
   * jacks during a pit stop.
   */
  update(state, dt, lift = 0) {
    // ride the road: its height (plus any height in the air), and on the ground the slope
    // along and across the car's heading. In the air pitch and roll are measured from the
    // horizon (physics converts at takeoff), so the road's slope drops out: a car flying over
    // a crest doesn't tilt as the road falls away under it
    const airborne = !!state.airborne;
    const touchdown = this.wasAirborne && !airborne;
    // the pose it flew in: the whole car, the body's few degrees on its springs included
    if (touchdown) LAST_AIR.copy(this.group.quaternion).multiply(this.tilt.quaternion).multiply(this.body.quaternion);
    this.wasAirborne = airborne;
    this.group.position.set(state.position.x, (state.height ?? 0) + (state.air ?? 0) + lift, state.position.z);
    this.contact.fade((state.air ?? 0) + lift);
    if (airborne) this.group.rotation.set(0, state.yaw, 0, 'YXZ');
    else this.group.rotation.set(-Math.atan(state.gradeF ?? 0), state.yaw, Math.atan(state.gradeL ?? 0), 'YXZ');
    for (const w of this.wheels) {
      // bent suspension: the wheel toes out, leans in at the top and sags a little
      w.steer.rotation.y = (w.front ? state.steerAngle : 0) + w.toe;
      w.steer.rotation.z = w.camber;
      w.steer.position.y = w.radius - w.drop;
      const spin = state.speed / w.radius; // rad/s
      w.spin.rotation.x = (w.spin.rotation.x + spin * dt) % (2 * Math.PI);
      // speed blur (the model file's wheels, src/carAsset.js): 0 to 1 with the turns a second
      if (w.blurMeshes) {
        const k = Math.min(1, Math.max(0, (Math.abs(spin) / (2 * Math.PI) - BLUR_REVS[0]) / (BLUR_REVS[1] - BLUR_REVS[0])));
        const blur = k * k * (3 - 2 * k);
        for (const m of w.blurMeshes) {
          m.userData.spinBlur = blur;
          if (m.userData.spinDisc) m.visible = blur > 0.01;
        }
      }
    }
    this.wheel?.steer(state.steerAngle);
    // body pitch under accel/brake, roll in corners (smoothed in physics), up to the
    // suspension's few degrees; past that (only in the air) the whole car turns, wheels too
    const pitch = state.pitch ?? 0, roll = state.roll ?? 0;
    const bodyPitch = Math.max(-SUSPENSION_TILT.pitch, Math.min(SUSPENSION_TILT.pitch, pitch));
    const bodyRoll = Math.max(-SUSPENSION_TILT.roll, Math.min(SUSPENSION_TILT.roll, roll));
    this.body.rotation.x = bodyPitch;
    this.body.rotation.z = bodyRoll;
    this.body.position.y = state.heave;
    this.followWheels();
    this.setTilt(pitch - bodyPitch, roll - bodyRoll);
    // touching down, pitch and roll go back to the road's frame, which can differ from the
    // pose the car flew in by however badly it landed: ease the difference out over LANDING_BLEND
    if (touchdown) {
      const now = TARGET.copy(this.group.quaternion).multiply(this.tilt.quaternion).multiply(this.body.quaternion);
      this.landing = { from: new THREE.Quaternion().copy(LAST_AIR).multiply(now.invert()), t: 0 };
    } else if (airborne) this.landing = null;
    if (this.landing) {
      const l = this.landing;
      l.t += dt;
      const left = 1 - Math.min(1, l.t / LANDING_BLEND);
      // a world-space correction in front of the group's own rotation, fading to nothing
      this.group.quaternion.premultiply(TARGET.identity().slerp(l.from, left));
      if (left === 0) this.landing = null;
    }
  }

  /**
   * Keep each corner's suspension on its wheel as the body pitches, rolls and heaves on its
   * springs (and a damaged corner sags): the corner turns about its inner mount so the ball
   * joints rise and fall with the hub, as seen from the body.
   */
  followWheels() {
    const b = this.body;
    b.updateMatrix();
    INV_BODY.copy(b.matrix).invert();
    for (const w of this.wheels) {
      HUB.copy(w.steer.position).applyMatrix4(INV_BODY);
      const dy = HUB.y - w.radius;
      w.corner.rotation.z = w.sx * Math.atan2(dy, w.span);
    }
  }

  /**
   * Turn the whole car (+pitch nose down, +roll left side up, as the body) about its
   * centre of mass, which sits CG_HEIGHT above the group's origin on the road.
   */
  setTilt(pitch, roll) {
    if (pitch === this.tiltPitch && roll === this.tiltRoll) return;
    this.tiltPitch = pitch;
    this.tiltRoll = roll;
    const t = this.tilt;
    t.rotation.set(pitch, 0, roll);
    // keep the pivot where it is: position = pivot − R·pivot
    t.position.set(0, CG_HEIGHT, 0).sub(PIVOT.set(0, CG_HEIGHT, 0).applyEuler(t.rotation));
  }
}

const IDENTITY = new THREE.Matrix4();
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
// the body's cosmetic tilt on its suspension, as physics.js caps it (pitch, roll in rad)
const SUSPENSION_TILT = { pitch: 0.035, roll: 0.04 };
const CG_HEIGHT = 0.29; // m above the road: the centre of mass (PARAMS.cgHeight in physics.js)
const PIVOT = new THREE.Vector3(), HUB = new THREE.Vector3(), INV_BODY = new THREE.Matrix4(); // scratch
const LANDING_BLEND = 0.1; // s to settle from the pose the car flew in onto the road's frame
const LAST_AIR = new THREE.Quaternion(), TARGET = new THREE.Quaternion(); // scratch
const NONE = [];
const LOD_NEAR = 60, LOD_MID = 150, LOD_FAR = 1200; // m from the camera (AI cars, see setLod)
let lodScale = 1;
/** Bring LOD_NEAR and LOD_MID in to this share of their distances (the quality governor). */
export function setLodScale(k) {
  lodScale = k;
}

/** The shadow stand-ins' material: never drawn itself (the shadow pass overrides it). */
let proxyMat = null;
function shadowProxyMaterial() {
  if (!proxyMat) {
    proxyMat = new THREE.MeshBasicNodeMaterial({ colorWrite: false });
    proxyMat.shadowSide = THREE.BackSide; // cast from the far side: no acne on the car's own bodywork
    SHARED.add(proxyMat);
  }
  return proxyMat;
}

/**
 * A closed low-poly stand-in for the car's shadow (car body frame, as the meshes): the
 * nose and survival cell, sidepods, engine cover, fin, floor, halo, front wing (centre and
 * the two halves that can break off: parts.wingL / wingR, all of it when !parts.nose) and
 * rear wing (parts.rearWing), and the four wheels. Every triangle faces outwards.
 */
function shadowProxyGeometry(shape, parts) {
  const pos = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  // a triangle, wound to face away from `inside`
  const tri = (p, q, r, inside) => {
    a.set(...p); b.set(...q); c.set(...r);
    n.subVectors(b, a).cross(c.clone().sub(a));
    if (n.dot(a.clone().sub(inside)) < 0) pos.push(...p, ...r, ...q);
    else pos.push(...p, ...q, ...r);
  };
  const quad = (p, q, r, t, inside) => {
    tri(p, q, r, inside);
    tri(p, r, t, inside);
  };
  // a few of the profile's sections, always the first and last
  const pick = (secs, k) => (secs.length <= k ? secs : Array.from({ length: k }, (_, i) => secs[Math.round((i * (secs.length - 1)) / (k - 1))]));
  // lofted superellipse sections (8 points each): [z, width, height, centre y, centre x]
  const loft = (secs, power) => {
    const ring = ([z, w, h, cy, cx = 0]) => Array.from({ length: 8 }, (_, i) => {
      const t = (i * Math.PI) / 4, cs = Math.cos(t), sn = Math.sin(t);
      return [cx + (w / 2) * Math.sign(cs) * Math.abs(cs) ** (2 / power), cy + (h / 2) * Math.sign(sn) * Math.abs(sn) ** (2 / power), z];
    });
    const rings = secs.map(ring);
    for (let k = 0; k + 1 < rings.length; k++) {
      const [z0, , , y0, x0 = 0] = secs[k], [z1, , , y1, x1 = 0] = secs[k + 1];
      const inside = new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      for (let i = 0; i < 8; i++) quad(rings[k][i], rings[k][(i + 1) % 8], rings[k + 1][(i + 1) % 8], rings[k + 1][i], inside);
    }
    // end caps, facing away from the next section in
    for (const [k, next] of [[0, 1], [rings.length - 1, rings.length - 2]]) {
      const [z, , , y, x = 0] = secs[next];
      const inside = new THREE.Vector3(x, y, z);
      for (let i = 1; i + 1 < 8; i++) tri(rings[k][0], rings[k][i], rings[k][i + 1], inside);
    }
  };
  // a prism: an outline (u, v) swept between w0 and w1 along `axis` ('x' or 'y')
  const prism = (outline, w0, w1, axis) => {
    const at = ([u, v], w) => (axis === 'x' ? [w, v, u] : [u, w, v]);
    const cu = outline.reduce((s, p) => s + p[0], 0) / outline.length, cv = outline.reduce((s, p) => s + p[1], 0) / outline.length;
    const inside = new THREE.Vector3(...at([cu, cv], (w0 + w1) / 2));
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i], q = outline[(i + 1) % outline.length];
      quad(at(p, w0), at(q, w0), at(q, w1), at(p, w1), inside);
      tri(at([cu, cv], w0), at(p, w0), at(q, w0), inside);
      tri(at([cu, cv], w1), at(p, w1), at(q, w1), inside);
    }
  };
  const box = (x0, x1, y0, y1, z0, z1) => prism([[z0, y0], [z1, y0], [z1, y1], [z0, y1]], x0, x1, 'x');

  loft(pick(shape.monocoque, 6), shape.monocoquePower);
  for (const sx of [1, -1]) loft(pick(shape.sidepod, 4).map(([z, w, h, y, x]) => [z, w, h, y, sx * x]), shape.sidepodPower);
  loft(pick(shape.engineCover, 5), shape.engineCoverPower);
  if (shape.fin) prism(shape.fin, -0.01, 0.01, 'x');
  prism([[0.3, 1.25], [0.85, 0.8], [0.85, -0.8], [0.55, -1.3], [0.52, -2.3], [-0.52, -2.3], [-0.55, -1.3], [-0.85, -0.8], [-0.85, 0.8], [-0.3, 1.25]], 0.055, 0.095, 'y');
  box(-0.2, 0.2, 0.6, 0.93, -0.25, 0.6); // halo and helmet
  const F = FRONT_WING;
  if (parts.nose) box(-F.hinge, F.hinge, 0.05, 0.2, 2.35, 2.95);
  for (const [sx, on] of [[1, parts.wingL], [-1, parts.wingR]]) {
    if (!on) continue;
    const [x0, x1] = sx > 0 ? [F.hinge, F.span] : [-F.span, -F.hinge];
    box(x0, x1, 0.05, 0.24, 2.32, 2.95);
    box(sx > 0 ? F.span - 0.01 : -F.span - 0.01, sx > 0 ? F.span + 0.01 : -F.span + 0.01, 0.04, 0.35, 2.3, 2.97); // endplate
  }
  if (parts.rearWing) box(-REAR_WING.span - 0.02, REAR_WING.span + 0.02, shape.rearWing.mainY - 0.06, shape.rearWing.flapY + 0.07, -2.74, -2.22);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** The stand-in's wheels: 10-sided drums on their axles, the ones on the car (bit i of `on`, WHEELS order). */
function shadowWheelsGeometry(on) {
  const pos = [];
  WHEELS.forEach((w, i) => {
    if (!(on & (1 << i))) return;
    const cyl = new THREE.CylinderGeometry(w.r, w.r, w.w, 10).rotateZ(Math.PI / 2).translate(w.y, w.r, w.x).toNonIndexed();
    pos.push(...cyl.attributes.position.array);
    cyl.dispose();
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Minimal indexed geometry merge (position/normal/uv). */
function mergeGeometries(geos) {
  const out = new THREE.BufferGeometry();
  const attrs = ['position', 'normal', 'uv'];
  const data = { position: [], normal: [], uv: [] };
  const index = [];
  let offset = 0;
  for (const g of geos) {
    for (const a of attrs) data[a].push(...g.attributes[a].array);
    for (const i of g.index.array) index.push(i + offset);
    offset += g.attributes.position.count;
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(data.position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(data.normal, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
  out.setIndex(index);
  return out;
}

/**
 * The collision box of each part that can break off and be thrown as debris (makePiece,
 * debris.js), in the car frame (x left, y up, z forward) with the car at rest: c its centre,
 * h its half sizes along the car, across and up. Fixed data from the component zones
 * (carZones.js, fitted to the model file by scripts/fit-zones.mjs; #353 stage 2), so debris (and
 * the races) don't change when the art does, or with ?car=code. A wing half's box takes its
 * flap and endplate with it (they come off with it), the rear wing's its flap and endplates.
 * The smallest sizes makePiece allows still apply (a floor edge is 3 cm tall, not 1).
 */
const DEBRIS_BOXES = (() => {
  const boxOf = (...ids) => {
    const r = (ax, k) => ids.map((i) => ZONES[i][ax][k]);
    const [x0, x1] = [Math.min(...r('x', 0)), Math.max(...r('x', 1))], [y0, y1] = [Math.min(...r('y', 0)), Math.max(...r('y', 1))], [h0, h1] = [Math.min(...r('h', 0)), Math.max(...r('h', 1))];
    return { c: [(y0 + y1) / 2, (h0 + h1) / 2, (x0 + x1) / 2], h: [(x1 - x0) / 2, (y1 - y0) / 2, (h1 - h0) / 2] };
  };
  const out = { rearWing: boxOf('rearWing', 'rearFlap', 'rearEndplateL', 'rearEndplateR') };
  for (const k of ['L', 'R']) {
    out[`frontWing${k}`] = boxOf(`frontWing${k}`, `frontFlap${k}`, `frontEndplate${k}`);
    for (const id of ['frontEndplate', 'floorEdge', 'mirror', 'sidepod']) out[id + k] = boxOf(id + k);
  }
  for (const c of ['FL', 'FR', 'RL', 'RR']) out[`wheel${c}`] = boxOf(`wheel${c}`);
  return out;
})();

const _box = new THREE.Box3(), _size = new THREE.Vector3(), _centre = new THREE.Vector3();
const _yaw = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _tiltInv = new THREE.Quaternion();

/**
 * A piece of debris for car.pieces (moved and hit in debris.js): `part` (a world-space copy,
 * posed where it broke off) is wrapped in a holder at its centre, so it tumbles about its
 * middle and its collision box is centred on it. v, spin: Vector3s (m/s, rad/s); owner: the
 * physics of the car it came off. Its size is in the car's frame, as it sat on the car (that's
 * how it lies once it comes to rest): hx along the car, hy across, hz up; yaw0 is the car's
 * heading, which the box turns with as well as the holder's own (yaw: another heading instead,
 * for a piece that wasn't on the car). A car part brings its box (userData.debris: see
 * DEBRIS_BOXES); anything else (a braking board) is measured off its mesh.
 */
function makePiece(part, v, spin, owner, yaw = owner.yaw ?? 0) {
  const box = part.userData.debris;
  if (box) {
    // the part's own box: its centre in the part's frame, its half sizes in the car's
    part.updateMatrix(); // (the copy has no parent: this is its world matrix)
    _centre.fromArray(box.c).applyMatrix4(part.matrix);
    _size.set(box.h[1] * 2, box.h[2] * 2, box.h[0] * 2);
  } else {
    // measure it turned back to the car's heading 0, about its own origin
    part.quaternion.premultiply(_yaw.setFromAxisAngle(_up, -yaw));
    part.updateMatrixWorld(true);
    _box.setFromObject(part);
    _box.getCenter(_centre);
    _box.getSize(_size);
    part.quaternion.premultiply(_yaw.setFromAxisAngle(_up, yaw));
    // its centre, turned back with it
    _centre.sub(part.position).applyAxisAngle(_up, yaw).add(part.position);
  }
  const obj = new THREE.Group();
  obj.position.copy(_centre);
  part.position.sub(_centre);
  obj.add(part);
  return {
    obj, v, spin, owner, yaw0: yaw,
    hx: Math.max(0.06, _size.z / 2), hy: Math.max(0.06, _size.x / 2), hz: Math.max(0.03, _size.y / 2),
    age: 0, rest: false, hint: -1, hits: new Map(),
  };
}
