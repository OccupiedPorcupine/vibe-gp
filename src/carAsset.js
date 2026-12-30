// WIP (issue #364): a car body from a model file (.glb, built by tools/car-asset/build_car_glb.py)
// in place of the code-built one, painted with the team's livery: the same TSL paint, sponsor
// decals and race number as the code-built car, projected in the car frame, so one shared body
// takes every team's livery. Proof only: the studio loads it with &asset=<url>.
//
// The file's nodes are named after car.parts ids; each painted node's extras say which livery
// part paints it ({ livery: 'sidepod' } etc.). Body nodes keep their vertices in the car frame
// (the decals and the paint masks read positionLocal); wheel nodes have their pivot on the hub.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { applyDecals } from './decals.js';
import { withAroundFromNormal, withRaceNumber } from './teams/livery.js';
import { positionLocal, smoothstep, abs, mix } from 'three/tsl';
import { liveryMaterial, tint, CARBON_FINISH, carbonColor } from './materials.js';

const CORNERS = ['FL', 'FR', 'RL', 'RR'];
const hash = (str) => [...str].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) * 47;

/** Load the .glb at `url`, hide the code-built car's meshes and put the file's in their place. */
export async function applyCarAsset(car, url, { debug = false } = {}) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  const team = car.team, W = team.wings, kit = car.liveryKit;

  // the code-built car goes, except the driver: helmet, steering wheel and mirror glass
  // (the file's mirrors sit where ours do, within a few mm)
  const keep = new Set([...(car.helmet ?? []), ...car.mirrors.map((m) => m.glass)]);
  car.wheel?.group.traverse((o) => keep.add(o));
  car.group.traverse((o) => {
    if ((o.isMesh || o.isSprite || o.isPoints || o.isLine) && !keep.has(o)) o.visible = false;
  });

  // paint with the decals of several of the code-built car's parts (a model mesh can span
  // what are separate parts there: the rear wing's main plane, flap and endplates)
  const decorated = (base, partsOf, finish = team.finish) => {
    const decals = (team.sponsors ?? []).filter((s) => partsOf.includes(s.part));
    if (!decals.length) return liveryMaterial(base, finish);
    const { node, textures } = applyDecals(base, decals);
    car.textures.push(...textures);
    return liveryMaterial(node, finish);
  };
  const solid = (hex, partsOf = []) => (hex == null
    ? decorated(carbonColor(), partsOf, CARBON_FINISH)
    : decorated(tint(hex), partsOf));
  const cache = new Map();
  const once = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };

  // The painted shell is one material: which livery part paints a point goes by where it is
  // (soft masks in the car frame), not by which node it is in, so there is no stair-stepped
  // seam where the mesh was cut into parts along its triangles.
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
    c = mix(c, carbonColor(), floor);
    const decals = (team.sponsors ?? []).filter((s) => ['monocoque', 'sidepod', 'engine'].includes(s.part));
    if (decals.length) {
      const { node, textures } = applyDecals(c, decals);
      car.textures.push(...textures);
      c = node;
    }
    return liveryMaterial(c, team.finish);
  };

  const paintFor = (livery, src) => {
    const name = src.name ?? '';
    switch (livery) {
      case 'monocoque': case 'sidepod': case 'engine': case 'floor':
        return once('bodywork', bodywork);
      case 'halo': return once('halo', () => kit.paint(team.colors.halo));
      case 'mirror': return car.mirrorPaint;
      case 'headrest': return once('headrest', () => kit.paint(0x17181a));
      case 'frontWing':
        return name.includes('front_wing_c')
          ? once('frontFlaps', () => solid(W.frontFlaps, ['frontFlaps']))
          : once('frontMain', () => solid(W.frontMain, ['frontMain', 'frontEndplate']));
      case 'rearWing':
        return name.includes('rear_wing') ? once('rearWing', () => solid(W.rearMain, ['rearMain', 'rearFlap', 'rearEndplate'])) : src;
      default:
        if (name.includes('wheel_cover')) return once('cover', () => kit.paint(team.colors.wheelCover ?? 0x111111));
        return src;
    }
  };

  const body = [], wheels = [];
  for (const node of [...root.children]) (node.name.startsWith('wheel') ? wheels : body).push(node);
  for (const node of [...body, ...wheels]) {
    const livery = node.userData.livery ?? null;
    node.traverse((o) => {
      if (!o.isMesh) return;
      const src = o.material;
      // debug: a flat colour per node, to check where the body was cut into parts
      const m = debug ? once(`dbg:${node.name}`, () => new THREE.MeshStandardNodeMaterial({
        color: new THREE.Color().setHSL((hash(node.name) % 360) / 360, 0.75, 0.55), roughness: 0.6,
      })) : paintFor(livery, src);
      // keep the model's surface detail on the repainted parts
      if (m !== src && src.normalMap && !m.normalMap) {
        m.normalMap = src.normalMap;
        m.normalScale = src.normalScale;
      }
      o.material = m;
      o.castShadow = o.receiveShadow = true;
    });
  }
  // body parts on the sprung body, in the car frame
  for (const node of body) car.body.add(node);
  // wheels into the code-built car's wheel groups (steer -> spin), pivot on the hub
  for (const node of wheels) {
    const id = node.name.slice(5);
    const steer = car.parts[`wheel${id}`];
    if (!CORNERS.includes(id) || !steer) continue;
    node.position.set(0, 0, 0);
    steer.children[0].add(node);
  }
  return { nodes: body.length + wheels.length, materials: cache.size };
}
