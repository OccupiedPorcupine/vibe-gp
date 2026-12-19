// TEMPORARY measurement switches for #144 (not for merge): what do the mirrors and the shadow
// pass cost if they draw only the scenery near the car?
//   ?tile=250        merge the scenery (and chunk the crowd) per 250 m tile instead of 1 km
//   ?nearm=200       mirror views draw only scenery within 200 m of the car
//   ?nears=80        the shadow view draws only scenery within 80 m of the car
// window.__viewStats() -> { main|mirror|shadow: { objs, tris, frames } } per render, since the last reset
import * as THREE from 'three/webgpu';

const q = new URLSearchParams(location.search);
export const TILE_PARAM = +(q.get('tile') || 0);
const NEAR = { mirror: +(q.get('nearm') || 0), shadow: +(q.get('nears') || 0) };
const sum = { main: { objs: 0, tris: 0, frames: 0 }, mirror: { objs: 0, tris: 0, frames: 0 }, shadow: { objs: 0, tris: 0, frames: 0 } };
window.__viewStats = (reset) => {
  const out = {};
  for (const [k, v] of Object.entries(sum)) {
    out[k] = { objs: v.frames ? v.objs / v.frames : 0, tris: v.frames ? v.tris / v.frames : 0, frames: v.frames };
    if (reset) { v.objs = v.tris = v.frames = 0; }
  }
  return out;
};

export function nearViews(scene, track, getCar) {
  const items = [];
  const sphere = new THREE.Sphere();
  track.group.updateMatrixWorld(true);
  track.group.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere(); sphere.copy(o.boundingSphere); } else { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); sphere.copy(o.geometry.boundingSphere); }
    sphere.applyMatrix4(o.matrixWorld);
    const g = o.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    items.push({ o, c: sphere.center.clone(), r: sphere.radius, tris });
  });
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), s = new THREE.Sphere();
  scene.onBeforeRender = (renderer, sc, cam) => {
    const car = getCar();
    if (!car) return;
    const view = cam.isOrthographicCamera ? 'shadow' : car.mirrors?.some((m) => m.camera === cam) ? 'mirror' : 'main';
    const R = NEAR[view] || 0;
    const p = car.group.position;
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    let objs = 0, tris = 0;
    for (const it of items) {
      const near = R === 0 || it.c.distanceTo(p) - it.r < R;
      it.o.visible = near;
      if (near && frustum.intersectsSphere(s.set(it.c, it.r))) { objs++; tris += it.tris; }
    }
    const v = sum[view];
    v.objs += objs; v.tris += tris; v.frames++;
  };
}
