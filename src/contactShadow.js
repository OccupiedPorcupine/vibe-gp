// Contact shadow under a car (#370): a soft dark patch under the floor and a darker one at each tyre.
// The sun's shadow map (2048 over 80 m, ~4 cm a texel) draws the car's cast shadow; what it can't
// resolve is the contact zone, so the car seems to float. This covers only that zone, from the car's
// footprint numbers (CAR_DIMS), not its meshes, so it suits any body. A child of the car's group: it
// follows the road plane (not the body's pitch and roll), and fades as the car leaves the ground
// (a crest, a kerb launch, the jacks in a pit stop).
import * as THREE from 'three/webgpu';
import { vec4, vec3, float, abs, max, min, length, smoothstep, positionLocal } from 'three/tsl';
import { WHEELS } from './car.js';

const HALF_W = 1.4, HALF_L = 3.2; // m: the plane covers the wheels (+-1.1 across, +-2.1 along) and the blur beyond
const LIFT = 0.012; // m above the road
const FLOOR = { cz: -0.2, hx: 0.62, hz: 2.0, blur: 0.28, alpha: 0.34 };
const TYRE_ALPHA = 0.62;

let baseMat = null;
function material() {
  if (baseMat) return baseMat;
  const p = positionLocal;
  // the floor: a rounded box's signed distance, soft over `blur`
  const dx = abs(p.x).sub(FLOOR.hx - 0.2), dz = abs(p.z.sub(FLOOR.cz)).sub(FLOOR.hz - 0.2);
  const sd = length(vec3(max(dx, 0), 0, max(dz, 0))).add(min(max(dx, dz), 0)).sub(0.2);
  let a = float(1).sub(smoothstep(float(-FLOOR.blur), float(FLOOR.blur), sd)).mul(FLOOR.alpha);
  // a patch at each tyre: an ellipse as wide as the tyre and a little longer than its footprint
  for (const w of WHEELS) {
    const ex = p.x.sub(w.y).div(w.w / 2 + 0.07), ez = p.z.sub(w.x).div(0.36);
    const r = length(vec3(ex, 0, ez));
    a = max(a, float(1).sub(smoothstep(float(0.45), float(1.0), r)).mul(TYRE_ALPHA));
  }
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.fog = false;
  m.colorNode = vec4(0.01, 0.01, 0.012, a);
  baseMat = m;
  return m;
}

/** A contact shadow for one car: add it to the car's group; call `fade(height)` each frame (m above the road). */
export function buildContactShadow() {
  const geo = new THREE.PlaneGeometry(HALF_W * 2, HALF_L * 2);
  geo.rotateX(-Math.PI / 2); // lying flat, its local z along the car (+Z forward)
  const mat = material().clone(); // its own opacity: the fade
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2; // over the road's layers, under the car
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.frustumCulled = true;
  mesh.userData.contact = true;
  mesh.fade = (h) => {
    mesh.position.y = LIFT - h; // stays on the road while the car rises
    const k = 1 - Math.min(1, Math.max(0, (h - 0.06) / 0.6));
    mat.opacity = k;
    mesh.visible = k > 0.01;
  };
  mesh.fade(0);
  return mesh;
}
