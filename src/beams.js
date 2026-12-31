// Volumetric light (#362): beams of light in the air under the floodlight banks.
//  - One instanced open cone per bank (a truncated cone, its apex at the lamp face, its axis along the
//    face's normal, so down the bank's 50 degree tilt towards the track), drawn additively.
//  - Soft everywhere: the density falls off from the axis (the cone's silhouette fades through the view
//    angle, so there is no hard edge) and along the length; and it fades where it meets scene geometry
//    (the road, a car, a wall) by the depth difference to the depth buffer, so it never shows a line.
//  - Strength: faint on clear air, stronger when the haze is thicker (haze.density) and with the Glow
//    setting (glowU). The peak stays well under the bloom's 1.45 threshold so it doesn't bloom on itself.
//  - Scene geometry, so it also shows in the mirrors and the director feeds. ?vol=0 leaves it out.
import * as THREE from 'three/webgpu';
import {
  uv, float, vec3, vec4, uniform, length, modelViewMatrix, normalView, positionView, normalize, dot, abs, smoothstep, clamp, cameraNear, cameraFar,
} from 'three/tsl';
import { linearDepth, viewportDepthTexture, screenUV } from 'three/tsl';
import { MOBILE } from './quality.js';
import { glowU, floodU } from './night.js';
import { haze } from './materials.js';

const params = new URLSearchParams(location.search);
export const VOL = params.get('vol') !== '0';
// the depth fade reads the depth buffer, which the WebGL2 backend can't copy: there the beams are left out (src/main.js sets this after init)
export const volBackend = { depth: true };

// The scene depth copy: three's shared one is a depth24plus texture, but the reversed-Z scene pass (src/main.js) renders depth32float, and the
// copy between the two is refused (a console error every frame, #404). This one has the scene's format.
const REVERSED_Z = params.get('depth') !== 'classic';
const sceneDepthCopy = new THREE.DepthTexture();
if (REVERSED_Z) sceneDepthCopy.type = THREE.FloatType;
const viewportLinearDepth = linearDepth(viewportDepthTexture(screenUV, null, sceneDepthCopy));

const LENGTH = 30; // m along the axis (the bank is 17 m up, tilted 50 degrees: the axis meets the road about 22 m on)
const END_RADIUS = 10; // m at the far end
const STRENGTH = 0.09; // linear peak added in the beam's heart, before the haze and Glow scale it

/** The beams for lamp heads `heads` (Vector3s with a `.dir`: the face's unit normal). Returns the mesh or null. */
export function buildBeams(heads, group) {
  if (!VOL || !volBackend.depth || !heads.length) return null;
  // Low: every second bank, at half strength
  const use = MOBILE ? heads.filter((_, i) => i % 2 === 0) : heads;
  const geo = new THREE.CylinderGeometry(0.5, END_RADIUS, LENGTH, 28, 1, true); // top = apex (uv.y = 1)
  geo.translate(0, -LENGTH / 2, 0); // apex at the origin, the axis down -Y
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  mat.fog = false;
  mat.userData.noFlood = true;
  const along = float(1).sub(uv().y); // 0 at the lamp, 1 at the far end
  // the silhouette fades: the surface normal square on to the eye in the middle of the cone, edge on at its rim
  const facing = abs(dot(normalView, normalize(positionView)));
  const body = facing.mul(facing).mul(facing).mul(smoothstep(0.0, 0.2, along)).mul(float(1).sub(along).pow(2.0));
  // where it meets scene geometry: fade over 2 m of depth
  const sceneDist = cameraNear.add(viewportLinearDepth.mul(cameraFar.sub(cameraNear)));
  const soft = clamp(sceneDist.add(positionView.z).div(2.0), 0.0, 1.0); // positionView.z is negative in front of the eye
  // near the eye (a cone over the camera, or one just ahead) it thins out to nothing over 8 to 25 m, so it never washes the view into a grey sheet
  const near = smoothstep(8.0, 25.0, length(positionView));
  const air = float(0.45).add(haze.density.div(0.00042).mul(0.55)); // 1 at the base density
  const k = body.mul(soft).mul(near).mul(glowU).mul(floodU).mul(air).mul(STRENGTH * (MOBILE ? 0.5 : 1));
  mat.colorNode = vec4(vec3(1.0, 0.93, 0.8).mul(k), float(1));

  const mesh = new THREE.InstancedMesh(geo, mat, use.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), down = new THREE.Vector3(0, -1, 0), s = new THREE.Vector3(1, 1, 1);
  use.forEach((h, i) => {
    q.setFromUnitVectors(down, h.dir);
    mesh.setMatrixAt(i, m.compose(h, q, s));
  });
  mesh.frustumCulled = false;
  mesh.renderOrder = 9; // under the halos (10)
  group.add(mesh);
  return mesh;
}

/**
 * A soft glow in the air around a small light (a start lamp, the rain light on a car): a camera-facing additive sprite
 * whose size grows with the distance (so a far light still reads) and with the haze, its colour `tint` (a Color uniform)
 * and strength `level` (a float uniform) set by whoever owns the light. The peak stays under the bloom's 1.45 threshold.
 * Returns { material, tint, level }; make sprites with `new THREE.Sprite(material)` (many share one material).
 */
export function airGlow(size, peak = 0.5) {
  const tint = uniform(new THREE.Color(1, 1, 1)), level = uniform(0);
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const r = length(uv().sub(0.5)).mul(2.0);
  const falloff = smoothstep(1.0, 0.0, r).pow(3.0);
  const dist = length(modelViewMatrix.mul(vec4(0, 0, 0, 1)).xyz);
  const air = float(1).add(haze.density.div(0.00042).sub(1).mul(0.35));
  material.scaleNode = float(size).mul(float(1).add(dist.mul(0.012).min(2.0))).mul(air);
  material.colorNode = vec4(tint.mul(falloff).mul(level).mul(peak).mul(glowU).mul(floodU), float(1));
  material.fog = false;
  material.userData.noFlood = true;
  return { material, tint, level };
}
