// Ground around the circuit: a terrain heightfield that meets the track's verges and
// rolls away into natural hills out to the horizon, plus instanced trees.
//
// TerrainField answers "how high is the ground here, and how close to the track":
//  - within each path's corridor (track or pit lane out past the walls and verges) the
//    ground sits TERRAIN_DROP below the lowest nearby road, hidden under the verges;
//  - over the next BLEND metres it eases into a smooth inverse-distance interpolation
//    of the whole lap's heights, plus fractal undulation that grows with distance
//    (bigger on circuits with more relief), so far ground has believable hills.
import { MOBILE } from './quality.js';
import * as THREE from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { color, float, vec3, mix, step, fract, floor, abs, smoothstep as sstep, positionLocal, positionWorld, normalWorld, mx_noise_float, bumpMap, attribute } from 'three/tsl';
import { PIT } from './trackPath.js';
import { nightU } from './night.js';
import { LAND_KINDS, KIND } from './land.js';
import { planRetainingWalls } from './retainingPlan.js';
import { TERRAIN_DROP, VERGE, SKIRT, TerrainSampler, terrainData, placeTrees, farDist, nearTrack, cityBlock, SCENERY, DEFAULT_SCENERY, smoothstep, hash2, noise2, fbm, rng } from './terrainCore.js';

export { TERRAIN_DROP, VERGE, SKIRT } from './terrainCore.js';

const TUNNEL_OUT_W = 2.2; // the tunnel structure's reach beyond the barrier (cityscape.js TUNNEL_OUT)

export class TerrainField extends TerrainSampler {
  constructor(P) {
    super();
    this.P = P;
    const pit = P.pit;
    // reference points { x, z, h, r }: r = corridor half-width that stays under the verges
    const refs = [];
    for (let i = 0; i < P.N; i += 2) {
      const r = Math.max(P.wallL[i] + P.tyreL[i], P.wallR[i] + P.tyreR[i]) + VERGE + SKIRT;
      const rise = Math.abs(P.bank[i]) * P.bankEdgeI[i];
      if (rise < 0.02) {
        refs.push({ x: P.px[i], z: P.pz[i], h: P.py[i], r });
        continue;
      }
      // a banked corner: the ground stays under the road and its low side, and comes up
      // behind the raised outer edge like the embankment it is
      const up = Math.sign(P.bank[i]); // +1: the left side is the high one
      const lx = P.leftX(i), lz = P.leftZ(i), E = P.bankEdgeI[i];
      const low = up > 0 ? P.wallR[i] + P.tyreR[i] : P.wallL[i] + P.tyreL[i];
      const high = up > 0 ? P.wallL[i] + P.tyreL[i] : P.wallR[i] + P.tyreR[i];
      const rl = low + VERGE + SKIRT, rh = high + VERGE + SKIRT;
      refs.push({ x: P.px[i], z: P.pz[i], h: P.py[i] - rise, r: E + 1 });
      refs.push({ x: P.px[i] - lx * up * rl / 2, z: P.pz[i] - lz * up * rl / 2, h: P.py[i] - rise, r: rl / 2 + 1 });
      const c = (E + 1 + rh) / 2;
      refs.push({ x: P.px[i] + lx * up * c, z: P.pz[i] + lz * up * c, h: P.py[i] + rise, r: (rh - E - 1) / 2 + 2 });
    }
    if (pit) {
      for (let j = 0; j < pit.N; j += 4) {
        refs.push({ x: pit.px[j], z: pit.pz[j], h: pit.py[j], r: pit.outerHw(j) + PIT.wallClear + 20 + SKIRT });
      }
    }
    // flat [x, z, h, r, ...] (see TerrainSampler.setRefs)
    const flat = new Float64Array(refs.length * 4);
    refs.forEach((p, k) => flat.set([p.x, p.z, p.h, p.r], k * 4));
    this.setRefs(flat);
    // far field: flat [x, z, h, x, z, h, ...] (the hot loops below read it per sample)
    const farStep = Math.max(1, Math.round(25 / P.ds));
    const far = [];
    for (let i = 0; i < P.N; i += farStep) far.push(P.px[i], P.pz[i], P.py[i]);
    this.far = Float64Array.from(far);
    // a tunnel's structure is buried in a hill (see TerrainSampler.tunnelHill, tunnelHillMesh): one row per lap sample
    // from portal to portal (the samples buildTunnels, cityscape.js, puts the portals on), the structure's reach each side
    if (P.tunnels?.length) {
      const T = [];
      P.tunnels.forEach(([s0, s1], t) => {
        for (let k = Math.ceil(s0 / P.ds); k <= Math.floor(s1 / P.ds); k++) {
          const i = P.wrap(k);
          T.push(P.px[i], P.pz[i], P.py[i], P.leftX(i), P.leftZ(i), P.tx[i], P.tz[i],
            P.wallL[i] + P.tyreL[i] + 0.3 + TUNNEL_OUT_W, P.wallR[i] + P.tyreR[i] + 0.3 + TUNNEL_OUT_W, t);
        }
      });
      if (T.length) this.setTunnel(Float64Array.from(T));
    }
    // retaining walls: the ground drops straight to the lower road beyond each face (see TerrainSampler.wallLow)
    const walls = [];
    for (const r of planRetainingWalls(P).runs) {
      for (let k = 0; k < r.idx.length; k++) {
        const i = r.idx[k], nx = r.side * P.leftX(i), nz = r.side * P.leftZ(i);
        walls.push(P.px[i] + P.leftX(i) * r.lat[k], P.pz[i] + P.leftZ(i) * r.lat[k], nx, nz, r.low[k], r.reach[k], r.fade[k], P.ds + 0.6);
      }
    }
    if (walls.length) this.setWalls(Float64Array.from(walls));
    // hills: a few metres on a flat circuit, ~10 m around Spa, more towards the horizon
    this.hillAmp = Math.min(10, Math.max(2, P.elevationRange * 0.1));
  }
}

