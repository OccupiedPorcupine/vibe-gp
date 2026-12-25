// Static scenery: fewer draw calls and no per-frame matrix work (docs/performance.md).
//  - mergeStatic(root): plain meshes that share a material (and shadow flags, render order
//    and attribute layout) become one mesh per 1 km tile, with their transforms baked
//    into the vertices. Tiles keep the merged chunks local, so the frustum still culls them;
//    one mesh round the whole circuit would always be drawn.
//  - freezeStatic(root): world matrices computed once, then never again. three.js otherwise
//    recomputes every object's world matrix on every render call.
// Only for scenery that never moves. Materials must not depend on object space
// (positionLocal / normalLocal): after merging, local space is the root's. The scenery's
// materials work in world space or on uvs; the trees and crowd that use local space are
// InstancedMeshes, which are left as they are.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// m. From the grid or a TV camera the view reaches kilometres, so smaller tiles add draws
// faster than they save triangles: from fixed spots round Suzuka, 250 m tiles drew 20-30% more
// calls a view than 1 km ones, for the same triangles (most are the terrain, trees and crowd)
const TILE = 1000;

/** What has to match for two meshes to share a draw call. */
function layoutKey(geo) {
  const attrs = Object.keys(geo.attributes).sort().map((name) => {
    const a = geo.attributes[name];
    return `${name}:${a.itemSize}:${a.array.constructor.name}:${a.normalized}`;
  });
  return `${geo.index ? 'i' : 'n'}|${attrs.join(',')}`;
}

function mergeable(o) {
  if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh) return false;
  if (Array.isArray(o.material) || o.userData.dynamic) return false;
  const geo = o.geometry;
  if (geo.groups.length > 1 || Object.keys(geo.morphAttributes).length) return false;
  return Object.values(geo.attributes).every((a) => !a.isInterleavedBufferAttribute);
}

/** Reverse every triangle's winding (a mirrored transform turns faces inside out). */
function flipWinding(geo) {
  if (geo.index) {
    const ix = geo.index.array;
    for (let i = 0; i + 2 < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
    return;
  }
  for (const a of Object.values(geo.attributes)) {
    const n = a.itemSize, arr = a.array;
    for (let v = 0; v + 2 < a.count; v += 3) {
      for (let c = 0; c < n; c++) {
        const i1 = (v + 1) * n + c, i2 = (v + 2) * n + c;
        [arr[i1], arr[i2]] = [arr[i2], arr[i1]];
      }
    }
  }
}

/** Is o drawn: it and every group above it up to root (not root itself) visible? */
function shown(o, root) {
  for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * Merge root's static meshes per material and tile. Meshes marked `userData.dynamic`,
 * anything that isn't a plain single-material mesh, and anything hidden (itself or in a
 * hidden group: merged in, it would show, and couldn't be shown again on its own) stay as
 * they are. Returns { before, after } mesh counts.
 */
export function mergeStatic(root, { tile = TILE } = {}) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const users = new Map(); // geometry -> meshes using it (merged ones' geometry can be freed)
  const box = new THREE.Box3(), centre = new THREE.Vector3();
  let before = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    users.set(o.geometry, (users.get(o.geometry) ?? 0) + 1);
    if (!mergeable(o) || !shown(o, root)) return;
    before++;
    const geo = o.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    box.copy(geo.boundingBox).applyMatrix4(o.matrixWorld).getCenter(centre);
    const key = [
      o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, o.frustumCulled,
      // tiles centred on the origin, which is the start line: the grid, pits and main stands
      // stay in one tile rather than at the corner of four
      layoutKey(geo), Math.floor(centre.x / tile + 0.5), Math.floor(centre.z / tile + 0.5),
    ].join('|');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });

  const m = new THREE.Matrix4();
  let after = 0;
  for (const list of buckets.values()) {
    if (list.length < 2) {
      after++;
      continue;
    }
    const geos = list.map((o) => {
      m.multiplyMatrices(toRoot, o.matrixWorld);
      const g = o.geometry.clone().applyMatrix4(m);
      if (m.determinant() < 0) flipWinding(g);
      g.clearGroups();
      return g;
    });
    const merged = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    if (!merged) {
      after += list.length; // incompatible after all: leave them be
      continue;
    }
    const src = list[0];
    const mesh = new THREE.Mesh(merged, src.material);
    mesh.castShadow = src.castShadow;
    mesh.receiveShadow = src.receiveShadow;
    mesh.renderOrder = src.renderOrder;
    mesh.layers.mask = src.layers.mask;
    mesh.frustumCulled = src.frustumCulled;
    root.add(mesh);
    after++;
    for (const o of list) {
      o.removeFromParent();
      const n = users.get(o.geometry) - 1;
      users.set(o.geometry, n);
      if (n === 0) o.geometry.dispose();
    }
  }
  pruneEmpty(root);
  return { before, after };
}

/** Remove groups left with nothing in them. */
function pruneEmpty(o) {
  for (const c of [...o.children]) {
    pruneEmpty(c);
    if (c.children.length === 0 && c.type === 'Group') c.removeFromParent();
  }
}

/**
 * Compute root's world matrices once and stop three.js recomputing them every render. To
 * move something inside it afterwards: change it, call its updateMatrix(), then freezeStatic
 * (root) again. (updateMatrixWorld still walks the frozen objects, but does no maths there:
 * an update forced from above, as every frame from a scene that updates its own matrix,
 * would otherwise recompute every world matrix below.)
 */
export function freezeStatic(root) {
  root.traverse((o) => {
    // objects that already manage their own matrix (matrixAutoUpdate off, e.g. the
    // grandstands) keep it: recomposing it from position / rotation would lose it
    if (o.matrixAutoUpdate) o.updateMatrix();
    o.matrixAutoUpdate = false;
    o.matrixWorldAutoUpdate = true;
  });
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    o.matrixWorldAutoUpdate = false;
  });
}
