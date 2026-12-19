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

/**
 * Pre-recorded draw lists (WebGPU render bundles): the frozen scenery goes into one BundleGroup per
 * 1 km tile. three.js records a bundle's draw commands once per view (the main camera, the
 * shadow map, each mirror) and replays them, skipping the per-object work of preparing and
 * encoding every draw that costs about 10 us a call on the CPU.
 *
 * A bundle holds whatever was in view of the camera the first time it was recorded, so the
 * objects in it are never frustum culled (a bundle isn't re-recorded as the camera moves); the
 * tiles are culled instead, each render call, by `cull(camera)`: wire it to scene.onBeforeRender
 * (three calls it for every render, the shadow map's and the mirrors' included). A bundle is
 * recorded when its tile first comes into view of a camera, so a track warms them up behind the
 * loading screen (`cull(null)` shows every tile for one render).
 * Anything that changes what is recorded (the atmosphere's light, fog and environment, a quality
 * step that swaps materials) must call `invalidate()`. Without bundle support (the WebGL2
 * backend) the groups are plain groups, and the objects keep their own frustum culling.
 *
 * Meshes marked `userData.dynamic`, and anything that isn't a mesh, stay outside the bundles.
 */
// static = true (BundleGroup's default) makes three skip the per-object uniform refresh on replay, so every
// object's modelView matrix stays the one from the camera that recorded the bundle: a frozen view.
function staticBundle() {
  const g = new THREE.BundleGroup();
  g.static = false;
  return g;
}

// bundles are executed after everything else in the pass, so a blended (transparent) mesh in one would be
// drawn out of order, before nothing it should sit behind: those stay in the plain draw path
const isBlended = (o) => [].concat(o.material).some((m) => m.transparent || m.transmission > 0);

/**
 * three.js (r187) executes a pass's render bundles after all its other draws, so a bundle's opaque
 * scenery would paint over the blended meshes (fence wire, glass) drawn before it. Run each
 * bundle instead just after the background (the first thing in the opaque list) and before the
 * rest: the pass then draws background, bundles, other opaque meshes, blended meshes, as it
 * does without bundles. A bundle waits in the render context's data until the first draw that
 * isn't the background (or the end of the pass) and executes then.
 */
export function drawBundlesFirst(renderer) {
  const backend = renderer.backend;
  const flush = (data) => {
    const list = data.pendingBundles;
    data.pendingBundles = null;
    data.currentPass.executeBundles(list);
    // a bundle leaves the pass with no pipeline or bindings set
    data.currentSets = { attributes: {}, bindingGroups: [], pipeline: null, index: null };
  };
  backend.addBundle = function (renderContext, bundle) {
    const data = this.get(renderContext);
    (data.pendingBundles ??= []).push(this.get(bundle).bundleGPU);
  };
  const draw = backend.draw;
  backend.draw = function (renderObject, info) {
    const data = this.get(renderObject.context);
    // (not while another bundle is being recorded: the draw then goes into that bundle)
    if (data.pendingBundles && renderObject.object.name !== 'Background.mesh' && !(data.currentPass instanceof GPURenderBundleEncoder)) flush(data);
    return draw.call(this, renderObject, info);
  };
  const finish = backend.finishRender;
  backend.finishRender = function (renderContext) {
    const data = this.get(renderContext);
    if (data.pendingBundles) flush(data);
    return finish.call(this, renderContext);
  };
}

export function bundleStatic(root, { supported = true, tile = TILE } = {}) {
  const tiles = new Map();
  const box = new THREE.Box3(), centre = new THREE.Vector3(), inst = new THREE.Box3();
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh && !o.userData.dynamic && !o.isSkinnedMesh && shown(o, root) && !isBlended(o)) meshes.push(o);
  });
  for (const o of meshes) {
    if (o.isInstancedMesh) {
      if (!o.boundingBox) o.computeBoundingBox();
      box.copy(o.boundingBox).applyMatrix4(o.matrixWorld);
    } else {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    }
    box.getCenter(centre);
    const key = `${Math.floor(centre.x / tile + 0.5)},${Math.floor(centre.z / tile + 0.5)}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { group: supported ? staticBundle() : new THREE.Group(), box: new THREE.Box3(), list: [] }));
    t.list.push(o);
    t.box.union(box);
  }
  for (const t of tiles.values()) {
    root.add(t.group);
    t.group.matrixAutoUpdate = false;
    t.group.matrixWorldAutoUpdate = false;
    t.group.updateMatrix();
    t.group.updateMatrixWorld(true);
    for (const o of t.list) {
      // Re-parent without touching the matrices: the world matrix is already final (frozen), so it keeps its place.
      const world = o.matrixWorld.clone();
      o.removeFromParent();
      t.group.add(o);
      o.matrixWorld.copy(world);
      if (supported) o.frustumCulled = false;
      o.matrixAutoUpdate = false;
      o.matrixWorldAutoUpdate = false;
    }
  }
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  const list = [...tiles.values()];
  return {
    tiles: list.length,
    meshes: meshes.length,
    supported,
    /** Show the tiles `camera` can see (all of them for null). */
    cull(camera, renderer) {
      if (!supported) return;
      if (camera) frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const ctx = renderer?._currentRenderContext;
      for (const t of list) {
        const seen = t.group.visible = !camera || frustum.intersectsBox(t.box);
        // The main view and the mirrors draw into targets of the same format, which three.js gives
        // one render context, so they share render objects, and a replayed bundle updates each
        // object's matrices for the camera the object last saw (a mirror's, usually). Point them at this view's.
        if (seen && camera && ctx) {
          const data = renderer.backend.get(renderer._bundles.get(t.group, camera, ctx));
          if (data.renderObjects) for (const ro of data.renderObjects) ro.camera = camera;
        }
      }
    },
    /** Record every bundle again (what's in them is drawn differently now). */
    invalidate() {
      for (const t of list) t.group.needsUpdate = true;
    },
  };
}