/**
 * Terrain mesh on a rectilinear grid: 10 m cells over the circuit and 600 m around it,
 * then cells growing outwards to ~4 km so the ground reaches the hazy horizon.
 * Attribute `grass` = (mowX, mowZ, stripes, mown) as grassMaterial expects.
 */
export function terrainGeometry(field) {
  return terrainGeometryFrom(terrainData(field, field.P.bounds()));
}

/** The mesh's geometry from terrainData's buffers (they may have come from a worker). */
export function terrainGeometryFrom({ pos, grass, index }) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  geo.setAttribute('grass', new THREE.BufferAttribute(grass, 4));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}


// ---------------------------------------------------------------- trees

/** Spruce: short trunk and three stacked cones (local origin at the base, ~1 m tall). */
function coniferGeometry() {
  const crown = [];
  const tiers = [[0.36, 0.5, 0.18], [0.28, 0.42, 0.4], [0.18, 0.34, 0.62]]; // radius, height, base
  for (const [r, h, y] of tiers) {
    const c = new THREE.ConeGeometry(r, h, 11, 1, true);
    c.translate(0, y + h / 2, 0);
    crown.push(c);
  }
  const trunk = new THREE.CylinderGeometry(0.02, 0.03, 0.3, 5, 1, true);
  trunk.translate(0, 0.15, 0);
  return { crown: mergeGeometries(crown), trunk };
}

/**
 * Palm: a tall, slightly tapered trunk and a head of 7 drooping fronds (local origin at the base, ~1 m tall).
 * A frond is a folded strip (a raised rib, the edges lower) arching up and out and drooping at the tip,
 * widest about a third of the way along and ending in a point: 3 rows, 6 triangles (a palm is ~54 triangles with its trunk, the old cone-frond one ~48). Drawn double-sided (treeMaterial).
 */
function palmGeometry() {
  const FR = 7, L = 0.52;
  const rows = [0, 0.5, 1]; // along the frond: the foot, the middle (the arch's crest), the tip
  const pos = [], idx = [];
  for (let k = 0; k < FR; k++) {
    const yaw = (k / FR) * Math.PI * 2 + (k % 2) * 0.22, c = Math.cos(yaw), s = Math.sin(yaw);
    const tilt = 0.55 + (k % 3) * 0.14; // how steeply it leaves the crown
    const base = pos.length / 3;
    const at = (r, side, rib) => {
      const t = rows[r], out = t * L, up = L * (tilt * t - 0.85 * t * t); // an arch that droops past halfway
      const w = 0.075 * Math.sin(Math.PI * Math.min(1, 0.18 + 0.82 * t)) * (1 - t * 0.35);
      // the strip's sideways direction is perpendicular to the frond's horizontal heading
      return [c * out - s * w * side, 0.93 + up + rib * 0.02 * (1 - t), s * out + c * w * side];
    };
    for (let r = 0; r < 2; r++) for (const [side, rib] of [[-1, 0], [0, 1], [1, 0]]) pos.push(...at(r, side, rib));
    pos.push(...at(2, 0, 0));
    const a = base, b = base + 3, tip = base + 6;
    idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    idx.push(b, tip, b + 1, b + 1, tip, b + 2);
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crown.setIndex(idx);
  crown.computeVertexNormals();
  // a slightly tapered trunk, wider at the foot, and a little swell under the crown
  const trunk = new THREE.CylinderGeometry(0.022, 0.034, 0.94, 6, 1, true);
  trunk.translate(0, 0.47, 0);
  return { crown, trunk };
}

/** Broadleaf: trunk and a lumpy rounded crown (local origin at the base, ~1 m tall). */
function broadleafGeometry() {
  // polyhedra come unindexed (flat shaded); weld them so the lumps shade smoothly
  const crown = mergeVertices(new THREE.IcosahedronGeometry(0.5, 2).deleteAttribute('normal').deleteAttribute('uv'));
  const p = crown.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const bump = 1 + 0.14 * noise2(x * 5 + 3.1, z * 5 + y * 4) + 0.07 * noise2(x * 13 - y * 7, z * 13 + 1.7);
    p.setXYZ(i, x * bump * 1.05, y * bump * 0.85, z * bump * 1.05);
  }
  crown.translate(0, 0.6, 0);
  crown.computeVertexNormals();
  const trunk = new THREE.CylinderGeometry(0.03, 0.05, 0.4, 5, 1, true);
  trunk.translate(0, 0.2, 0);
  return { crown, trunk };
}

/**
 * A tree: crown and trunk in one geometry (one draw per tile), `trunk` = 1 on the trunk.
 * Position and normal only: the materials need nothing else.
 */
function treeGeometry({ crown, trunk }) {
  const parts = [[crown, 0], [trunk, 1]].map(([g, flag]) => {
    const p = new THREE.BufferGeometry();
    p.setAttribute('position', g.attributes.position);
    p.setAttribute('normal', g.attributes.normal);
    p.setIndex(g.index);
    p.setAttribute('trunk', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(flag), 1));
    return p;
  });
  return mergeGeometries(parts);
}

/**
 * Foliage: darker low down and in the crown's hollows, lighter on leafy clumps (fakes
 * self-shadowing), with a clumpy bump so crowns read as masses of leaves or needles
 * rather than smooth plastic; each tree tinted by its `tint` (per instance). The trunk is
 * plain bark. Local units: the tree is ~1 tall before instancing.
 */
function treeMaterial(tipLight, clumpScale, palm = false) {
  const m = new THREE.MeshStandardNodeMaterial();
  const h = positionLocal.y; // 0..1 up the tree
  const clumps = mx_noise_float(positionLocal.mul(clumpScale)).mul(0.5).add(0.5);
  const leaves = mx_noise_float(positionLocal.mul(clumpScale * 4.3)).mul(0.5).add(0.5);
  const occl = mix(float(0.5), float(1.05), h.mul(0.5).add(clumps.mul(tipLight)).add(leaves.mul(0.15)).clamp(0, 1));
  const trunk = attribute('trunk', 'float');
  m.colorNode = mix(vec3(occl).mul(attribute('tint', 'vec3')), color(0x4a3a2c), trunk);
  if (palm) m.side = THREE.DoubleSide; // the fronds are single strips
  // a palm trunk is ringed with old leaf scars (40 along its height, ~0.3 m on a 12 m palm)
  const rings = palm ? sstep(0.35, 0.5, fract(positionLocal.y.mul(40.0)).sub(0.5).abs().mul(2.0)).mul(trunk) : float(0);
  m.normalNode = bumpMap(clumps.mul(0.7).add(leaves.mul(0.3)).mul(trunk.oneMinus()).add(rings.mul(0.6)), 1.2);
  m.roughnessNode = mix(float(0.85), float(0.95), trunk);
  m.metalnessNode = float(0.0);
  return m;
}

/**
 * Scatter trees outside the circuit: forests where a large-scale noise field says so
 * (more on wooded circuits), thinning out towards forest edges and away from the track,
 * never in a corridor, the pit area or on a grandstand (nor where `occupied(x, z)` says a
 * real building stands; without it, city circuits keep trees out of the procedural blocks).
 * Returns the trees placed ({ conifer, broadleaf, palm }: lists of { x, z, height, width }).
 */
export function buildTrees(P, field, stands, group, trackId, scenery, occupied = null, land = null) {
  const items = placeTrees({ length: P.length, bounds: P.bounds() }, field, stands, trackId, scenery, occupied, land);
  if (!items) return null;
  return plantTrees(items, group, !!scenery?.dryTrees);
}

/** The instanced meshes of the trees `items` (placeTrees' result), added to `group`; returns items. */
export function plantTrees(items, group, dry = false) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const c = new THREE.Color();
  const kinds = [
    ['conifer', coniferGeometry(), [0x2c4a30, 0x365632, 0x284530], 0.3, 18],
    // (dryTrees: the dusty olive-grey of acacia, mesquite and date palms in a dry climate)
    ['broadleaf', broadleafGeometry(), dry ? [0x76794a, 0x84854f, 0x6b7345, 0x8e8b56] : [0x426a29, 0x527633, 0x5d7d2e, 0x4a6e31], 0.55, 9],
    ['palm', palmGeometry(), dry ? [0x587338, 0x667e3f, 0x728445] : [0x4f7a2e, 0x5d8a34, 0x6b8f3a], 0.5, 14],
  ];
  // one instanced mesh per 300 m tile, so the view, the mirrors and the (small) shadow
  // frustum each cull whole tiles instead of drawing every tree every time
  const TILE = 300;
  for (const [name, geo, palette, tipLight, clumpScale] of kinds) {
    const tiles = new Map();
    for (const t of MOBILE ? items[name].filter((_, i) => i % 2 === 0) : items[name]) {
      const k = `${Math.floor(t.x / TILE)},${Math.floor(t.z / TILE)}`;
      if (!tiles.has(k)) tiles.set(k, []);
      tiles.get(k).push(t);
    }
    if (!tiles.size) continue;
    const tree = treeGeometry(geo);
    geo.crown.dispose();
    geo.trunk.dispose();
    const mat = treeMaterial(tipLight, clumpScale, name === 'palm');
    for (const list of tiles.values()) {
      // the tile's own geometry: the tree's buffers, and this tile's tints
      const g = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(tree.attributes)) g.setAttribute(name, a);
      g.setIndex(tree.index);
      const tint = new Float32Array(list.length * 3);
      const mesh = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((t, k) => {
        q.setFromAxisAngle(up, t.yaw);
        m.compose(pos.set(t.x, t.y, t.z), q, scl.set(t.width, t.height, t.width));
        mesh.setMatrixAt(k, m);
        c.setHex(palette[Math.floor(t.tint * palette.length) % palette.length]);
        c.offsetHSL(0, 0, (t.tint * 7 % 1 - 0.5) * 0.05);
        c.toArray(tint, k * 3);
      });
      g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  return items;
}

/**
 * Stand-in trees: the woods past buildTrees' 380 m, out to STAND_TO, as one low-poly shape per
 * tree (a cone for conifer woods, a blob for the rest), instanced per 600 m tile: one draw per
 * tile, no shadows, Lambert lighting. They come in over STAND_FROM..380 m, where the real
 * trees are thinning out, and thin out themselves towards STAND_TO; past that the canopy colour
 * baked into the far land texture (land.js) carries the woods to the haze. Only where the land
 * map says forest (or some scrub); not on MOBILE.
 */
export const STAND_FROM = 240, STAND_TO = 1500;
export function buildStandIns(P, field, group, trackId, scenery, land = null) {
  if (MOBILE || !land?.far) return 0;
  const sc = { ...DEFAULT_SCENERY, ...SCENERY[trackId], ...scenery };
  const rand = rng(Math.round(P.length * 5) + 3);
  const b = P.bounds();
  const spacing = 17, TILE = 600;
  const conifer = sc.conifer >= 0.5;
  const tiles = new Map();
  let n = 0;
  for (let x = b.minX - STAND_TO; x < b.maxX + STAND_TO; x += spacing) {
    for (let z = b.minZ - STAND_TO; z < b.maxZ + STAND_TO; z += spacing) {
      const jx = x + (rand() - 0.5) * spacing * 0.9, jz = z + (rand() - 0.5) * spacing * 0.9;
      const kind = land.treeKindAt(jx, jz);
      const density = kind === KIND.forest ? 0.9 : kind === KIND.scrub ? 0.25 : 0;
      if (rand() >= density || land.noTrees(jx, jz)) continue;
      const s = field.sample(jx, jz);
      const dist = s.clear === Infinity ? farDist(field, jx, jz) : s.clear;
      if (rand() > smoothstep(STAND_FROM, 380, dist) * smoothstep(STAND_TO, STAND_TO * 0.8, dist)) continue;
      const height = (conifer ? 17 : 13) + rand() * 9, width = height * (conifer ? 0.75 : 1.05) * (0.85 + rand() * 0.3);
      const k = `${Math.floor(jx / TILE)},${Math.floor(jz / TILE)}`;
      if (!tiles.has(k)) tiles.set(k, []);
      tiles.get(k).push({ x: jx, y: s.y - 1.2, z: jz, height, width, yaw: rand() * Math.PI * 2, tint: rand() });
      n++;
    }
  }
  if (!n) return 0;
  const geo = conifer ? new THREE.ConeGeometry(0.5, 1, 6, 1, true) : new THREE.OctahedronGeometry(0.5, 0);
  geo.translate(0, conifer ? 0.5 : 0.55, 0);
  const mat = new THREE.MeshLambertNodeMaterial();
  mat.colorNode = mix(float(0.55), float(1.05), positionLocal.y.clamp(0, 1)).mul(attribute('tint', 'vec3'));
  const palette = conifer ? [0x2c4a30, 0x365632, 0x284530] : [0x426a29, 0x527633, 0x4a6e31];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), scl = new THREE.Vector3(), c = new THREE.Color();
  for (const list of tiles.values()) {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(geo.attributes)) g.setAttribute(name, a);
    g.setIndex(geo.index);
    const tint = new Float32Array(list.length * 3);
    const mesh = new THREE.InstancedMesh(g, mat, list.length);
    list.forEach((t, k) => {
      q.setFromAxisAngle(up, t.yaw);
      m.compose(pos.set(t.x, t.y, t.z), q, scl.set(t.width, t.height, t.width));
      mesh.setMatrixAt(k, m);
      c.setHex(palette[Math.floor(t.tint * palette.length) % palette.length]);
      c.offsetHSL(0, 0, (t.tint * 7 % 1 - 0.5) * 0.05);
      c.toArray(tint, k * 3);
    });
    g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return n;
}

// ---------------------------------------------------------------- city

/**
 * Whether a city block (buildings) stands at (x, z): a large-scale noise field and a
 * warped street grid leave streets and squares between blocks; nothing within 30 m of the
 * circuit.
 */
/**
 * For a seafront circuit with the sea to the `sea` side ('west' or 'east'): is (x, z) on
 * the landward side of every part of the circuit within 200 m north or south of it?
 * Past the ends of the circuit, the coast is taken to run on from the nearest end.
 */
function seaFilter(P, sea) {
  const dir = sea === 'west' ? 1 : -1; // landward = +x for a sea to the west
  const BAND = 50, edge = new Map(); // z band -> the circuit's landward-most x in it
  for (let i = 0; i < P.N; i++) {
    const k = Math.floor(P.pz[i] / BAND), v = P.px[i] * dir;
    if (!(edge.get(k) >= v)) edge.set(k, v);
  }
  const keys = [...edge.keys()], lo = Math.min(...keys), hi = Math.max(...keys);
  return (x, z) => {
    const k = Math.min(hi, Math.max(lo, Math.floor(z / BAND)));
    let e = -Infinity;
    for (let d = -4; d <= 4; d++) if (edge.has(k + d)) e = Math.max(e, edge.get(k + d));
    return x * dir > e + 30;
  };
}

/** Facades: rows of windows in world space (3.4 m storeys), plain roofs; tinted per building. */
function facadeMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld;
  const along = p.x.add(p.z);
  const win = step(0.32, fract(p.y.div(3.4))).mul(step(abs(fract(along.div(3.1)).sub(0.5)), 0.33));
  const wall = step(abs(normalWorld.y), 0.5);
  const glass = win.mul(wall);
  m.colorNode = mix(vec3(1), vec3(0.32, 0.38, 0.46), glass); // multiplied by the instance colour
  m.roughnessNode = mix(float(0.85), float(0.15), glass);
  m.metalnessNode = mix(float(0.0), float(0.5), glass);
  // at night about a third of the windows are lit, in warm and cool office tones
  const cell = vec3(floor(along.div(3.1)), floor(p.y.div(3.4)), floor(p.x.sub(p.z).div(9.7))).mul(0.731);
  const on = sstep(0.12, 0.2, mx_noise_float(cell));
  const tint = mix(color(0xffc98a), color(0xd8e6ff), sstep(-0.2, 0.2, mx_noise_float(cell.mul(1.9).add(5.3))));
  m.emissiveNode = tint.mul(glass.mul(on).mul(nightU).mul(1.15));
  return m;
}

/**
 * Blocks of buildings around a street circuit, beyond its walls, verges and grandstands:
 * instanced boxes on a jittered grid, taller further from the track (scenery.tall scales
 * them, e.g. the Las Vegas casinos).
 */
export function buildCity(P, field, stands, group, sc) {
  const rand = rng(Math.round(P.length * 13) + 5);
  const b = P.bounds();
  const REACH = 700, step = 34;
  const tall = sc.tall ?? 1;
  const onStand = (x, z) => stands.some((f) => {
    const a = (x - f.ox) * f.ax + (z - f.oz) * f.az, d = (x - f.ox) * f.dx + (z - f.oz) * f.dz;
    return Math.abs(a) < f.L / 2 + 25 && d > -25 && d < f.depth + 25;
  });
  // sc.sea ('west' / 'east'): a seafront circuit, buildings only on the landward side of
  // the whole circuit at each latitude (none between its legs or out on the water side)
  const landward = sc.sea ? seaFilter(P, sc.sea) : () => true;
  const list = [];
  for (let x = b.minX - REACH; x < b.maxX + REACH; x += step) {
    for (let z = b.minZ - REACH; z < b.maxZ + REACH; z += step) {
      const jx = x + (rand() - 0.5) * 8, jz = z + (rand() - 0.5) * 8;
      const s = field.sample(jx, jz);
      if (s.clear !== Infinity && s.clear < 30) continue;
      const dist = s.clear === Infinity ? farDist(field, jx, jz) : s.clear;
      if (dist > REACH || !cityBlock(jx, jz, s) || onStand(jx, jz) || !landward(jx, jz)) continue;
      // the whole footprint must be clear of the circuit
      const w = 14 + rand() * 14, d = 14 + rand() * 14;
      const yaw = Math.round(rand() * 2) * 0.05;
      let ok = true, lo = s.y;
      for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const c = field.sample(jx + (cx * w) / 2, jz + (cz * d) / 2);
        if (c.clear !== Infinity && c.clear < 22) ok = false;
        lo = Math.min(lo, c.y);
      }
      if (!ok) continue;
      const h = (8 + rand() * 22 + Math.min(dist, 500) * 0.05 * rand()) * tall * (rand() < 0.08 ? 2.2 : 1);
      list.push({ x: jx, y: lo - 1, z: jz, w, d, h: h + 1, yaw, tint: rand() });
    }
  }
  if (!list.length) return;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const mat = facadeMaterial();
  const palette = [0xd8d2c4, 0xc9bfae, 0xe6e1d6, 0xb7b1a6, 0xcfc6b2, 0xa9b0b6, 0xe2d4bc];
  // one instanced mesh per 400 m tile so views and shadows cull whole tiles
  const TILE = 400;
  const tiles = new Map();
  for (const t of list) {
    const k = `${Math.floor(t.x / TILE)},${Math.floor(t.z / TILE)}`;
    if (!tiles.has(k)) tiles.set(k, []);
    tiles.get(k).push(t);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), scl = new THREE.Vector3(), c = new THREE.Color();
  for (const items of tiles.values()) {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((t, k) => {
      q.setFromAxisAngle(up, t.yaw);
      m.compose(pos.set(t.x, t.y, t.z), q, scl.set(t.w, t.h, t.d));
      mesh.setMatrixAt(k, m);
      c.setHex(palette[Math.floor(t.tint * palette.length) % palette.length]);
      mesh.setColorAt(k, c);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
}
